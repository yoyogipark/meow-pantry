// 记录下面的「下次 12月10日 · 还有 8 天」。历史页的卡片整张是按钮，里面不能放 <p>，所以用 <span>。

import type { RecordReminder } from './types';

export function BellIcon() {
  return (
    <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 8-3 8h18s-3-1-3-8m-8 12a2 2 0 0 0 4 0" />
    </svg>
  );
}

export function ReminderLine({ reminder, as: Tag }: { reminder: RecordReminder; as: 'p' | 'span' }) {
  return (
    <Tag className="daily-support daily-reminder" data-reminder-tone={reminder.tone}>
      <BellIcon />
      <span className="daily-reminder-date">{'下次 ' + reminder.date}</span>
      {reminder.suffix && <span className="daily-reminder-suffix">{' · ' + reminder.suffix}</span>}
    </Tag>
  );
}
