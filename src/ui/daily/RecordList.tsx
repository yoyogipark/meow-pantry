// 当日明细：猫爪足迹串起一天，按时间先后。

import { memo, useLayoutEffect, useRef, type MouseEvent } from 'react';
import { Markup } from '../components/Markup';
import type { Cover } from '../components/Photo';
import { UiIcon } from '../components/UiIcon';
import { cx } from '../cx';
import type { DailyActions, DailyAsk, DailyRecord } from './types';

export const RecordList = memo(function RecordList({ records, isToday, actions }: { records: (DailyRecord | DailyAsk)[] | string; isToday: boolean; actions: DailyActions }) {
  const ref = usePlacedNotes();
  return (
    <div id="dailyFeedTimeline" ref={ref}>
      {typeof records === 'string' ? records : records.length ? (
        <ul className="daily-records">{records.map(record => 'ask' in record ? <Ask key={record.key} ask={record} actions={actions} /> : <Record key={record.key} record={record} actions={actions} />)}</ul>
      ) : (
        <div className="empty-state daily-empty">
          <span>{isToday ? '今天还没有记录' : '这天没有记录'}</span>
          <button type="button" className="ios-btn-text" data-daily-add="" onClick={actions.add}>记一条</button>
        </div>
      )}
    </div>
  );
});

const Paw = () => <span className="daily-record-timeline" aria-hidden="true"><svg className="ui-icon" width="19" height="19" aria-hidden="true"><use href="#feed-paw-solid" /></svg></span>;

// 照片由 Utils.watchPhotoViews 读出来后直接换 src；换了照片就重建元素
function Thumb({ cover }: { cover: Cover }) {
  return <img className="daily-record-thumb" src={cover.src} data-photo-id={cover.photoId} data-photo-category={cover.category} alt="" loading="lazy" />;
}

function Ask({ ask, actions }: { ask: DailyAsk; actions: DailyActions }) {
  return (
    <li className="daily-record daily-record--ask" data-slot={ask.ask}>
      <Paw />
      <Thumb cover={ask.cover} />
      <div className="daily-record-copy">
        <p className="daily-card-title daily-record-name">{ask.name}</p>
        <p className="daily-support">还没选是哪一罐，没扣库存</p>
      </div>
      <button type="button" className="ios-btn ios-btn-secondary ios-btn-s" data-daily-ask={ask.ask} onClick={() => actions.plan.answer(ask.ask)}>选一罐</button>
    </li>
  );
}

/**
 * 备注跟在商品名后面，不多占一行；右边放不下时整个放到下面（daily-record--note-below）。
 * 只差一点时先把点线缩短（daily-record--note-tight）。藏着的页面量不出来，等显示出来再量。
 */
function usePlacedNotes() {
  const ref = useRef<HTMLDivElement>(null);
  function place(): void {
    for (const note of ref.current!.querySelectorAll('.daily-record-note--short')) {
      const { classList } = note.closest('.daily-record')!;
      const line = note.closest<HTMLElement>('.daily-record-title-line')!;
      classList.remove('daily-record--note-tight');
      classList.add('daily-record--note-below');
      const height = line.offsetHeight;
      classList.remove('daily-record--note-below');
      if (line.offsetHeight <= height) continue;
      classList.add('daily-record--note-tight');
      if (line.offsetHeight <= height) continue;
      classList.replace('daily-record--note-tight', 'daily-record--note-below');
    }
  }
  useLayoutEffect(place);
  useLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(place);
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  return ref;
}

function Record({ record, actions }: { record: DailyRecord; actions: DailyActions }) {
  const { type, amount, time, reminder } = record;
  // 两个位置都写好，由 usePlacedNotes 按空间选一个显示；自己换了行的只放下面
  const multiline = record.note.includes('\n');
  const name = (
    <p className="daily-card-title daily-record-name" title={record.tooltip}>
      <span>{record.name}{record.note && !multiline && <>{' '}<span className="daily-record-note daily-record-note--short">{record.note}</span></>}</span>
    </p>
  );
  return (
    <li className={cx('daily-record', type !== 'food' && 'daily-record--' + type, multiline && 'daily-record--note-below')} data-slot={record.slot}>
      <Paw />
      {record.cover ? <Thumb key={record.cover.photoId ?? record.cover.src} cover={record.cover} />
        : <span className="daily-record-thumb daily-record-thumb--nursing" aria-hidden="true"><Markup html={record.nursingIconHtml} /></span>}
      <div className="daily-record-copy">
        {/* 份量写在名字前面、靠右浮动：名字换行后能用上份量下面的空位 */}
        <div className="daily-record-title-line">
          <div className="daily-record-amount">
            <strong>
              {amount.number}{amount.unit && <span className="daily-record-unit">{amount.unit}</span>}
              {amount.converted && <span className="daily-record-conversion">{amount.converted}</span>}
            </strong>
          </div>
          {name}{type === 'medication' && record.outcome && <span className="daily-medication-outcome" role="img" aria-label={record.outcome.label}>{record.outcome.emoji}</span>}
        </div>
        <p className="daily-support daily-record-meta">
          <span className="daily-record-slot">{record.slotLabel}</span>
          {time && <>{' '}<span className="daily-record-time" title={time.title}>{time.nextDay && <><span className="daily-record-next-day">次日</span>{' '}</>}{time.label}</span></>}
          {record.brand && <span className="daily-record-brand">{' · ' + record.brand}</span>}
          {reminder && <span className="daily-record-next" data-reminder-tone={reminder.tone}>{' · 下次 ' + reminder.date + (reminder.suffix && ' · ' + reminder.suffix)}</span>}
        </p>
        {record.note && <p className="daily-record-note">{record.note}</p>}
      </div>
      <RecordMenu logId={record.logId} actions={actions} />
    </li>
  );
}

// 和库存卡片的 ⋮ 菜单同样的样式（DESIGN-SYSTEM.md §5.2）。点菜单外面收起由 app.js 处理。
function RecordMenu({ logId, actions }: { logId: string; actions: DailyActions }) {
  const choose = (event: MouseEvent, action: (logId: string) => void) => {
    const menu = event.currentTarget.closest('details')!;
    menu.open = false;
    menu.querySelector('summary')!.focus();
    action(logId);
  };
  return (
    <details className="daily-record-menu">
      <summary className="daily-record-more" aria-label="更多操作"><UiIcon name="more-vertical" size={20} /></summary>
      <div className="card-overflow-menu daily-record-menu-items">
        <button type="button" className="card-overflow-item card-overflow-item--neutral" data-edit-log={logId} onClick={event => choose(event, actions.editLog)}>
          <span className="icon-tile icon-tile--neutral" aria-hidden="true"><UiIcon name="pencil" size={20} /></span><span className="card-overflow-title">编辑</span>
        </button>
        <hr />
        <button type="button" className="card-overflow-item card-overflow-item--danger" data-del-log={logId} onClick={event => choose(event, actions.deleteLog)}>
          <span className="icon-tile icon-tile--danger" aria-hidden="true"><UiIcon name="trash-2" size={20} /></span><span className="card-overflow-title">删除</span>
        </button>
      </div>
    </details>
  );
}
