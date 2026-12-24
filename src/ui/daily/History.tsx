// 历史记录：按月分组，每天一张卡片，点开回到那一天。

import { memo } from 'react';
import { cx } from '../cx';
import { ReminderLine } from './Reminder';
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
          <span className="page-hero-cat" aria-hidden="true">
            <svg viewBox="0 0 100 70" xmlns="http://www.w3.org/2000/svg"><use href="#header-cat-face" /><use href="#header-cat-paws" /></svg>
          </span>
        </header>
      </div>
      {/* 两端的渐隐由 UI.bindScrollFade 直接加在这个元素上 */}
      <div id="dailyHistoryFilters" className="filter-chips no-scrollbar" role="group" aria-label="历史记录筛选">
        {filters.map(({ key, label }) => (
          <button key={key} type="button" data-daily-history-filter={key} aria-pressed={key === filter} onClick={() => actions.filterHistory(key)}
            className={cx('pill-chip', key === filter && 'active', view.emptyTypes.includes(key as RecordType) && 'is-empty')}>{label}</button>
        ))}
      </div>
      <div id="dailyHistoryList" className="daily-stack">
        {unavailable ? months : months.length ? months.map(month => (
          <section key={month.key}>
            <div className="daily-heading daily-detail-heading"><h3 className="daily-card-title">{month.title}</h3><span className="daily-support">{month.count}</span></div>
            <div className="daily-history-days">
              {month.days.map(day => <DayCard key={day.date} day={day} filter={filter} onOpen={actions.openHistoryDay} />)}
            </div>
          </section>
        )) : <p className="empty-state">{view.emptyText}</p>}
      </div>
      <button id="dailyHistoryMore" type="button" className={cx('ios-btn ios-btn-secondary', !view.hasMore && 'hidden-view')} onClick={actions.loadMore}>加载更多</button>
      <p id="dailyHistoryEnd" className={cx('daily-support daily-history-end', !unavailable && (view.hasMore || !months.length) && 'hidden-view')}>{unavailable ? months : '已显示全部'}</p>
    </div>
  );
});

function DayCard({ day, filter, onOpen }: { day: HistoryDay; filter: HistoryFilter; onOpen(date: string): void }) {
  return (
    <button type="button" className={cx('daily-history-day daily-history-day--' + filter, day.isToday && 'is-today')} data-daily-history-date={day.date}
      onClick={() => onOpen(day.date)}>
      <span className="daily-history-date"><strong>{day.day}</strong><span>{day.weekday}</span></span>
      <span className="daily-history-copy">
        {filter === 'all' ? <AllCopy day={day} /> : filter === 'food' ? <FoodCopy day={day} />
          : day.blocks.map((block, index) => <Block key={index} block={block} nursing={filter === 'nursing'} />)}
      </span>
      <span className="daily-history-chevron" aria-hidden="true">›</span>
    </button>
  );
}

const TodayPill = () => <span className="daily-history-today pill pill--m">今天</span>;

function FoodLine({ day }: { day: HistoryDay }) {
  const foods = day.foods!;
  return (
    <span className="daily-history-line">
      <span className="daily-history-totals">{foods.totals}</span>
      {foods.status && <span className="daily-history-status pill pill--m" data-status={foods.status.key}>{foods.status.label}</span>}
      {day.isToday && <TodayPill />}
    </span>
  );
}

function FoodNames({ foods }: { foods: NonNullable<HistoryDay['foods']> }) {
  return (
    <span className="daily-history-text daily-history-foods">
      <span className="daily-history-food-times">{foods.times + ' · '}</span>
      <span className="daily-history-food-name" title={foods.firstName}>{foods.firstName}</span>
      {foods.more && <span className="daily-history-food-count">{foods.more}</span>}
    </span>
  );
}

function AllCopy({ day }: { day: HistoryDay }) {
  const category = (label: string) => <span className="daily-history-cat-label"><i className="daily-history-dot" aria-hidden="true" />{label}</span>;
  return <>
    {day.foods ? <FoodLine day={day} /> : day.isToday && <span className="daily-history-line"><TodayPill /></span>}
    <span className="daily-history-cats">
      {day.foods && <span className="daily-history-cat" data-record-type="food">{category('喂食')}<FoodNames foods={day.foods} /></span>}
      {day.medication && (
        <span className="daily-history-cat" data-record-type="medication">{category('用药')}<span className="daily-history-text daily-history-projects">{day.medication}</span></span>
      )}
      {day.nursing && (
        <span className="daily-history-cat" data-record-type="nursing">{category('护理')}<span className="daily-history-text daily-history-projects">{day.nursing}</span></span>
      )}
    </span>
  </>;
}

function FoodCopy({ day }: { day: HistoryDay }) {
  const foods = day.foods!;
  return <>
    <FoodLine day={day} /><FoodNames foods={foods} />
    {foods.clock && <span className="daily-history-times"><i className="daily-history-dot" aria-hidden="true" /><span>{foods.clock}</span></span>}
  </>;
}

function Block({ block, nursing }: { block: HistoryBlock; nursing: boolean }) {
  return (
    <span className="daily-history-block">
      <span className="daily-history-block-row">
        <span className="daily-history-med-title">
          {nursing && <i className="daily-history-dot" aria-hidden="true" />}
          <span className="daily-history-med-name">{block.name}</span>
          {block.outcome && <span className="daily-medication-outcome" role="img" aria-label={block.outcome.label}>{block.outcome.emoji}</span>}
        </span>
        {block.amount && <strong className="daily-history-amount">{block.amount}</strong>}
        {block.time && <span className="daily-history-time">{block.time}</span>}
      </span>
      {block.detail && <span className="daily-history-block-sub">{block.detail}</span>}
      {block.reminder && <ReminderLine reminder={block.reminder} as="span" />}
    </span>
  );
}
