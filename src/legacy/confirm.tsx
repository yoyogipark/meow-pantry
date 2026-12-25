// 全应用共用的确认弹窗：UI.openConfirm。选项都以页面上的内容为准，点「确定」时再读。

import { pageMounter } from '../ui/mountPage';
import { ConfirmSheet, type ConfirmActions } from '../ui/dialogs/ConfirmSheet';
import type { CompareSide, ConfirmView } from '../ui/dialogs/types';
import { legacyApp, type ConfirmOptions, type ConfirmResult, type LegacyApp, type LegacyItem } from './globals';
import { buildOpenDate } from './open-date';
import { coverFrom } from './pantry-cards';

interface Question { key: number; title: string; message: string; ok: string; options: ConfirmOptions; onConfirm: ConfirmResult }

export function installConfirm(): void {
  const app = legacyApp();
  const mount = pageMounter('confirmModalBackdrop');
  const backdrop = () => document.getElementById('confirmModalBackdrop')!;
  const find = (id: string) => document.getElementById(id) as HTMLInputElement;
  const picked = (name: string) => backdrop().querySelector<HTMLInputElement>(`[name="${name}"]:checked`)?.value ?? '';

  let asked: Question = { key: 0, title: '确认操作', message: '', ok: '确定', options: {}, onConfirm: () => {} };
  /** 弹窗开着、还没回答。 */
  let waiting = false;
  // 需要跟着显示变化的几项
  let extra = false, quantity = 0, meal = '', discarding = '', choice = '', compareReady = false;
  let openDate = '', saidDate = '';
  let sides: CompareSide[] = [];

  function buildView(): ConfirmView {
    const { Utils } = app, { key, title, message, ok, options } = asked;
    const { redemption, discard, deleteLog, openDateItem, label } = options, usesMedication = Boolean(options.medicationUsageMode);
    const record = deleteLog ?? discard?.card, date = openDateItem ? buildOpenDate(app, openDateItem, openDate, saidDate) : null;
    const quantities = !redemption ? [] : [
      ...redemption.quantity > 1 && !redemption.all ? [{ value: '1', label: '1' + redemption.unit }] : [], { value: String(redemption.quantity), label: `全部 ${redemption.quantity}${redemption.unit}` }
    ];
    const least = discard?.whole ? '1' : '0.01', many = quantity > 1;
    return {
      key, title, message, facts: options.facts ?? [], cancel: options.alternativeLabel || '取消', restoreMode: Boolean(options.restoreMode), usageMode: options.medicationUsageMode ?? '', quantities,
      subtitle: discard ? '只扣库存，不记录喂食，丢掉后不能撤回' : deleteLog ? '删除后无法恢复' : openDateItem ? describe(app, openDateItem) : '',
      ok: { label: ok || '确定', accent: Boolean(options.backupConfirm) || options.confirmTone === 'accent', disabled: Boolean(date?.error) || Boolean(options.compare && !choice) },
      openDate: date, compare: options.compare ? { ready: compareReady, sides } : null,
      record: record ? {
        cover: record.cover ? coverFrom(app, record.cover, record.item) : null, iconHtml: Utils.getCategoryIcon(record.category), name: record.name, meta: record.meta, amount: deleteLog?.amount ?? null
      } : null,
      extra: label ? { label, checked: Boolean(options.defaultChecked), restore: deleteLog?.restore ?? '' } : null,
      toggle: options.toggle ?? null,
      meal: { shown: many && extra, value: meal, max: many ? String(quantity) : '', label: redemption ? `实际${usesMedication ? '用' : '吃'}了几${redemption.unit}` : '' },
      discard: discard ? {
        value: discarding, min: least, step: least, max: String(discard.quantity), fixed: Boolean(discard.fixed), most: '最多 ' + Utils.formatQuantity(discard.quantity, discard.unit), unit: discard.unit,
        canLess: !discard.fixed && Number(discarding) > Number(least), canMore: !discard.fixed && Number(discarding) < discard.quantity
      } : null
    };
  }
  function show(): void {
    const view = buildView();
    mount(<ConfirmSheet key={view.key} view={view} actions={actions} />);
  }
  function read(): void {
    extra = find('confirmExtraCheckbox').checked;
    quantity = Number(find('confirmStockQuantity').value);
    meal = find('confirmMealQuantity').value;
    discarding = find('confirmDiscardQuantity').value;
    choice = picked('medicalMergeChoice');
  }

  function open(title: string, message: string, ok: string, onConfirm: ConfirmResult, options: ConfirmOptions = {}): void {
    asked = { key: asked.key + 1, title, message, ok, onConfirm, options };
    waiting = true;
    extra = Boolean(options.label && options.defaultChecked);
    quantity = options.redemption ? options.redemption.quantity > 1 && !options.redemption.all ? 1 : options.redemption.quantity : 0;
    meal = choice = '';
    discarding = options.discard ? String(options.discard.quantity) : '';
    openDate = saidDate = options.openDateItem ? options.openDate || app.Utils.getTodayStr() : '';
    prepareComparison(options.compare);
    const classes = {
      'confirm-delete-log': options.deleteLog, 'confirm-open-action': options.confirmTone === 'accent', 'confirm-backup': options.backupConfirm, 'confirm-unsaved': options.unsaved,
      'confirm-discard': options.discard, 'confirm-open-date': options.openDateItem
    };
    for (const [name, on] of Object.entries(classes)) backdrop().classList.toggle(name, Boolean(on));
    show();
    app.UI.showModal('confirmModalBackdrop', options.discard || options.restoreMode || options.compare ? 'confirmCancelBtn' : 'confirmOkBtn');
  }
  function prepareComparison(compare: ConfirmOptions['compare']): void {
    if (!compare) return;
    const { incomingAttachments, localAttachments } = compare, { key } = asked, text = (value: unknown) => JSON.stringify(value, null, 2);
    sides = [
      { value: 'local', title: '选择本地版本', content: text(compare.local), attachments: localAttachments ? '正在核验本地附件……' : '' },
      { value: 'incoming', title: '选择备份版本', content: text(compare.incoming), attachments: incomingAttachments ? 'ZIP 附件清单（冲突时引用 ID 可能重分配）：\n' + text(incomingAttachments) : '' }
    ];
    compareReady = !localAttachments;
    void localAttachments?.then(rows => {
      if (asked.key !== key) return;
      sides = sides.map(side => side.value === 'local' ? { ...side, attachments: '本地附件核验结果：\n' + text(rows) } : side);
      compareReady = true;
      show();
    });
  }

  /** 收起弹窗。cancelled 为 false 表示已经选了，不算取消。 */
  function close(cancelled = true): void {
    const { onCancel } = asked.options, unanswered = waiting;
    waiting = false;
    app.UI.hideModal('confirmModalBackdrop');
    if (cancelled && unanswered) onCancel?.();
  }
  function chooseAlternative(): void {
    if (!app.Storage.canMutate()) { close(); return; }
    const chosen = waiting ? asked.options.onAlternative : undefined;
    close(false);
    chosen?.();
  }
  function confirm(): void {
    const { options, onConfirm } = asked, { UI, Storage } = app;
    if (!waiting || !Storage.canMutate()) return;
    read();
    const refuse = (message: string, id: string) => {
      UI.showToast(message);
      find(id).focus();
    };
    const mode = find('confirmMedicationUsageMode').value;
    if (options.medicationUsageMode && !mode) { refuse('请选择用药方式', 'confirmUsageModeChoices'); return; }
    if (options.discard) {
      quantity = Number(discarding);
      if (!find('confirmDiscardQuantity').checkValidity() || !(quantity > 0)) { refuse('请填写有效的丢弃数量', 'confirmDiscardQuantity'); return; }
    }
    if (options.openDateItem && buildView().openDate!.error) { find('confirmOpenDateInput').focus(); return; }
    if (options.compare && !choice) return;
    const checked = options.toggle ? find('confirmToggle').checked : options.restoreMode ? picked('confirmRestoreMode') === 'merge' : extra;
    const eaten = !options.discard && checked && quantity > 1 ? Number(meal) : quantity;
    if (checked && options.label && quantity > 1 && (!Number.isInteger(eaten) || eaten < 1 || eaten > quantity)) {
      refuse('请填写实际补记件数，不能超过核销数量', 'confirmMealQuantity');
      return;
    }
    close(false);
    onConfirm(checked, quantity, eaten, options.openDateItem ? openDate : options.compare ? choice : options.medicationUsageMode ? mode : undefined);
  }

  const actions: ConfirmActions = {
    changed(field) {
      read();
      if (field.id === 'confirmStockQuantity' || field.id === 'confirmExtraCheckbox') meal = '';
      show();
    },
    pickDate(date) {
      read();
      openDate = app.Utils.normalizeDateStr(date);
      saidDate = openDate || saidDate;
      show();
    },
    stepDiscard(by) {
      read();
      const { min, max, step } = buildView().discard!, next = Math.round((Number(discarding) + by * Number(step)) * 100) / 100;
      discarding = String(Math.min(Number(max), Math.max(Number(min), next)));
      show();
    },
    ok: confirm,
    alternative: chooseAlternative,
    close: () => close(),
    bindSwipeClose: (sheet, onClose) => app.UI.bindSheetSwipeClose(sheet, onClose)
  };

  app.UI ??= {} as typeof app.UI;
  Object.assign(app.UI, {
    mountConfirm() {
      show();
      const element = backdrop();
      element.addEventListener('click', event => { if (event.target === element) close(); });
    },
    openConfirm: open,
    closeConfirm: () => close(),
    chooseConfirmAlternative: chooseAlternative,
    consumePendingConfirm: confirm
  } satisfies Partial<typeof app.UI>);
}

const describe = ({ CATEGORIES, Utils }: LegacyApp, item: LegacyItem) =>
  [[item.name, Utils.formatInventoryItemSpec(item)].filter(Boolean).join(' '), CATEGORIES[item.category]?.label].filter(Boolean).join(' · ');
