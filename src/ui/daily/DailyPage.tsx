// 每日记录页：首页和历史记录两个视图。数据由 src/legacy/daily-*.ts 整理，样式沿用 css/ 里的类名和 ID（docs/design/daily.md）。

import { memo, useLayoutEffect, useRef } from 'react';
import { UiIcon } from '../components/UiIcon';
import { cx } from '../cx';
import { TodayPlanCard } from '../meal/TodayPlan';
import { useRemeasure } from '../useRemeasure';
import { History } from './History';
import { RecordList } from './RecordList';
import { Reminders } from './Reminders';
import { Restock } from './Restock';
import { TitleIcon } from './TitleIcon';
import { Totals } from './Totals';
import type { DailyActions, DailyHomeView, HistoryView, RemindersView, WeekView } from './types';

export function DailyPage({ home, reminders, history, showingHistory, actions }: {
  home: DailyHomeView; reminders: RemindersView | null; history: HistoryView; showingHistory: boolean; actions: DailyActions;
}) {
  return (
    <>
      <div id="dailyHome" className={cx(showingHistory && 'hidden-view')}>
        <div className="daily-stack">
          <header className="daily-calendar-header page-hero-header page-hero-header--action hang-tag">
            <div className="daily-calendar-copy page-hero-copy">
              <h2 className="page-title">每日记录</h2>
              <p id="dailyDateLabel" className="daily-support">{home.dateLabel}</p>
            </div>
            <span className="page-hero-cat" aria-hidden="true">
              <svg viewBox="0 0 100 70" xmlns="http://www.w3.org/2000/svg"><use href="#header-cat-face" /><use href="#header-cat-paws" /></svg>
            </span>
            <button id="openQuickFeedBtn" type="button" className="btn-feed page-hero-action" aria-label="记录" onClick={actions.add}>
              <svg className="btn-feed__icon" width="14" height="14" aria-hidden="true" viewBox="0 0 24 24">
                <path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
              </svg>
              <span>记录</span>
            </button>
          </header>
          <Week week={home.week} actions={actions} />
          {/* 提醒说的是现在，点「记录」也记到今天，所以看以前的日子时不放 */}
          <Reminders view={home.isToday ? reminders : null} onRecord={actions.recordReminder} />
          <Restock view={home.restock} onOpen={actions.openRestock} onHide={actions.hideRestock} />
          {home.beforeDawn && (
            <section id="dailyBeforeDawn" className="meal-today" aria-labelledby="dailyBeforeDawnTitle">
              <div className={cx('meal-pad', !home.beforeDawn.shop && 'meal-pad--bare')}>
                {home.beforeDawn.shop && <i className="meal-awning" aria-hidden="true" />}
                <div className="meal-today-head">
                  <TitleIcon tone="night"><UiIcon name="moon" size={18} /></TitleIcon>
                  <div className="daily-dawn-copy"><h3 id="dailyBeforeDawnTitle" className="meal-title">{home.beforeDawn.title}</h3><p className="meal-sub">{home.beforeDawn.text}</p></div>
                  <button id="seeFeedingDayBtn" type="button" className="ios-btn-text" onClick={() => actions.selectDay(home.beforeDawn!.date)}>去看 ›</button>
                </div>
              </div>
            </section>
          )}
          <TodayPlanCard view={home.mealPlan} actions={actions.plan} />
          <QuickFeed title={home.quickFeedTitle} items={home.quickFeed} onFeed={actions.feed} />
          <Totals totals={home.totals} />
          <section className="daily-detail-card" aria-labelledby="dailyDetailTitle">
            <div className="daily-heading daily-detail-heading">
              <TitleIcon tone="records"><UiIcon name="clipboard-copy" /></TitleIcon>
              <h3 id="dailyDetailTitle" className="daily-section-title">当日明细</h3>
              <span id="dailyTotalCountBadge" className="daily-detail-count">{home.counts}</span>
            </div>
            <RecordList records={home.records} isToday={home.isToday} actions={actions} />
            <div className="daily-heading daily-detail-footer">
              <span className="daily-support">更早的记录</span>
              <button id="jumpToAllDatesBtn" type="button" className="ios-btn-text" onClick={actions.openHistory}>查看全部历史 ›</button>
            </div>
          </section>
        </div>
      </div>
      <History view={history} hidden={!showingHistory} actions={actions} />
    </>
  );
}

function Chevron({ direction }: { direction: 'left' | 'right' }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={direction === 'left' ? 'm15 18-6-6 6-6' : 'm9 18 6-6-6-6'} />
    </svg>
  );
}

const Week = memo(function Week({ week, actions }: { week: WeekView; actions: DailyActions }) {
  return (
    <section className="daily-week daily-calendar-card page-hero-card calendar-tray" aria-label="选择记录日期">
      <div className="daily-week-heading">
        <button id="dailyPrevWeek" type="button" className="daily-icon-btn" aria-label="上一周" onClick={() => actions.shiftWeek(-7)}><Chevron direction="left" /></button>
        <button id="dailyWeekTitle" type="button" className="daily-week-title" aria-label="查看全部历史记录" onClick={actions.openHistory}>
          <span id="dailyWeekTitleText">{week.title}</span>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4m10-4v4M3 10h18" />
          </svg>
        </button>
        <button id="dailyNextWeek" type="button" className="daily-icon-btn" aria-label="下一周" disabled={week.isLatest} onClick={() => actions.shiftWeek(7)}><Chevron direction="right" /></button>
        <div id="dailyPastWeek" className={cx(week.includesToday && 'hidden-view')}>
          <button id="goTodayBtn" type="button" className="ios-btn-text" aria-label="回到今天" onClick={actions.goToday}>今天</button>
        </div>
      </div>
      <div id="dailyWeekDays" className={cx('daily-week-days', week.hidden && 'hidden-view')}>
        {week.days.map(day => (
          <button key={day.date} type="button" data-daily-date={day.date} aria-label={day.label} aria-current={day.selected ? 'date' : undefined}
            onClick={() => actions.selectDay(day.date)}>
            <svg className="daily-date-background" aria-hidden="true" viewBox="0 0 48 88" preserveAspectRatio="xMinYMid meet" xmlns="http://www.w3.org/2000/svg">
              {day.selected ? <>
                <path d="M32 77C46 83 48 65 43 55" fill="none" stroke="currentColor" strokeWidth="3.8" strokeLinecap="round" />
                <path d="M7 25L6 7Q6 3 10 6L18 15Q22 13 26 15L34 6Q38 3 38 8L37 25Q43 35 35 44Q43 57 43 68Q44 82 30 82H14Q0 82 1 68Q1 57 9 44Q1 35 7 25Z" fill="currentColor" />
                <path d="M9 10L10 20L15 16ZM35 10L34 20L29 16Z" fill="#E9BBA5" />
              </> : <rect className="daily-date-unselected" x="-3.85" y="17" width="51.7" height="67" rx="25.9" />}
            </svg>
            <span>{day.weekday}</span><strong>{day.day}</strong><i className={cx(day.hasRecord && 'has-record')} aria-hidden="true" />
          </button>
        ))}
      </div>
    </section>
  );
});

const QuickFeed = memo(function QuickFeed({ title, items, onFeed }: { title: string; items: DailyHomeView['quickFeed']; onFeed(itemId: string): void }) {
  const track = useRef<HTMLDivElement>(null);
  // 右边还有内容时加渐隐。类名直接写在元素上，滚动时不用重新渲染。
  const syncFade = () => {
    const element = track.current;
    if (!element?.clientWidth) return;
    element.parentElement!.classList.toggle('has-more', element.scrollWidth - element.clientWidth - element.scrollLeft > 1);
  };
  useLayoutEffect(syncFade);
  useRemeasure(syncFade);
  return (
    <div id="dailyQuickFeedBox" className={cx(!items.length && 'hidden-view')}>
      {items.length > 0 && <>
        <p className="daily-support">{title}</p>
        <div className="daily-quick-feed-strip">
          <div id="dailyQuickFeedTrack" className="filter-chips no-scrollbar" ref={track} onScroll={syncFade}>
            {items.map(item => (
              <button key={item.itemId} type="button" className="choice-chip" data-quick-feed-item={item.itemId} onClick={() => onFeed(item.itemId)}>{item.label}</button>
            ))}
          </div>
        </div>
      </>}
    </div>
  );
});
