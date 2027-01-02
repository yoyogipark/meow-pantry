// 把记录弹窗（喂食、用药、营养品、护理）接到旧代码上：打开、关闭，以及保存前后要问用户的事。
// 输入框以页面上的内容为准：每次操作先读出来，套用规则，再重画。

import { consume } from '../actions/stock';
import { showSavedToast } from './log-actions';
import { pageMounter } from '../ui/mountPage';
import { FeedForm } from '../ui/feed/FeedForm';
import type { BatchView, FeedActions, FeedMode, FeedShell, FeedValues } from '../ui/feed/types';
import {
  backToStock, backToToday, canSwapPack, canUseGrams, canUseScoops, changeBatch, changeCareType, changeSlot, chooseNoPortion, choosePortion, chosenFlavor, chosenItem, editFeedDraft, feedMode, inGrams,
  isCurrentEntry, limitGrams, newFeedDraft, reminderDraft, setReminder, settleDate, settleKind, settlePortion, suggestedReminder, switchScoops, switchUnit, tookFlavorStock, useFlavor, portionInUse,
  type FeedDraft, type FeedStart
} from './feed-draft';
import { parsePortion } from './feed-portion';
import { addFeed, checkFeed, feedRisks, moveFlavor, renameFlavor, saveNursing, updateFeed, type FinishedPack } from './feed-save';
import { buildBatches, buildFeedForm } from './feed-view';
import { legacyApp, type LegacyLog } from './globals';
import { countPack, countSwitch, keepCount } from './piece-count';

type TextKey = { [Key in keyof FeedValues]: FeedValues[Key] extends string ? Key : never }[keyof FeedValues];
const textFields: Record<string, TextKey> = {
  feedActualTime: 'time', feedDateInput: 'date', feedBrandInput: 'brand', feedNameInput: 'name', feedCategorySelect: 'category', feedManualFlavor: 'manualFlavor',
  feedFlavorSelect: 'flavorId', feedAmountInput: 'amount', feedScoopGrams: 'scoopGrams', feedStockSearch: 'search', feedNoteInput: 'note', feedMedicationOutcome: 'outcome', feedMedicationUsageMode: 'usageMode',
  feedNextReminderDays: 'reminder', feedCustomReminderDays: 'customDays', feedNursingOther: 'other', feedFlavorPal: 'rating'
};
const switches = { feedDeductStock: 'deduct', feedAutoOpen: 'open' } as const;
const lockedMessage = '这条记录已关联库存，无法切换';

export function installFeedForm(): void {
  const app = legacyApp();
  const mount = pageMounter('feedModalBackdrop');
  const find = <Type extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as Type | null;
  const backdrop = () => find<HTMLElement>('feedModalBackdrop')!;
  const tell = (message: string) => { if (message) app.UI.showToast(message); };
  let draft: FeedDraft;
  let dirty = false;
  /** 正在保存，或者在等用户确认。 */
  let saving = false;
  /** 批次列表可能很长：弹窗开着时只在换类型后重新整理。 */
  let list: { draft: FeedDraft; mode: FeedMode; batches: BatchView[] } | null = null;

  // ---- 读取和显示 ----

  function read(): void {
    for (const [id, key] of Object.entries(textFields)) draft[key] = find(id)!.value;
    for (const [id, key] of Object.entries(switches)) draft[key] = find(id)!.checked;
    draft.projects = Array.from(backdrop().querySelectorAll<HTMLInputElement>('[data-nursing-project]:checked'), field => field.value);
  }
  function show(): void {
    const mode = feedMode(draft);
    if (list?.draft !== draft || list.mode !== mode) list = { draft, mode, batches: buildBatches(app, draft) };
    mount(<FeedForm view={buildFeedForm(app, draft, list.batches, saving)} actions={actions} shell={shell} />);
    app.UI.syncNoteFields(backdrop());
  }
  function act(change: () => void): void {
    read();
    change();
    show();
  }
  const settle = (amountChanged = false) => settlePortion(app, draft, amountChanged);

  /** 份量太长时先缩小字号，还放不下就去掉「（约43g）」。 */
  function fitAmount(): void {
    const field = find('feedAmountInput')!, overflows = () => field.scrollWidth > field.clientWidth;
    draft.amountLong = false;
    show();
    if (!overflows()) return;
    draft.amountLong = true;
    show();
    if (!overflows()) return;
    draft.amount = draft.amount.replace(/\s*（约[^）]*）$/, '');
    show();
  }

  // ---- 打开和关闭 ----

  function open(next: FeedDraft): void {
    draft = next;
    dirty = saving = false;
    for (const picker of backdrop().querySelectorAll<HTMLDetailsElement>('.feed-meal-picker')) picker.open = false;
    show();
    app.UI.showModal('feedModalBackdrop', 'closeFeedModalBtn');
    for (const scroller of backdrop().querySelectorAll('.feed-form-sheet, .feed-form-fields')) scroller.scrollTop = 0;
  }
  function close(): void {
    app.UI.hideModal('feedModalBackdrop');
    draft.typeMenu = false;
    show();
  }
  function requestClose(): void {
    if (!dirty) { close(); return; }
    app.UI.openConfirm('放弃这次修改？', '已填写的内容还没有保存，放弃后无法找回。', '继续编辑', () => {}, {
      confirmTone: 'accent', unsaved: true, alternativeLabel: '放弃修改', onAlternative: close
    });
  }

  // ---- 保存 ----

  function setSaving(on: boolean): void {
    saving = on;
    show();
  }
  /** confirmed：用户已经确认过的内容；又改了就要重新问。 */
  function save(confirmed = ''): void {
    const { UI, Storage } = app;
    if (saving || backdrop().classList.contains('hidden-view')) return;
    read();
    const feed = checkFeed(app, draft);
    if ('message' in feed) {
      if (feed.amount) {
        draft.amountError = feed.message;
        show();
      } else tell(feed.message);
      if (feed.target) find(feed.target)!.focus();
      return;
    }
    const done = () => {
      app.App.selectLogDate(feed.date);
      close();
      UI.closePantryDetail?.();
      UI.renderAll();
    };
    if (feed.mode === 'nursing') {
      if (!saveNursing(app, draft, feed)) return;
      Storage.saveToStorage(false, ok => { if (ok) tell('护理记录已保存'); });
      done();
      return;
    }

    const content = JSON.stringify([draft.editId, draft.itemId, feed.fedAt, feed.date, feed.category, feed.brand, feed.name, feed.amount, feed.mode]);
    const risks = feedRisks(app, draft, feed);
    if (risks.length && confirmed !== content) {
      const release = () => setSaving(false);
      setSaving(true);
      UI.openConfirm(risks.length > 1 ? `有 ${risks.length} 处请再确认` : risks[0]!.title, '确认没填错，再保存。', '仍然保存', () => {
        release();
        save(content);
      }, { facts: risks, alternativeLabel: '返回修改', onAlternative: release, onCancel: release, confirmTone: 'accent' });
      return;
    }
    if (draft.editId) {
      const finish = (message: string) => {
        const keepsDeduction = updateFeed(app, draft, feed);
        Storage.saveToStorage(false, ok => { if (ok) tell(message || (keepsDeduction ? '份量已修改，原库存扣减仍保留' : '每日记录修改已保存')); });
        done();
      };
      const took = tookFlavorStock(app, draft), result = moveFlavor(app, draft, feed);
      if (result.problem === undefined) { finish(result.moved && took ? '口味已改，库存也换过来了' : ''); return; }
      UI.openConfirm('只改口味，库存不动？', `${result.problem}，库存没法自动换。保存后请到粮仓核对这两种口味的数量。`, '只改口味', () => {
        renameFlavor(app, draft);
        finish('口味已改，请到粮仓核对库存');
      }, { confirmTone: 'accent' });
      return;
    }
    const result = addFeed(app, draft, feed);
    if (result.problem !== undefined) {
      if (!result.careOnly) { tell(result.problem); return; }
      const care = feed.mode === 'supplement' ? '营养品' : '用药';
      UI.openConfirm('本次无法扣减库存', `${result.problem} 可以继续保存${care}记录。`, '仅记录' + care, () => {
        draft.deduct = false;
        show();
        save();
      }, { confirmTone: 'accent' });
      return;
    }
    if (result.blocked) return;
    const { log, undoOpening, finished } = result;
    // 要问是否核销时，「已记录」等选完再显示，不盖住问题。
    let saved = false, asking = Boolean(finished);
    const showSaved = () => { if (saved && !asking) showSavedToast(app, log.id, undoOpening); };
    Storage.saveToStorage(false, ok => { saved = ok; showSaved(); });
    done();
    if (finished) askToFinish(log, finished, undoOpening, () => { asking = false; showSaved(); });
  }
  function askToFinish(log: LegacyLog, { item, plan, finish }: FinishedPack, undoOpening: (() => boolean) | null, onSkip: () => void): void {
    const unit = item.unit || (item.category === 'med' ? '支' : '袋'), units = plan.sealedUnits ?? 1;
    app.UI.openConfirm(`这${units > 1 ? ' ' + units : ''}${unit}已用完，是否核销？`, '核销后将减少库存并更新归档。', '确认核销', () => {
      if (!finish()) return;
      app.Storage.saveToStorage(false, ok => { if (ok) showSavedToast(app, log.id, undoOpening); });
      app.UI.renderAll();
    }, { confirmTone: 'accent', alternativeLabel: '暂不', onAlternative: onSkip, onCancel: onSkip });
  }

  /** 开着的这包算吃完，减 1 包；顺便记下一包几粒，填好的份量算在新的一包上。 */
  function swapPack(): void {
    const { UI, state, Storage } = app, current = draft, item = chosenItem(app, draft);
    if (!item || !canSwapPack(app, draft)) return;
    const unit = item.unit || '件', { quantity, openedDate } = item, left = app.Utils.round2(quantity - 1), counted = countPack(app, item);
    UI.openConfirm(`换新的一${unit}？`, `上一${unit}算吃完了，在库 ${app.Utils.formatQuantity(quantity, unit)}变成 ${app.Utils.formatQuantity(left, unit)}`, `换新${unit}`, checked => {
      if (draft !== current || !Storage.canMutate() || !state.items.includes(item) || item.quantity !== quantity || !item.isOpened || item.openedDate !== openedDate) {
        tell('库存已变化，请重新打开再试');
        return;
      }
      const forget = counted && checked ? keepCount(item, counted) : null;
      if (!consume(app, item, 1, undefined, null, ok => { if (ok) tell(`已换新${unit}，在库 ${app.Utils.formatQuantity(left, unit)}`); })) forget?.();
      list = null;
      act(() => settle(true));
      UI.renderAll();
    }, { confirmTone: 'accent', toggle: counted ? countSwitch(app, item, counted, '上一') : undefined });
  }

  // ---- 操作 ----

  /** 选日期会先发 input 再发 change；不在 input 时就记下来，日期会先被改回原来的。 */
  function readReminderDate(): void {
    const days = app.Utils.diffDaysBetween(draft.date, find('feedCustomReminderDate')!.value) ?? 0;
    draft.customDays = days > 0 ? String(days) : '';
  }
  const byInput: Record<string, () => void> = {
    feedScoopGrams() { settle(true); },
    feedCustomReminderDate: readReminderDate,
    feedAmountInput() {
      const item = chosenItem(app, draft);
      chooseNoPortion(draft);
      if (canUseGrams(app, draft, item) && inGrams(app, draft, item)) tell(limitGrams(app, draft, item));
      settle(draft.amount !== draft.countedAmount);
    }
  };
  const byChange: Record<string, () => void> = {
    feedStockSelect() { changeBatch(app, draft, find('feedStockSelect')!.value); },
    feedFlavorSelect() { settle(useFlavor(app, draft)); },
    feedFlavorPal() { draft.ratingChosen = true; },
    feedMedicationUsageMode() { draft.usageModeChosen = true; },
    feedCategorySelect() { settleKind(app, draft); },
    feedCustomReminderDate: readReminderDate,
    feedDeductStock() {
      draft.deductRefused = !draft.deduct;
      if (!draft.deduct && draft.rollover) draft.open = false;
      settle();
    },
    feedAutoOpen() {
      if (!draft.open) {
        const item = chosenItem(app, draft), portion = item && portionInUse(app, draft, item, chosenFlavor(app, draft, item)), whole = Number.isSafeInteger(portion?.fraction);
        if (draft.rollover || (!draft.care && !whole)) draft.deduct = false;
        else if (draft.deductOff && whole && isCurrentEntry(app, draft)) draft.deduct = true;
      }
      settle();
    },
    feedDateInput() {
      draft.dateChosen = true;
      if (!draft.editId && !draft.timeChosen && draft.date !== app.Utils.getLocalTodayStr()) draft.time = '';
      if (!isCurrentEntry(app, draft)) draft.deduct = false;
      settleDate(app, draft);
      settle();
    },
    feedActualTime() {
      draft.timeChosen = true;
      const slot = app.Utils.getMealSlotFromDateTime(draft.time);
      if (!draft.editId && !draft.slotChosen && slot && draft.slot !== 'care') {
        draft.slot = slot;
        settleKind(app, draft);
      } else settleDate(app, draft);
      settle();
    }
  };
  function selectSlot(slot: string): void {
    if (!changeSlot(app, draft, slot)) tell(lockedMessage + '记录类型');
  }
  function selectCareType(type: Parameters<FeedActions['selectCareType']>[0]): void {
    if (!changeCareType(app, draft, type)) tell(lockedMessage + '类型');
  }

  const shell: FeedShell = {
    get openIcon() { return app.ICON_OPEN; },
    bindScrollDivider: (scroller, header) => app.UI.bindScrollDivider(scroller, header),
    bindSwipeClose: (sheet, onClose) => app.UI.bindSheetSwipeClose(sheet, onClose)
  };
  const actions: FeedActions = {
    input(id) { act(() => byInput[id]?.()); },
    change(id) {
      const key = switches[id as keyof typeof switches];
      if (key && draft[key] === find(id)!.checked) return; // 点击时已经处理过
      act(() => byChange[id]?.());
    },
    pressed() { dirty = true; },
    close: requestClose,
    save: () => save(),
    toggleTypeMenu(opened) { act(() => { draft.typeMenu = opened; }); },
    selectKind(kind) {
      act(() => {
        draft.typeMenu = false;
        const care = kind !== 'food', slots = app.Utils.mealSlotOptions().map(slot => slot.id);
        if ((draft.slot === 'care') !== care) selectSlot(care ? 'care' : slots.includes(draft.lastFoodSlot) ? draft.lastFoodSlot : slots.find(slot => slot !== 'care')!);
        if (care && draft.slot === 'care') selectCareType(kind);
      });
    },
    selectCareType(type) { act(() => selectCareType(type)); },
    backToToday() { act(() => backToToday(app, draft)); },
    selectSlot(slot) { act(() => selectSlot(slot)); },
    chooseDate() { act(() => { draft.choosingDate = true; }); },
    selectDate(date) {
      act(() => {
        draft.date = date;
        draft.dateChosen = true;
        settleDate(app, draft);
        settle();
      });
    },
    selectBatch(id) { if (!draft.locked) act(() => changeBatch(app, draft, id)); },
    selectFlavor(id) {
      act(() => {
        draft.flavorId = id;
        settle(useFlavor(app, draft));
      });
    },
    flavorMissing() { tell('请选择实际喂食的口味'); },
    selectCategory(category) {
      act(() => {
        draft.category = category as typeof draft.category;
        settleKind(app, draft);
      });
    },
    selectUsageMode(usageMode) { act(() => { Object.assign(draft, { usageMode, usageModeChosen: true }); }); },
    backToStock() { act(() => backToStock(app, draft)); },
    toggleProject() {
      act(() => { if (feedMode(draft) === 'nursing' && !draft.reminderChosen) setReminder(draft, suggestedReminder(app, draft)); });
    },
    selectUnit(grams) {
      act(() => {
        if (canUseScoops(draft, chosenItem(app, draft))) switchScoops(app, draft, !grams);
        else tell(switchUnit(app, draft, grams));
      });
      fitAmount();
    },
    selectPortion(chip) {
      act(() => tell(choosePortion(app, draft, chip)));
      fitAmount();
    },
    recordOpening() {
      const item = chosenItem(app, draft), stock = chosenFlavor(app, draft, item) ?? item;
      tell(Number(stock?.openRemainFraction) > 0 ? '请填写超过当前开封余量的份量，再记录新开封' : '请先在库存中填写当前开封余量，再记录新开封');
    },
    swapPack,
    rate(value) {
      act(() => {
        draft.rating = value;
        draft.ratingChosen = true;
      });
    },
    selectOutcome(value) { act(() => { draft.outcome = value; }); },
    selectReminder(value) {
      act(() => {
        if (feedMode(draft) === 'nursing') draft.reminderChosen = true;
        draft.reminder = value;
      });
    },
    amountInvalid(field) { act(() => { draft.amountError = field.validity.valueMissing ? '请填写喂食份量或选择下方快捷份量' : field.validationMessage; }); }
  };

  const start = (options: FeedStart) => open(newFeedDraft(app, options));
  app.UI ??= {} as typeof app.UI;
  Object.assign(app.UI, {
    mountFeedForm() {
      draft = newFeedDraft(app, { manual: true });
      show();
      const element = backdrop();
      element.addEventListener('click', event => { if (event.target === element) requestClose(); });
    },
    openFeedModal: (itemId, date, manual, fixedProduct, fromDaily) => start({ itemId, date, manual, fixedProduct, fromDaily }),
    openFeedFromReminder: log => open(reminderDraft(app, log)),
    openEditFeedModal(logId) {
      const log = app.state.logs.find(entry => entry.id === logId);
      if (log) open(editFeedDraft(app, log));
    },
    closeFeedModal: close,
    requestCloseFeedModal: requestClose,
    parseFeedPortion: (text, item) => parsePortion(app, text, item)
  } satisfies Partial<typeof app.UI>);
}
