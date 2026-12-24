// 当日明细。

import { memo, useLayoutEffect, useRef, type MouseEvent } from 'react';
import { Markup } from '../components/Markup';
import type { Cover } from '../components/Photo';
import { UiIcon } from '../components/UiIcon';
import { cx } from '../cx';
import { useRemeasure, useRemeasureOnResize } from '../useRemeasure';
import { ReminderLine } from './Reminder';
import type { DailyActions, DailyAsk, DailyRecord } from './types';

export const RecordList = memo(function RecordList({ records, isToday, actions }: { records: (DailyRecord | DailyAsk)[] | string; isToday: boolean; actions: DailyActions }) {
  const timeline = useRef<HTMLDivElement>(null);
  useRemeasureOnResize(timeline);
  return (
    <div id="dailyFeedTimeline" ref={timeline}>
      {typeof records === 'string' ? records : records.length ? (
        <div className="daily-record-card">
          <ul className="daily-records">{records.map(record => 'ask' in record ? <Ask key={record.key} ask={record} actions={actions} /> : <Record key={record.key} record={record} actions={actions} />)}</ul>
        </div>
      ) : (
        <div className="empty-state daily-empty">
          <span>{isToday ? '今天还没有记录' : '这天没有记录'}</span>
          <button type="button" className="ios-btn-text" data-daily-add="" onClick={actions.add}>记一条</button>
        </div>
      )}
    </div>
  );
});

// 照片由 Utils.watchPhotoViews 读出来后直接换 src；换了照片就重建元素
function Thumb({ cover }: { cover: Cover }) {
  return <img className="daily-record-thumb" src={cover.src} data-photo-id={cover.photoId} data-photo-category={cover.category} alt="" loading="lazy" />;
}

function Ask({ ask, actions }: { ask: DailyAsk; actions: DailyActions }) {
  return (
    <li className="daily-record daily-record--ask">
      <span className="daily-record-timeline" aria-hidden="true"><svg className="ui-icon" width="16" height="16" aria-hidden="true"><use href="#feed-paw-solid" /></svg></span>
      <div className="daily-record-content">
        <Thumb cover={ask.cover} />
        <div className="daily-record-copy">
          <p className="daily-card-title daily-record-name">{ask.name}</p>
          <p className="daily-support daily-ask-note">还没选是哪一罐，没扣库存</p>
        </div>
        <button type="button" className="ios-btn ios-btn-secondary ios-btn-s" data-daily-ask={ask.ask} onClick={() => actions.plan.answer(ask.ask)}>选一罐</button>
      </div>
    </li>
  );
}

function Record({ record, actions }: { record: DailyRecord; actions: DailyActions }) {
  const row = useRef<HTMLLIElement>(null);
  // 时间放在右下角；左边文字太长会碰到它时，让时间换行。类名直接写在元素上：要先去掉才能量准。
  const placeTime = () => row.current && row.current.classList.toggle('daily-record--time-wrapped', timeOverlapsCopy(row.current));
  useLayoutEffect(() => { placeTime(); });
  useRemeasure(placeTime);

  const { type, amount, time } = record;
  const name = <p className="daily-card-title daily-record-name" title={record.tooltip}>{record.name}</p>;
  return (
    <li ref={row} className={cx('daily-record', type !== 'food' && 'daily-record--' + type)}>
      <span className="daily-record-timeline" aria-hidden="true">
        <svg className="ui-icon" width="16" height="16" aria-hidden="true"><use href="#feed-paw-solid" /></svg>
      </span>
      <div className="daily-record-content">
        {record.cover
          ? <Thumb key={record.cover.photoId ?? record.cover.src} cover={record.cover} />
          : <span className="daily-record-thumb daily-record-thumb--nursing" aria-hidden="true"><Markup html={record.nursingIconHtml} /></span>}
        <div className="daily-record-copy">
          {type === 'medication' ? (
            <div className="daily-record-title-line">
              {name}{record.outcome && <span className="daily-medication-outcome" role="img" aria-label={record.outcome.label}>{record.outcome.emoji}</span>}
            </div>
          ) : name}
          {type !== 'nursing' && (
            <p className="daily-support daily-record-meta">
              <UiIcon name={record.metaIcon} />
              {record.meta && <span className="daily-record-meta-text">{record.meta}</span>}
              {type === 'medication' && <span className="daily-record-tag pill pill--m">用药</span>}
            </p>
          )}
          {record.reminder && <ReminderLine reminder={record.reminder} as="p" />}
          {record.note && <p className="note-view"><UiIcon name="message-circle" /><span>{record.note}</span></p>}
        </div>
        <div className={cx('daily-record-amount', time && 'has-record-time')}>
          <strong>
            {amount.number}{amount.unit && <span className="daily-record-unit">{amount.unit}</span>}
            {amount.converted && <span className="daily-record-conversion">{amount.converted}</span>}
          </strong>
          {time && <span className="daily-record-time" title={time.title}>{time.nextDay && <><span className="daily-record-next-day">次日</span>{' '}</>}{time.label}</span>}
        </div>
        <RecordMenu logId={record.logId} actions={actions} />
      </div>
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

function timeOverlapsCopy(record: HTMLElement): boolean {
  const time = record.querySelector('.daily-record-time');
  const copy = record.querySelector('.daily-record-copy')!;
  if (!time || !copy.getBoundingClientRect().width) return record.classList.contains('daily-record--time-wrapped');
  record.classList.remove('daily-record--time-wrapped');
  const timeBox = time.getBoundingClientRect();
  const copyBox = copy.getBoundingClientRect();
  const overlaps = (box: DOMRect) => box.width > 0 && box.height > 0 &&
    Math.max(box.left, copyBox.left) < timeBox.right && Math.min(box.right, copyBox.right) > timeBox.left &&
    box.top < timeBox.bottom && box.bottom > timeBox.top;
  const texts = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  while (texts.nextNode()) {
    if (!texts.currentNode.textContent!.trim()) continue;
    range.selectNodeContents(texts.currentNode);
    if (typeof range.getClientRects === 'function' && Array.from(range.getClientRects()).some(overlaps)) return true;
  }
  return Array.from(copy.querySelectorAll('svg, img')).some(element => overlaps(element.getBoundingClientRect()));
}
