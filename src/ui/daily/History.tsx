// 历史记录：一个月一张卡片，每天一行，点了回到那一天。护理一天没几个字，排成月历。

import { memo, useLayoutEffect, useRef, useState } from 'react';
import { cx } from '../cx';
import { useRemeasure } from '../useRemeasure';
import { CalendarCat } from './CalendarCat';
import { CareCalendar } from './CareCalendar';
import { NextDue } from './Reminder';
import type { DailyActions, HistoryBlock, HistoryDay, HistoryFilter, HistoryView, RecordType } from './types';

const filters: { key: HistoryFilter; label: string }[] = [
  { key: 'all', label: '全部' }, { key: 'food', label: '喂食' }, { key: 'medication', label: '用药' }, { key: 'nursing', label: '护理' }
];

export const History = memo(function History({ view, hidden, actions }: { view: HistoryView; hidden: boolean; actions: DailyActions }) {
  const { months, filter } = view;
  const unavailable = typeof months === 'string';
  return (
    <div id="dailyHistory" className={cx('daily-stack', hidden && 'hidden-view')}>
      <div className="subpage-header">
        <div className="form-page-bar">
          <button id="dailyHistoryBack" type="button" className="back-pill subpage-back" aria-label="返回每日记录" onClick={actions.closeHistory}>
            <svg className="ui-icon" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="m15 5-7 7 7 7" /></svg>
            <span>返回每日记录</span>
          </button>
        </div>
        <header className="page-header page-hero-card page-hero-header hang-tag subpage-tag">
          <div className="page-header__copy page-hero-copy"><h2 className="page-title">历史记录</h2><p id="dailyHistoryCount" className="daily-support">{view.count}</p></div>
          <CalendarCat />
        </header>
      </div>
      {/* 两端的渐隐由 UI.bindScrollFade 直接加在这个元素上 */}
      <div id="dailyHistoryFilters" className="filter-chips no-scrollbar" role="group" aria-label="历史记录筛选">
        {filters.map(({ key, label }) => (
          <button key={key} type="button" data-daily-history-filter={key} aria-pressed={key === filter} onClick={() => actions.filterHistory(key)}
            className={cx('filter-chip', view.emptyTypes.includes(key as RecordType) && 'is-empty')}>{label}</button>
        ))}
      </div>
      <div id="dailyHistoryList" className="daily-stack">
        {unavailable ? months : months.length ? months.map(month => (
          <section key={month.key}>
            <div className="daily-heading daily-detail-heading"><h3 className="daily-card-title">{month.title}</h3><span className="daily-support">{month.count}</span></div>
            <div className="daily-history-card">
              {month.care ? <CareCalendar month={month.care} onOpen={actions.openHistoryDay} />
                : month.days.map(day => <DayRow key={day.date} day={day} filter={filter} onOpen={actions.openHistoryDay} />)}
            </div>
          </section>
        )) : <p className="empty-state">{view.emptyText}</p>}
      </div>
      <button id="dailyHistoryMore" type="button" className={cx('ios-btn ios-btn-secondary', !view.hasMore && 'hidden-view')} onClick={actions.loadMore}>加载更多</button>
      <p id="dailyHistoryEnd" className={cx('daily-support daily-history-end', !unavailable && (view.hasMore || !months.length) && 'hidden-view')}>{unavailable ? months : '已显示全部'}</p>
    </div>
  );
});

function DayRow({ day, filter, onOpen }: { day: HistoryDay; filter: HistoryFilter; onOpen(date: string): void }) {
  const { foods } = day;
  return (
    <button type="button" className={cx('daily-history-day daily-history-day--' + filter, day.isToday && 'is-today')} data-daily-history-date={day.date}
      onClick={() => onOpen(day.date)}>
      <span className="daily-history-date"><strong>{day.day}</strong><span>{day.weekday}</span></span>
      <span className="daily-history-copy">
        {filter === 'medication' ? day.blocks.map((block, index) => <Block key={index} block={block} />) : <>
          {(foods || day.isToday) && (
            <span className="daily-history-line">
              {foods && <span className="daily-history-totals">{foods.totals}</span>}
              {foods?.status && <span className="daily-history-status" data-status={foods.status.key}>{foods.status.label}</span>}
              {day.isToday && <span className="daily-history-today">今天</span>}
            </span>
          )}
          {foods && <FoodNames key={foods.names.join('\n')} foods={foods} />}
          {day.clock.length > 0 && (
            <span className="daily-history-sub daily-history-times"><span>{day.clock.map((time, index) => <span key={index}>{time}</span>)}</span></span>
          )}
          <Care type="medication" names={day.medication} />
          <Care type="nursing" names={day.nursing} />
        </>}
      </span>
    </button>
  );
}

/** 一行放得下就把吃的都写出来，放不下时能写几个写几个，后面写「等3种」。 */
function FoodNames({ foods: { times, names, kinds } }: { foods: NonNullable<HistoryDay['foods']> }) {
  const line = useRef<HTMLSpanElement>(null);
  const [{ shown }, retry] = useState({ shown: names.length });
  // 每次少写一个，直到放得下；只剩一个还放不下就换行写全
  useLayoutEffect(() => {
    if (shown > 1 && line.current!.scrollWidth > line.current!.clientWidth) retry({ shown: shown - 1 });
  });
  useRemeasure(() => retry({ shown: names.length }));
  return (
    <span ref={line} className={cx('daily-history-sub daily-history-foods', shown > 1 && 'is-one-line')}>
      {times + ' · ' + names.slice(0, shown).join('、')}{shown < kinds && kinds > 1 && <>{' '}<span className="daily-history-more">{`等${kinds}种`}</span></>}
    </span>
  );
}

function Care({ type, names }: { type: 'medication' | 'nursing'; names: string }) {
  return names ? (
    <span className="daily-history-sub daily-history-cat" data-record-type={type}>
      <svg width="13" height="13" role="img" aria-label={type === 'nursing' ? '护理' : '用药'}><use href="#feed-paw-solid" /></svg><span>{names}</span>
    </span>
  ) : null;
}

function Block({ block: { name, outcome, amount, detail, reminder } }: { block: HistoryBlock }) {
  return (
    <span className="daily-history-block">
      <span className="daily-history-line">
        <span className="daily-history-med-name">{name}</span>
        {outcome && <span className="daily-medication-outcome" role="img" aria-label={outcome.label}>{outcome.emoji}</span>}
        {amount && <strong className="daily-history-amount">{amount}</strong>}
      </span>
      {(detail || reminder) && <span className="daily-history-sub">{detail}{detail && reminder && ' · '}{reminder && <NextDue reminder={reminder} />}</span>}
    </span>
  );
}
