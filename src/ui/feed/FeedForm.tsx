// 记录喂食、用药、营养品、护理的底部弹窗（docs/design/daily.md）。
// 输入框和下拉框不写 onChange：表单统一监听浏览器自己的 input / change 事件，读出所有内容后立即重画。
// 勾选框例外，React 在点击时就要知道新的状态。

import { useLayoutEffect, useRef, type MouseEvent } from 'react';
import { UiIcon } from '../components/UiIcon';
import { cx } from '../cx';
import { Amount } from './Amount';
import { NursingProjects, Outcome, Reminder } from './Care';
import { FixedProduct, ManualProduct, StockArea } from './Stock';
import { When } from './When';
import { CalendarIcon, RatingChips, Select, Stroke } from './parts';
import type { FeedActions, FeedMode, FeedShell, FeedView } from './types';

const kinds: { id: FeedMode; label: string; icon: string }[] = [
  { id: 'food', label: '喂食', icon: 'feed-paw' }, { id: 'medication', label: '用药', icon: 'ui-pill' },
  { id: 'supplement', label: '营养品', icon: 'ui-bottle' }, { id: 'nursing', label: '护理', icon: 'ui-scissors' }
];
const KindIcon = ({ mode, size }: { mode: FeedMode; size: number }) => (
  <svg className="ui-icon" width={size} height={size} aria-hidden="true"><use href={'#' + kinds.find(kind => kind.id === mode)!.icon} /></svg>
);

/** 标题；点开可以换成别的记录类型。 */
function Header({ view, actions }: { view: FeedView; actions: FeedActions }) {
  const { mode, typeMenu } = view;
  const trigger = useRef<HTMLButtonElement>(null), box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!typeMenu) return;
    const close = (event: Event) => { if (!box.current!.contains(event.target as Node)) actions.toggleTypeMenu(false); };
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [typeMenu]);
  return (
    <>
      <span id="feedModalIcon" className="feed-title-icon" aria-hidden="true"><KindIcon mode={mode} size={22} /></span>
      <div className="feed-type-switch" ref={box}>
        <h3 id="feedModalTitle">
          <button id="feedTypeTrigger" type="button" className="feed-type-trigger" aria-haspopup="menu" aria-expanded={typeMenu} aria-controls="feedTypeMenu" ref={trigger}
            onClick={() => actions.toggleTypeMenu(!typeMenu)}>
            <span id="feedModalTitleText">{view.title}</span><Stroke size={18} width={2.4} className="feed-type-caret"><path d="m6 9 6 6 6-6" /></Stroke>
          </button>
        </h3>
        <div id="feedTypeMenu" className={cx('feed-type-menu', !typeMenu && 'hidden-view')} role="menu" aria-label="切换记录类型" onKeyDown={event => {
          if (event.key !== 'Escape') return;
          event.stopPropagation();
          actions.toggleTypeMenu(false);
          trigger.current!.focus();
        }}>
          {kinds.map(({ id, label }) => (
            <button key={id} type="button" role="menuitemradio" data-feed-kind={id} aria-checked={id === mode} onClick={() => actions.selectKind(id)}>
              <span className="feed-menu-icon"><KindIcon mode={id} size={18} /></span><span>{label}</span><Stroke width={2.6} className="feed-menu-check"><path d="m5 12 5 5 9-10" /></Stroke>
            </button>
          ))}
        </div>
      </div>
      <button id="closeFeedModalBtn" type="button" aria-label="关闭记录弹窗" className="feed-modal-close" onClick={actions.close}><Stroke size={18}><path d="m6 6 12 12M18 6 6 18" /></Stroke></button>
    </>
  );
}

function Notes({ value, placeholder }: { value: string; placeholder: string }) {
  return (
    <div id="feedNoteField" className="note-field is-empty" data-note-field="">
      <button id="feedAddNursingNote" type="button" className="note-field-add" data-note-add=""><span aria-hidden="true">+</span>添加备注</button>
      <div className="note-field-head"><span id="feedNoteLabel">备注</span><button type="button" className="note-field-done" data-note-done="">完成</button></div>
      <div className="note-field-box">
        <textarea id="feedNoteInput" rows={1} aria-labelledby="feedNoteLabel" className="note-field-input" placeholder={placeholder} value={value} />
        <span className="note-field-count" data-note-count="" />
        <button type="button" className="note-field-edit" data-note-edit="" aria-label="编辑备注"><UiIcon name="pencil" size={15} /></button>
      </div>
    </div>
  );
}

const careTypes = [['medication', '用药'], ['supplement', '营养品'], ['nursing', '护理']] as const;

export function FeedForm({ view, actions, shell }: { view: FeedView; actions: FeedActions; shell: FeedShell }) {
  const { mode, care, values, expired } = view, nursing = mode === 'nursing';
  const sheet = useRef<HTMLDivElement>(null), header = useRef<HTMLDivElement>(null), form = useRef<HTMLFormElement>(null), fields = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = form.current!;
    const listen = (type: 'input' | 'change') => element.addEventListener(type, event => {
      const field = event.target as HTMLInputElement;
      if (event.isTrusted) actions.pressed();
      // 下拉框接着会发 change；护理项目由自己的 onChange 处理
      if (type === 'input' ? !field.matches('select, [type=checkbox]') : !field.matches('[data-nursing-project]')) actions[type](field.id);
    });
    listen('input');
    listen('change');
    shell.bindScrollDivider(fields.current!, header.current!);
    shell.bindSwipeClose(sheet.current!, actions.close);
  }, []);

  /** 点别处时收起选择框；「换一袋」不算改动。 */
  const onClick = (event: MouseEvent) => {
    const target = event.target as Element;
    if (event.nativeEvent.isTrusted && target.closest('button:not(#feedExpiredSwap)')) actions.pressed();
    form.current!.querySelectorAll<HTMLDetailsElement>('.feed-meal-picker[open]').forEach(picker => { if (!picker.contains(target)) picker.open = false; });
  };
  const swap = () => {
    const picker = form.current!.querySelector<HTMLDetailsElement>('#feedStockPicker')!;
    picker.open = true;
    picker.scrollIntoView({ block: 'center' });
  };

  return (
    <div className="modal-sheet feed-form-sheet" ref={sheet}>
      <span className="feed-sheet-grip sheet-swipe-zone" aria-hidden="true" />
      <div className="feed-form-header sheet-swipe-zone" ref={header}><Header view={view} actions={actions} /></div>
      <div id="feedBackfillBar" className={cx('feed-backfill-bar', !view.backfill && 'hidden-view')} role="status">
        <Stroke className="feed-backfill-icon"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /><path d="M12 7v5l3 2" /></Stroke>
        <span id="feedBackfillText" className="feed-backfill-text">{view.backfill}</span>
        <button id="feedBackfillToday" type="button" className="feed-backfill-today" onClick={actions.backToToday}>回到今天 ›</button>
      </div>

      <form id="feedForm" className={cx('form-stack', care && 'feed-care-mode', nursing && 'feed-nursing-mode')} data-feed-kind={mode} data-care-type={view.careType} ref={form} onClickCapture={onClick}
        onSubmit={event => {
          event.preventDefault();
          actions.save();
        }}>
        <input type="hidden" id="feedLogEditId" value={view.editId} /><input type="hidden" id="feedItemId" value={view.itemId} />
        <div className="feed-form-fields" ref={fields}>
          <When view={view} actions={actions} />
          <div id="feedCareTypeGroup" className={cx('feed-care-segments seg', !care && 'hidden-view')} role="group" aria-label="用药、营养品或护理">
            {careTypes.map(([type, label]) => (
              <button key={type} type="button" data-feed-care-type={type} aria-pressed={type === (care ? mode : 'medication')} onClick={() => actions.selectCareType(type)}>{label}</button>
            ))}
          </div>
          <section className="feed-card feed-card--product">
            <div className="feed-card-head">
              <span id="feedCardTitle" className="feed-card-title">{nursing ? '护理项目 可多选' : '商品批次'}</span>
              <div id="feedCareDateField" className={cx('feed-card-date', !care && 'hidden-view')}>
                <label id="feedDateLabel" htmlFor="feedDateInput">{view.time.dateLabel}</label>
                <div className="ios-date-wrap">
                  <span id="feedDateInputText" className={cx('ios-date-display', !values.date && 'is-placeholder')}>{view.time.date}</span><CalendarIcon />
                  <input id="feedDateInput" type="date" required value={values.date} />
                </div>
              </div>
            </div>
            <NursingProjects view={view} actions={actions} />
            <FixedProduct view={view.stock.fixed} care={care} />
            <StockArea view={view} actions={actions} />
            <div id="feedExpiredBar" className={cx('feed-expired-bar', !expired.shown && 'hidden-view')} role="alert">
              <span id="feedExpiredText">{expired.text}</span>
              <button id="feedExpiredSwap" type="button" className={cx('ios-btn-text', !expired.canSwap && 'hidden-view')} onClick={swap}>换一袋 ›</button>
            </div>
            <ManualProduct view={view} actions={actions} />
            <Amount view={view} actions={actions} openIcon={shell.openIcon} />
          </section>
          <section className="feed-card feed-card--extra">
            <div id="feedPalatabilityField" className={cx(care && 'hidden-view')}>
              <span id="feedPalatabilityLabel" className="feed-meal-label">适口性</span>
              <Select id="feedFlavorPal" hidden value={values.rating} options={view.ratings.options} />
              <RatingChips id="feedPalatabilityChoices" labelledBy="feedPalatabilityLabel" attribute="data-feed-palatability" chips={view.ratings.chips} onSelect={actions.rate} />
            </div>
            <Outcome view={view} actions={actions} />
            <Reminder view={view} actions={actions} />
            <Notes value={values.note} placeholder={view.notePlaceholder} />
          </section>
        </div>
        <div className="feed-form-footer"><button id="saveFeedBtn" type="submit" className="ios-btn ios-btn-primary btn-grow" disabled={view.saving}>{view.saveLabel}</button></div>
      </form>
    </div>
  );
}
