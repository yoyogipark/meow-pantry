// 提醒的铃铛和「下次」日期。

import type { RecordReminder } from './types';

export function BellIcon() {
  return (
    <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 8-3 8h18s-3-1-3-8m-8 12a2 2 0 0 0 4 0" />
    </svg>
  );
}

/** 历史记录里的「下次 12月30日」。 */
export const NextDue = ({ reminder }: { reminder: RecordReminder }) =>
  <span className="daily-history-next" data-reminder-tone={reminder.tone}>{'下次 ' + reminder.date + (reminder.suffix && ' · ' + reminder.suffix)}</span>;
