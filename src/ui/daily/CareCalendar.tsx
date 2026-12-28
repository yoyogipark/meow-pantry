// 只看护理时的月历：哪天做了什么就盖上小图标，点那一天，下面换成那天的几项。

import { useState } from 'react';
import { Markup } from '../components/Markup';
import { cx } from '../cx';
import { NextDue } from './Reminder';
import type { CareDay, CareMonth } from './types';

const Icon = ({ html }: { html: string }) => <span className="care-icon" aria-hidden="true"><Markup html={html} /></span>;

export function CareCalendar({ month, onOpen }: { month: CareMonth; onOpen(date: string): void }) {
  const [selected, select] = useState('');
  const open = month.weeks.flat().find(day => day?.date === selected && day.items.length);
  return <>
    <div className="care-calendar">
      <div className="care-week care-week--names" aria-hidden="true">{Array.from('一二三四五六日', name => <span key={name}>{name}</span>)}</div>
      {month.weeks.map((week, index) => (
        <div key={index} className="care-week">
          {week.map((day, column) => day ? <Day key={column} day={day} open={day === open} onToggle={() => select(day === open ? '' : day.date)} /> : <span key={column} />)}
        </div>
      ))}
    </div>
    <div className="care-foot" aria-live="polite">
      {open ? <>
        <div className="care-foot-head"><strong>{open.title}</strong><button type="button" className="ios-btn-text" data-daily-history-date={open.date} onClick={() => onOpen(open.date)}>查看这一天 ›</button></div>
        <ul className="care-items">
          {open.items.map((item, index) => (
            <li key={index}><Icon html={item.iconHtml} /><span className="care-copy"><strong>{item.name}</strong>{item.reminder && <>{' '}<NextDue reminder={item.reminder} /></>}</span><span className="care-time">{item.time}</span></li>
          ))}
        </ul>
      </> : (
        <ul className="care-totals">{month.totals.map(({ name, iconHtml, count }) => <li key={name}><Icon html={iconHtml} /><strong>{name}</strong><span className="care-time">{count}</span></li>)}</ul>
      )}
    </div>
  </>;
}

function Day({ day, open, onToggle }: { day: CareDay; open: boolean; onToggle(): void }) {
  const className = cx('care-day', day.isToday && 'is-today', day.isFuture && 'is-future');
  if (!day.stamps.length) return <span className={className}>{day.day}</span>;
  return (
    <button type="button" className={className} data-care-day={day.date} aria-pressed={open} aria-label={`${day.title}，${day.stamps.map(stamp => stamp.name).join('、')}`} onClick={onToggle}>
      <strong>{day.day}</strong>
      <span className="care-stamps">{day.stamps.map(stamp => <Icon key={stamp.name} html={stamp.iconHtml} />)}</span>
    </button>
  );
}
