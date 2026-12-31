// 就医详情。没填的字段不显示那一行，一个字段都没有的卡片不显示（docs/design/profile.md §24）。

import type { ComponentProps, ReactNode } from 'react';
import { UiIcon } from '../components/UiIcon';
import { cx } from '../cx';
import { LineIcon } from '../profile/LineIcon';
import { FormPage } from '../profile/parts';
import type { FormShell } from '../profile/types';
import { PhotoGrid } from './PhotoGrid';
import type { FollowUpView, MedicalActions, MedicalDetailView } from './types';

// 状态胶囊的颜色（css/controls.css 第 19 组 .pill--*）
const claimTones: Record<string, string> = { 未申请: 'neutral', 已申请: 'accent', 审核中: 'accent', 已到账: 'ok', 未通过: 'danger' };
const recoveryTones: Record<string, string> = { 治疗中: 'warn', 观察中: 'warn', 已康复: 'ok' };

function Pill({ tone, className, children }: { tone: string; className?: string; children: string }) {
  return <span className={cx('pill pill--m pill--' + tone, className)}>{children}</span>;
}

function Card({ id, title, icon, end, children }: { id: string; title: string; icon: ComponentProps<typeof LineIcon>['name']; end?: ReactNode; children: ReactNode }) {
  return (
    <section className="medical-detail-group medical-detail-card fm-card" data-medical-card={id} aria-label={title}>
      <header className="medical-card-head"><span className="fm-gic"><LineIcon name={icon} size={17} /></span><h4 className="medical-group-title">{title}</h4>{end}</header>
      {children}
    </section>
  );
}

function Row({ label, strong, children }: { label: string; strong?: boolean; children: ReactNode }) {
  return <div className="medical-row"><dt>{label}</dt><dd className={strong ? 'is-strong' : undefined}>{children}</dd></div>;
}

function Hero({ view }: { view: MedicalDetailView }) {
  return (
    <section className="medical-hero medical-detail-summary fm-card" aria-label="就诊概要">
      <span className="medical-hero-tape" aria-hidden="true" />
      <div className="medical-hero-meta">
        {view.type && <Pill tone="accent" className="medical-hero-type">{view.type}</Pill>}
        {view.date && <time className="medical-hero-date" dateTime={view.date}>{view.dateText}</time>}
      </div>
      <h3 className="medical-hero-title">{view.title}</h3>
      {view.hospital && <p className="medical-hero-clinic"><LineIcon name="hospital" size={16} /><span>{view.hospital}</span></p>}
      {view.reason && <p className="medical-hero-desc">{view.reason}</p>}
      {(view.weight || view.total) && (
        <div className="medical-hero-stats">
          {view.weight && <div className="medical-hero-stat"><span>当天体重</span><strong>{view.weight}<small>kg</small></strong></div>}
          {view.total && <div className="medical-hero-stat"><span>总费用</span><strong>{view.total}</strong></div>}
        </div>
      )}
    </section>
  );
}

function Exam({ view }: { view: MedicalDetailView }) {
  const { diagnosis, examItems, examResults, treatment, prescriptions, advice } = view;
  const hasRows = diagnosis || examItems || examResults || treatment || prescriptions;
  if (!hasRows && !advice) return null;
  return (
    <Card id="exam" title="检查与治疗" icon="heart">
      {hasRows && (
        <dl className="medical-rows">
          {diagnosis && <Row label="诊断" strong>{diagnosis}</Row>}
          {(examItems || examResults) && (
            <Row label="检查">{examItems && <span>{examItems}</span>}{examResults && <span className="medical-row-sub">{'结果：' + examResults}</span>}</Row>
          )}
          {treatment && <Row label="治疗">{treatment}</Row>}
          {prescriptions && <Row label="处方">{prescriptions}</Row>}
        </dl>
      )}
      {advice && <div className="medical-advice"><LineIcon name="clipboard" size={16} /><p><strong>医嘱</strong><span>{advice}</span></p></div>}
    </Card>
  );
}

type Fee = NonNullable<MedicalDetailView['fee']>;

/** 已申请 → 审核中 → 到账；没通过时最后一步是「未通过」。 */
function ClaimSteps({ fee }: { fee: Fee }) {
  const failed = fee.claim === '未通过', paid = fee.claim === '已到账';
  const reached = failed ? 2 : paid ? 3 : fee.claim === '审核中' ? 1 : 0;
  const steps: [string, string][] = [['已申请', fee.claimDate], ['审核中', ''], [failed ? '未通过' : '到账', paid ? fee.paidDate : '']];
  return (
    <ol className={cx('medical-claim-steps', paid && 'is-success', failed && 'is-danger')} aria-label="理赔进度">
      {steps.map(([label, date], index) => {
        const state = index < reached ? 'done' : index > reached ? 'todo' : failed ? 'failed' : 'current';
        return (
          <li key={label} className={'medical-claim-step is-' + state} aria-current={index === reached ? 'step' : undefined}>
            <span className="medical-step-dot" aria-hidden="true">
              {state === 'done' && <LineIcon name="check" size={12} />}
              {state === 'current' && <span className="medical-step-paw" />}
              {state === 'failed' && <LineIcon name="close" size={12} />}
            </span>
            <span className="medical-step-label">{label}</span>
            {date && <time className="medical-step-date" dateTime={date}>{date}</time>}
          </li>
        );
      })}
    </ol>
  );
}

function FeeCard({ fee }: { fee: Fee }) {
  return (
    <Card id="fee" title="费用与理赔" icon="coin" end={<Pill tone={claimTones[fee.claim] ?? 'neutral'} className="medical-claim-pill">{fee.claim}</Pill>}>
      {fee.expenses.length > 0 && (
        <>
          <ul className="medical-expense-list">{fee.expenses.map((item, index) => <li key={index}><span>{item.name}</span><span>{item.amount}</span></li>)}</ul>
          <div className="medical-expense-total"><span>合计</span><strong>{fee.expensesTotal}</strong></div>
          {fee.differs && <p className="medical-expense-warning">费用明细合计与总费用不一致。</p>}
        </>
      )}
      {fee.claim === '未申请' ? <p className="medical-claim-none">未申请理赔</p> : (
        <div className="medical-claim">
          <ClaimSteps fee={fee} />
          {(fee.result || fee.claimNumber) && (
            <div className="medical-claim-result"><span>{fee.result}</span>{fee.claimNumber && <small>{'理赔编号 ' + fee.claimNumber}</small>}</div>
          )}
        </div>
      )}
    </Card>
  );
}

function FollowUpCard({ view, actions }: { view: FollowUpView; actions: MedicalActions }) {
  const { date, daysLeft: days, done } = view;
  const recovery = view.recovery && <Pill tone={recoveryTones[view.recovery] ?? 'neutral'}>{view.recovery}</Pill>;
  const notes = view.notes && <p className="note-view"><UiIcon name="message-circle" /><span>{view.notes}</span></p>;
  if (!date) {
    return (
      <section className="medical-detail-group medical-detail-card medical-followup-compact fm-card" data-medical-card="followup" aria-label="复诊与康复">
        <div className="medical-card-head">
          <span className="fm-gic"><LineIcon name="calendar" size={17} /></span><h4 className="medical-group-title">复诊</h4><span className="medical-followup-none">不需要复诊</span>{recovery}
          <button type="button" className="medical-followup-add" data-action="medical-follow-up-add" data-id={view.id} aria-label="添加复诊" onClick={actions.addFollowUp}><LineIcon name="plus" /></button>
        </div>
        {notes}
      </section>
    );
  }
  const headline = done ? '已复诊 ' + view.shortDate : days === null ? '复诊' : days > 0 ? '复诊 · 还有 ' + days + ' 天'
    : days === 0 ? '复诊 · 就是今天' : '复诊 · 已逾期 ' + -days + ' 天';
  return (
    <Card id="followup" title="复诊与康复" icon="calendar" end={recovery}>
      <div className={cx('medical-followup', done ? 'is-done' : days !== null && days < 0 && 'is-overdue')}>
        <span className="medical-cal" aria-hidden="true"><small>{Number(date.slice(5, 7)) + '月'}</small><strong>{Number(date.slice(8, 10))}</strong></span>
        <div className="medical-followup-copy">
          <strong>{headline}</strong><small><time dateTime={date}>{view.weekday || date}</time>{!done && ' · ' + view.reminder}</small>
        </div>
        {!done && <button type="button" className="ios-btn medical-complete-btn" data-action="medical-complete" data-id={view.id} onClick={actions.completeFollowUp}>标记已复诊</button>}
      </div>
      {notes}
    </Card>
  );
}

function photoStatus(check: MedicalDetailView['photos']['check']): string {
  if (check === 'checking') return '正在核验附件状态…';
  if (check === 'failed') return '附件状态无法核验。';
  return check ? '附件未恢复：' + check + ' 个，请从完整备份恢复。' : '';
}

export function MedicalDetail({ view, shell, actions }: { view: MedicalDetailView | null; shell: FormShell; actions: MedicalActions }) {
  if (!view) {
    return (
      <div id="profileContent">
        <div className="profile-subpage medical-page">
          <button type="button" className="profile-back ios-btn-text" data-action="medical-back-history" onClick={actions.openHistory}>‹ 返回</button>
          <h3>就医详情</h3><p>记录不存在。</p>
        </div>
      </div>
    );
  }
  const { photos } = view;
  const status = photoStatus(photos.check);
  return (
    <div id="profileContent">
      <FormPage className="profile-subpage medical-page medical-detail-page fm-page" title="就医详情" subtitle={view.subtitle} shell={shell}
        backAction="medical-back-history" floatBack={false} onBack={actions.openHistory}
        action={<button type="button" className="ios-btn page-hero-action page-hero-action--soft medical-detail-edit" data-action="medical-edit" aria-label="编辑就医记录" onClick={actions.edit}><LineIcon name="edit" size={20} /></button>}>
        <div className="medical-detail-stack">
          <Hero view={view} />
          <Exam view={view} />
          {view.fee && <FeeCard fee={view.fee} />}
          {photos.count > 0 && (
            <Card id="photos" title="照片与单据" icon="camera" end={<span className="medical-card-count">{photos.count + ' 张'}</span>}>
              <PhotoGrid photos={photos} className="medical-photo-grid" onView={actions.viewPhoto} />
              <p className="medical-note" data-medical-attachment-status="" hidden={!status}>{status}</p>
            </Card>
          )}
          <FollowUpCard view={view.followUp} actions={actions} />
        </div>
      </FormPage>
    </div>
  );
}
