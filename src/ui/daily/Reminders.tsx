// 护理与用药提醒：收起时一行摘要，展开后每项可以直接「记录」。

import { memo } from 'react';
import { Markup } from '../components/Markup';
import { cx } from '../cx';
import { BellIcon } from './Reminder';
import type { Reminder, RemindersView } from './types';

const preview = 3;

export const Reminders = memo(function Reminders({ view, onRecord }: { view: RemindersView | null; onRecord(logId: string): void }) {
  const cards = (entries: Reminder[]) => entries.map(entry => <ReminderCard key={entry.logId} entry={entry} onRecord={onRecord} />);
  return (
    <section id="dailyMedReminders" className={cx(!view && 'hidden-view')} aria-label="护理与用药提醒">
      {view && (
        <details className="med-reminder-group" data-reminder-tone={view.tone}>
          <summary className="daily-care-reminder-summary">
            <span className="med-reminder-icon"><BellIcon /></span>
            <div className="med-reminder-copy">
              <div className="daily-care-reminder-heading"><strong>{view.title}</strong>{view.overdue && <span className="daily-care-overdue pill pill--m">{view.overdue}</span>}</div>
              <p title={view.summary}>{view.summary}</p>
            </div>
            <span className="daily-care-reminder-arrow" aria-hidden="true"><span /></span>
          </summary>
          <div className="med-reminder-list">
            {cards(view.entries.slice(0, preview))}
            {view.entries.length > preview && (
              <details className="med-reminder-more"><summary>{`查看全部 ${view.entries.length} 项 ›`}</summary>{cards(view.entries.slice(preview))}</details>
            )}
          </div>
        </details>
      )}
    </section>
  );
});

function ReminderCard({ entry, onRecord }: { entry: Reminder; onRecord(logId: string): void }) {
  return (
    <div className="med-reminder-card" data-reminder-tone={entry.tone} data-reminder-state={entry.state}>
      <span className="med-reminder-icon">
        {entry.nursingIconHtml !== null ? <Markup html={entry.nursingIconHtml} /> : (
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M5 3v1m6-1v1M4 4H3v5a5 5 0 0 0 10 0V4h-1M8 14v2a5 5 0 0 0 10 0v-2" /><circle cx="18" cy="11" r="3" />
          </svg>
        )}
      </span>
      <div className="med-reminder-copy">
        <div className="med-reminder-title">
          <span className="med-reminder-name">
            <span>{entry.brand}</span>{' '}
            <strong>
              {entry.projects.length ? entry.projects.map((project, index) => [
                <Markup key={project.name} html={project.iconHtml} />, project.name + (index < entry.projects.length - 1 ? ' · ' : '')
              ]) : entry.name}
            </strong>
          </span>
          <span className="med-reminder-status pill pill--m">{entry.status}</span>
        </div>
        <p>{entry.dates}</p>
      </div>
      <button className="med-reminder-action" type="button" data-record-reminder={entry.logId} onClick={() => onRecord(entry.logId)}>
        <span>
          <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 4 4 10-10" /></svg>
          记录
        </span>
      </button>
    </div>
  );
}
