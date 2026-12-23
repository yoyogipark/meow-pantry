// 首页的就医卡。点进去的页面还由旧代码（js/ui-profile.js）画。

import type { ReactNode } from 'react';
import { cx } from '../cx';
import { UiIcon } from '../components/UiIcon';
import { PawPrint } from './LineIcon';
import { CardPin } from './parts';
import type { MedicalCardView, ProfileActions, ProfileTheme } from './types';

function Plaster() {
  return (
    <svg width="22" height="17" viewBox="0 0 24 18" aria-hidden="true">
      <g transform="rotate(-28 12 9)">
        <rect x="1" y="4" width="22" height="10" rx="5" fill="#F6D2B8" stroke="#E3A98A" strokeWidth="1.2" /><rect x="8" y="4" width="8" height="10" fill="#FFF3E6" />
      </g>
    </svg>
  );
}

export function MedicalCard({ view, theme, actions }: { view: MedicalCardView; theme: ProfileTheme; actions: ProfileActions }) {
  const fridge = theme === 'fridge';
  const { latest } = view;
  const open = (id: string) => () => actions.openMedical('medical-detail', id);
  const count = (value: number, label: ReactNode, tone: string) => (
    <div className={cx('cp-stat cp-stat--' + tone, !fridge && !value && 'is-empty')}>
      <strong className={value ? undefined : 'is-zero'}>{value}</strong><span>{label}</span>
    </div>
  );
  const stats = (
    <div className="cp-stats" role={fridge ? undefined : 'group'} aria-label={fridge ? undefined : '就医统计'}>
      {count(view.thisYear, view.thisYear ? <>本年<br />就诊</> : '本年就诊', 'year')}
      {count(view.treating, '治疗中', 'treating')}
      {count(view.followUps, '待复诊', 'followup')}
    </div>
  );
  const empty = !latest && (
    <div className="cp-empty"><span>还没有就医记录</span><button type="button" data-action="medical-add" onClick={() => actions.openMedical('medical-add')}>记录就医</button></div>
  );
  const reminders = view.reminders.map(reminder => (
    <button key={reminder.id} type="button" className="cp-reminder" data-action="medical-detail" data-id={reminder.id} onClick={open(reminder.id)}>{reminder.text}</button>
  ));
  const tag = latest?.tag && <span className={'cp-state cp-state--' + latest.tag.tone}>{latest.tag.text}</span>;
  const history = latest && (
    <div className="cp-medical-foot">
      <button type="button" className="cp-link" data-action="medical-history" onClick={() => actions.openMedical('medical-history')}>{'就医历史 '}<UiIcon name="chevron-right" /></button>
    </div>
  );
  const title = latest ? latest.title + ' · ' + latest.date : '';
  return (
    <section className={cx('cp-card cp-card--' + theme + ' cp-medical', !latest && 'cp-medical--empty')} aria-label="就医记录">
      {fridge ? <CardPin tone="green" /> : (
        <><span className="cp-holes" aria-hidden="true">{[0, 1, 2, 3, 4, 5].map(hole => <span key={hole} />)}</span><span className="cp-margin" aria-hidden="true" /></>
      )}
      <div className="cp-head">
        {fridge ? <div className="cp-title"><Plaster /><h3>就医记录</h3></div> : <h3>就医记录</h3>}
        <button type="button" className="cp-btn" data-action="medical-add" onClick={() => actions.openMedical('medical-add')}><span aria-hidden="true">+</span>{' 记就医'}</button>
      </div>
      {fridge ? <>{stats}{empty}{reminders}</> : reminders}
      {fridge && latest && (
        <div className="fh-note-wrap">
          <button type="button" className="cp-recent" data-action="medical-detail" data-id={latest.id} aria-label={'查看最近就诊：' + latest.title} title={title} onClick={open(latest.id)}>
            <span className="fh-tape fh-tape--yellow fh-tape--note" aria-hidden="true" /><span className="fh-fold" aria-hidden="true" />
            <span className="fh-note-icon" aria-hidden="true"><PawPrint color="#8FA84A" size={19} /></span>
            <span className="cp-recent-text">
              <span className="cp-recent-title"><strong>{latest.title}</strong></span>
              <span className="cp-recent-date"><time dateTime={latest.date}>{latest.date}</time>{' 最近就诊'}{tag}</span>
            </span>
            <UiIcon name="chevron-right" />
          </button>
        </div>
      )}
      {!fridge && (latest ? (
        <div className="cp-medical-row">
          <button type="button" className="cp-note" data-action="medical-detail" data-id={latest.id} title={title} onClick={open(latest.id)}>
            <span className="cp-note-tape" aria-hidden="true" /><span className="cp-note-fold" aria-hidden="true" />
            <span className="cp-note-text">
              <strong>{latest.title}</strong>
              <span className="cp-note-meta"><span><time dateTime={latest.date}>{latest.date}</time>{' · 最近就诊'}</span>{tag}</span>
            </span>
            <UiIcon name="chevron-right" />
          </button>
          {stats}
        </div>
      ) : <>{stats}{empty}</>)}
      {history}
    </section>
  );
}
