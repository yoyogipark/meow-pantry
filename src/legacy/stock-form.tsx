// 把录入 / 编辑商品表单接到旧代码上：打开、关闭、照片，以及保存前要问用户的事。
// 输入框以页面上的内容为准：每次操作先读出来，套用规则，再重画。

import { dropSamples } from '../actions/stock';
import { isFirstItem } from './first-item';
import { runItemAction } from './item-actions';
import { similarLocation } from '../core/stock-form';
import { pageMounter } from '../ui/mountPage';
import { StockForm, syncCategories } from '../ui/stock/StockForm';
import type { StockActions, StockShell, StockValues } from '../ui/stock/types';
import { legacyApp, type Category, type LegacyItem } from './globals';
import { stockChanges } from './stock-changes';
import { editDraft, isEditing, measuredByVolume, newDraft, quantityFromPack, restockDraft, settle, type StockDraft } from './stock-draft';
import { addStock, checkProduct, checkStock, packShortage, replaceArchivePhotos, updateStock, type Problem } from './stock-save';
import { buildStockForm, locationsInUse } from './stock-view';

type TextKey = { [Key in keyof StockValues]: StockValues[Key] extends string ? Key : never }[keyof StockValues];
const textFields: Record<string, Exclude<TextKey, 'palatability'>> = {
  fieldBrand: 'brand', fieldName: 'name', fieldSpec: 'spec', fieldSubtype: 'subtype', fieldSubtypeCustom: 'customSubtype', fieldUnit: 'unit',
  fieldNetWeight: 'weight', fieldNetWeightUnit: 'weightUnit', fieldPackCount: 'packCount', fieldPackOuterUnit: 'packOuter', fieldPackSize: 'packSize',
  fieldPrice: 'price', priceCurrencyUnit: 'currency', fieldUsageUnit: 'usageUnit', fieldUsagePerItem: 'usageAmount', fieldProdDate: 'produced', fieldExpDate: 'expires',
  fieldShelfValue: 'shelf', fieldShelfUnit: 'shelfUnit', fieldOpenLimit: 'openLimit', fieldOpenedDate: 'openedDate', fieldFinishedDate: 'finishedDate',
  fieldLocation: 'location', fieldBatch: 'channel', fieldNotes: 'notes', adjustFlavorReason: 'flavorReason', fieldEffectCustom: 'effectName'
};
const switches = { fieldPackagingEnabled: 'packaged', fieldMixedFlavors: 'mixed', fieldIsOpened: 'opened' } as const;

/** 用户已经回答过的问题。 */
interface Answers { shortage?: boolean; location?: string; unit?: boolean; snapshot?: unknown }

export function installStockForm(): void {
  const app = legacyApp();
  const mount = pageMounter('itemModalBackdrop');
  const find = <Type extends HTMLElement>(id: string) => document.getElementById(id) as Type | null;
  const backdrop = () => find('itemModalBackdrop')!;
  const flavorElement = (id: string) => Array.from(document.querySelectorAll<HTMLElement>('#flavorRows .flavor-row')).find(row => row.dataset.flavorId === id);
  let draft: StockDraft;
  /** 打开后有没有改过。 */
  let dirty = false;

  // ---- 读取和显示 ----

  function read(): void {
    // 新批次的件数由组合包装算出时，框里显示的是算出来的，不是用户填的
    if (!quantityFromPack(draft)) draft.quantity = find<HTMLInputElement>('fieldQty')!.value;
    for (const [id, key] of Object.entries(textFields)) draft[key] = find<HTMLInputElement>(id)!.value;
    for (const [id, key] of Object.entries(switches)) draft[key] = find<HTMLInputElement>(id)!.checked;
    draft.usageOpen = find<HTMLDetailsElement>('stockUsageConfig')!.open;
    draft.moreOpen = find<HTMLDetailsElement>('stockFormMore')!.open;
    for (const row of draft.flavors) {
      const element = flavorElement(row.id);
      if (!element) continue;
      const field = (name: string) => element.querySelector<HTMLInputElement>(`[data-flavor-${name}]`);
      row.name = field('name')!.value;
      row.count = field('count')!.value;
      row.garbled = field('count')!.validity.badInput;
      if (row.stock) row.stock.percent = field('percent')?.value ?? row.stock.percent;
    }
  }
  function show(): void {
    mount(<StockForm view={buildStockForm(app, draft)} actions={actions} shell={shell} />);
    backdrop().classList.toggle('is-editing-item', isEditing(draft));
    app.UI.syncNoteFields(backdrop());
  }
  type Rules = ReturnType<typeof stockChanges>;
  const rules = () => stockChanges(app, draft, message => app.UI.showToast(message));
  function act(change: (rules: Rules) => void): void {
    read();
    change(rules());
    settle(app, draft);
    show();
  }

  const invalidFields = () => backdrop().querySelectorAll<HTMLElement>('.is-invalid');
  function clearInvalid(field: HTMLElement | null): void {
    if (!field?.classList.contains('is-invalid')) return;
    field.classList.remove('is-invalid');
    if (field.id !== 'fieldOpenedDate') field.removeAttribute('aria-invalid'); // 开封日期的由组件显示
  }
  function reject({ message, target, flavorId, renames }: Problem): void {
    if (flavorId && renames) act(changes => changes.updateFlavor(flavorId, { naming: true }));
    const field = flavorId ? flavorElement(flavorId)!.querySelector<HTMLElement>(renames ? '[data-flavor-name]' : '[data-flavor-count]') : find(target ?? '');
    if (field) {
      draft.attempted = true;
      const section = field.closest('details');
      if (section) section.open = true;
      act(() => {});
      field.classList.add('is-invalid');
      field.setAttribute('aria-invalid', 'true');
      field.focus({ preventScroll: true });
      field.scrollIntoView?.({ block: 'center' });
    }
    app.UI.showToast(message);
  }

  // ---- 打开和关闭 ----

  function usePhotos(images: string[]): void {
    app.state.photoUploadToken++; // 之前没压缩完的照片不再放进来
    app.state.photoUploadPending = false;
    app.state.formImages = [...images];
  }
  function open(next: StockDraft, images: string[], focusId = 'closeItemModalBtn'): void {
    draft = next;
    dirty = false;
    usePhotos(images);
    invalidFields().forEach(clearInvalid);
    // 用户自己展开、收起的部分，React 不知道
    find<HTMLDetailsElement>('stockUsageConfig')!.open = draft.usageOpen;
    if (find(focusId)?.closest('#stockFormMore')) draft.moreOpen = true;
    find<HTMLDetailsElement>('stockFormMore')!.open = draft.moreOpen;
    closeRatings(null);
    show();
    app.UI.showModal('itemModalBackdrop', focusId);
    backdrop().querySelector('.stock-form-sheet')!.scrollTop = 0; // 从编辑页最下面点「新买了一批同款」时回到顶部
    app.UI.enterPage('item', control => requestClose(control.stay));
    syncCategories(find('modalCatSelector')!);
  }
  function openAdd(): void {
    const category = (app.state.catFilter in app.CATEGORIES ? app.state.catFilter : 'dry') as Category;
    open(newDraft(app, category), []);
  }
  function openEdit(id: string, focusId?: string): void {
    const item = app.state.items.find(entry => entry.id === id);
    if (!item) return;
    open(editDraft(app, item), app.getItemImages(item), focusId);
    warnOldUnit();
  }
  function openRestock(item: LegacyItem | undefined, options?: { blankDates: boolean }): void {
    if (!item) return;
    const next = restockDraft(app, item, Boolean(options?.blankDates));
    draft = next;
    if (!next.weight && next.category !== 'supplies' && !measuredByVolume(next.category)) rules().fillWeight();
    rules().computeDate();
    open(next, app.getItemImages(item));
    warnOldUnit();
    app.UI.showToast('已带入同款资料，请确认新批次日期与数量');
  }
  function warnOldUnit(): void {
    if (draft.category === 'supplies' && !app.SUPPLY_SPEC_UNITS.includes(draft.weightUnit)) app.UI.showToast('旧规格单位不再适用，请选择容量单位');
  }

  function close(): void {
    usePhotos([]);
    dirty = false;
    show();
    app.UI.hideModal('itemModalBackdrop');
    app.UI.leavePage();
  }
  function requestClose(stay?: () => void): void {
    if (!dirty) { close(); return; }
    app.UI.openConfirm('放弃这次修改？', '已填写的内容还没有保存，放弃后无法找回。', '继续编辑', () => stay?.(), {
      confirmTone: 'accent', unsaved: true, alternativeLabel: '放弃修改', onAlternative: close
    });
  }

  // ---- 保存 ----

  function save(answers: Answers = {}): void {
    const { Storage, Domain, UI, Utils } = app;
    if (!Storage.canMutate()) return;
    if (app.state.photoUploadPending) { UI.showToast('照片正在压缩，请完成后再保存'); return; }
    act(() => {});
    const again = (more: Answers) => save({ ...answers, ...more });

    const productProblem = checkProduct(app, draft);
    if (productProblem) { reject(productProblem); return; }
    const shortage = packShortage(app, draft);
    if (shortage && !answers.shortage) {
      const { used, total, unit } = shortage;
      UI.openConfirm('新总数少于已消耗数量', `已消耗 ${Utils.formatNumber(used)} ${unit}，新总数只有 ${total} ${unit}，剩余将记为 0。确认保存吗？`, '确认保存',
        () => again({ shortage: true }), { confirmTone: 'accent' });
      return;
    }
    const checked = checkStock(app, draft);
    if ('message' in checked) { reject(checked); return; }
    // 其余格式和范围由浏览器检查
    const invalid = Array.from(find<HTMLFormElement>('itemForm')!.elements as HTMLCollectionOf<HTMLInputElement>)
      .find(field => field.willValidate && !field.validity.valid && !field.closest('.hidden-view, details:not([open])'));
    if (invalid) {
      reject({ message: '请检查此字段的格式或数值范围', target: invalid.id, flavorId: invalid.closest<HTMLElement>('[data-flavor-id]')?.dataset.flavorId });
      return;
    }

    const location = draft.location.trim(), similar = answers.location === location ? '' : similarLocation(location, locationsInUse(app));
    if (similar) {
      UI.openConfirm('是同一个地方吗？', '合并后，筛选时不会分成两个位置。', '合并', () => {
        draft.location = similar;
        show();
        again({ location: similar });
      }, {
        confirmTone: 'accent', facts: [{ label: '你填的', value: location }, { label: '已有的', value: similar, accent: true }],
        alternativeLabel: '保持独立', onAlternative: () => again({ location })
      });
      return;
    }

    const { original, record, adjustments, unitChanged } = checked;
    const token = app.state.photoUploadToken, revision = Storage.getSaveState().memoryRevision, { id, unit } = draft;
    /** 用户回答期间表单没换、数据没变。 */
    const unchanged = () => Storage.canMutate() && app.state.photoUploadToken === token && Storage.getSaveState().memoryRevision === revision &&
      draft.id === id && find<HTMLSelectElement>('fieldUnit')!.value === unit && !backdrop().classList.contains('hidden-view');

    const photos = JSON.stringify(app.state.formImages);
    if (original && JSON.stringify(app.getItemImages(original)) !== photos) {
      if (Domain.isArchiveUndoBatch(original, app.state.items, app.state.logs, app.state.stockHistory)) {
        UI.showToast('这组照片用于撤销核销，请从对应的历史归档编辑照片。');
        return;
      }
      if (original.quantity > 0 && record.quantity <= 0) { UI.showToast('请先保存当前批次的照片，再归零库存。'); return; }
      if (original.quantity <= 0) {
        const label = [original.name, original.finishedDate, original.batchCode].filter(Boolean).join(' · ');
        UI.openConfirm('确认修改历史归档照片？', `本次只保存「${label}」的照片。其他资料可单独保存。`, '确认修改照片', () => {
          if (!unchanged() || JSON.stringify(app.state.formImages) !== photos || !replaceArchivePhotos(app, original, [...app.state.formImages])) return;
          Storage.saveToStorage(false, saved => { if (saved) UI.showToast('历史归档照片已保存'); });
          close();
          UI.renderAll();
        }, { confirmTone: 'accent' });
        return;
      }
    }
    if (unitChanged && !answers.unit) {
      UI.openConfirm('确认更正内包装单位？', `仅更正单位，数量 ${Utils.formatNumber(Number(original!.quantity) || 0)} 不变，历史记录里的单位也会一起更新。`, '确认保存',
        () => { if (unchanged()) again({ unit: true }); }, { confirmTone: 'accent' });
      return;
    }
    if (unitChanged && !answers.snapshot) {
      Storage.savePreRestoreSnapshot((ok, snapshot) => {
        if (!unchanged()) return;
        if (ok) again({ snapshot: snapshot || true });
        else UI.showToast('无法保存操作前快照，单位更正已取消。');
      }, { defer: true });
      return;
    }

    // 更正单位会改到历史记录，没能完整保存就全部退回
    const { items, logs, stockHistory, settings, statusFilter } = app.state;
    const before = unitChanged ? structuredClone({ items, logs, stockHistory, settings, statusFilter }) : null;
    const first = !original && isFirstItem(app);
    if (original) updateStock(app, original, record, adjustments, draft.flavorReason.trim());
    else addStock(app, record, draft.mode === 'restock');
    const cleared = first && dropSamples(app);
    if (unitChanged) Domain.syncStockUnitCorrection(record, original!.unit!);
    const message = original ? '修改已保存' : draft.mode === 'restock' ? '同款新批次已复购入库' : '新批次已入库';
    const saving = Storage.getSaveState().memoryRevision;
    Storage.saveToStorage(false, (ok, _outcome, savedRevision) => {
      if (!ok && before && (savedRevision || saving) === Storage.getSaveState().memoryRevision) {
        Object.assign(app.state, before);
        Storage.recordSaveRollback(savedRevision);
        UI.renderAll();
        UI.showToast('保存失败，单位及历史记录已恢复原状。');
      } else if (ok) {
        if (!first || !UI.openFirstItem!(record, cleared)) UI.showToast(message);
        if (unitChanged) close();
      }
    }, { requireComplete: unitChanged, snapshot: answers.snapshot === true ? null : answers.snapshot });
    if (!unitChanged) close();
    UI.renderAll();
  }

  // ---- 照片 ----

  function addPhotos(files: File[]): void {
    const { UI, Utils, Storage, MAX_ITEM_IMAGES: most } = app;
    if (!files.length) return;
    if (app.state.photoUploadPending) { UI.showToast('照片正在压缩，请稍候再添加'); return; }
    if (files.length + app.state.formImages.length > most) {
      UI.showToast(`最多 ${most} 张照片，本次未添加；还可添加 ${most - app.state.formImages.length} 张`);
      return;
    }
    const token = ++app.state.photoUploadToken, added: string[] = [];
    let kilobytes = 0;
    app.state.photoUploadPending = true;
    refresh();
    const finish = (message?: string) => {
      app.state.photoUploadPending = false;
      refresh();
      if (message) UI.showToast(message);
    };
    // 一张一张压缩；有一张失败就都不加
    const compress = (index: number) => Utils.compressImageFile(files[index]!, photo => {
      if (token !== app.state.photoUploadToken) return;
      if (!Storage.canMutate()) { finish(); return; }
      if (!photo?.dataUrl) { finish(`第 ${index + 1} 张照片读取或压缩失败，本次未添加，请重试`); return; }
      added.push(photo.dataUrl);
      kilobytes += photo.kb;
      if (index + 1 < files.length) { compress(index + 1); return; }
      app.state.formImages = [...app.state.formImages, ...added];
      finish(`已添加 ${added.length} 张照片，共约 ${kilobytes} KB`);
    });
    compress(0);
  }
  const refresh = () => act(() => {});
  function arrangePhotos(images: string[], focusIndex: number): void {
    if (app.state.photoUploadPending) return;
    app.state.formImages = images;
    refresh();
    (document.querySelector<HTMLElement>(`#formPhotoThumbs [data-photo-cover="${focusIndex}"]`) ?? find('pickPhotoBtn')!).focus();
  }

  // ---- 功效 ----

  function toggleEffect(tag: string): void {
    draft.effects = draft.effects.includes(tag) ? draft.effects.filter(effect => effect !== tag) : [...draft.effects, tag];
  }
  /** 新建一个功效并选上。 */
  function createEffect(asked: boolean): void {
    const { UI, Utils, EFFECT_ICONS: { custom } } = app;
    const name = draft.effectName.trim();
    const ask = (message: string) => {
      UI.showToast(message);
      find('fieldEffectCustom')!.focus();
    };
    if (!name) { if (asked) ask('请输入功效名称'); return; }
    if ([...name].length > custom.maxLength) { ask(`功效名称最多 ${custom.maxLength} 个字`); return; }
    if (!Utils.isPresetEffect(name) && !Utils.getCustomEffects().some(effect => effect.name === name)) Utils.addCustomEffect(name, draft.picker.color);
    if (!draft.effects.includes(name)) draft.effects = [...draft.effects, name];
    draft.picker.creating = false;
    draft.effectName = '';
  }

  // ---- 操作 ----

  const shell: StockShell = {
    mountFloatBack: options => app.UI.mountFormFloatBack(options),
    bindHScroll: outer => app.UI.bindHScroll(outer)
  };
  function edited(id: string, change: (rules: Rules) => void): void {
    dirty = true;
    clearInvalid(id ? find(id) : document.activeElement as HTMLElement | null); // 口味的数量框没有 id
    act(change);
  }
  const actions: StockActions = {
    input(id) { edited(id, changes => changes.byInput[id]?.()); },
    change(id) {
      const previous = { ...draft };
      edited(id, changes => changes.byChange[id]?.(previous));
    },
    pressed() { dirty = true; },
    back: () => requestClose(),
    save: () => save(),
    remove: () => runItemAction(app, 'delete', draft.id),
    buyAgain: () => openRestock(app.state.items.find(item => item.id === draft.id)),
    selectCategory(category) {
      act(changes => changes.selectCategory(category));
      if (category === 'supplies') invalidFields().forEach(clearInvalid);
    },
    selectUsage(usage) { act(() => { draft.usage = usage; }); },
    pickBrand(brand) { act(changes => { draft.brand = brand; changes.fillFromSameProduct(); }); },
    pickLocation(location) {
      act(() => { draft.location = location; });
      find('fieldLocation')!.focus();
    },
    pickChannel(channel) {
      act(() => { draft.channel = channel; });
      find('fieldBatch')!.focus();
    },
    pickWeight(grams) { edited('fieldNetWeight', changes => changes.pickWeight(grams)); },
    pickWeightUnit(unit) { act(changes => changes.pickWeightUnit(unit)); },
    stepQuantity(by) { edited('fieldQty', changes => changes.stepQuantity(by)); },
    touchPackaging() { act(() => { draft.packTouched = true; }); },
    selectDateMode(mode) { act(changes => changes.selectDateMode(mode)); },
    confirmProduced() { act(changes => changes.confirmProduced()); },
    pickShelf(months) { act(changes => changes.pickShelf(months)); },
    produceFromExpiry() { act(changes => changes.produceFromExpiry()); },
    ratePalatability(key) { act(() => { draft.palatability = key; }); },
    addPhotos,
    coverPhoto(index) {
      const images = [...app.state.formImages], [cover] = images.splice(index, 1);
      arrangePhotos([cover!, ...images], 0);
    },
    removePhoto(index) { arrangePhotos(app.state.formImages.filter((_, at) => at !== index), Math.min(index, app.state.formImages.length - 2)); },
    addFlavor(name) { act(changes => changes.addFlavor(name)); },
    distributeFlavors() { act(changes => changes.distributeFlavors()); },
    flavor: {
      remove(id) { act(changes => changes.removeFlavor(id)); },
      edit(id) { act(changes => changes.updateFlavor(id, { naming: true })); },
      finishName(id) { act(() => { for (const row of draft.flavors) if (row.id === id && row.name.trim()) row.naming = false; }); },
      step(id, by) { act(changes => changes.stepFlavor(id, by)); },
      toggleOpened(id) { act(() => { for (const { id: rowId, stock } of draft.flavors) if (rowId === id && stock) stock.panelOpen = !stock.panelOpen; }); },
      rate(id, key) { act(changes => changes.updateFlavor(id, { rating: key })); }
    },
    effects: {
      open(opened) {
        act(() => {
          if (!opened && draft.picker.creating) createEffect(false);
          if (!opened) draft.effectName = '';
          draft.picker = { ...draft.picker, open: opened, creating: false, group: '全部' };
        });
      },
      toggle(tag) { act(() => toggleEffect(tag)); },
      group(name) { act(() => { draft.picker.group = name; }); },
      remove(tag) {
        act(() => {
          app.Utils.removeCustomEffect(tag);
          draft.effects = draft.effects.filter(effect => effect !== tag);
        });
      },
      create(creating) { act(() => { draft.picker.creating = creating; }); },
      color(color) { act(() => { draft.picker.color = color; }); },
      add() { act(() => createEffect(true)); }
    }
  };

  /** 点别处时收起口味的适口性选项。 */
  function closeRatings(target: Node | null): void {
    backdrop().querySelectorAll<HTMLDetailsElement>('.flavor-rating-picker[open]').forEach(picker => { if (!picker.contains(target)) picker.open = false; });
  }
  /** 键盘弹出时把底栏抬到键盘上方，正在填的框保持可见。 */
  function followKeyboard(viewport: VisualViewport): void {
    const page = document.documentElement, { style, classList } = backdrop();
    const keyboard = viewport.scale === 1 && viewport.height < page.clientHeight - 100;
    style.setProperty('--stock-form-keyboard-offset', (keyboard ? Math.max(0, page.clientHeight - viewport.height - viewport.offsetTop) : 0) + 'px');
    if (keyboard) style.setProperty('--stock-form-viewport-height', viewport.height + 'px');
    else style.removeProperty('--stock-form-viewport-height');
    const field = document.activeElement;
    if (keyboard && field?.closest('#itemForm .stock-form-body') && !classList.contains('hidden-view')) field.scrollIntoView?.({ block: 'nearest' });
  }

  app.UI ??= {} as typeof app.UI;
  Object.assign(app.UI, {
    mountStockForm() {
      draft = newDraft(app, 'dry');
      show();
      backdrop().addEventListener('click', event => closeRatings(event.target as Node));
      const viewport = window.visualViewport;
      if (viewport) for (const type of ['resize', 'scroll']) viewport.addEventListener(type, () => followKeyboard(viewport));
    },
    openAddModal: openAdd,
    openEditModal: openEdit,
    openRestockModal: openRestock,
    closeItemModal: close,
    requestCloseItemModal: requestClose,
    syncModalPhotoUI: refresh
  } satisfies Partial<typeof app.UI>);
}
