// 就医历史：搜索、筛选、统计和按月排列的记录。

import { claimStatuses, noFilter, recoveryStatuses, visitTypes, type CurrencyAmount, type VisitFilter } from '../../core/medical';
import { cx } from '../cx';
import { LineIcon, PawPrint } from '../profile/LineIcon';
import { BackPill, HeroCat, PaperHoles } from '../profile/parts';
import type { MedicalActions, MedicalHistoryView, VisitRow } from './types';

const typeTones: Record<string, string> = { 疾病就诊: 'illness', 手术: 'surgery', 疫苗接种: 'vaccine', 健康体检: 'checkup', 复诊: 'followup' };
const claimTones: Record<string, string> = { 已申请: 'pending', 审核中: 'pending', 已到账: 'paid', 未通过: 'denied' };
const pawColors = ['#E8683A', '#EA8F55', '#F2B58C'];
type Choice = 'year' | 'type' | 'status';
const choices: [Choice, string][] = [['year', '年份'], ['type', '类型'], ['status', '状态']];

function AddButton({ onClick }: { onClick(): void }) {
  return <button type="button" className="medical-add-pill" data-action="medical-add" onClick={onClick}><LineIcon name="plus" size={14} /><span>记就医</span></button>;
}

function Amounts({ label, amounts }: { label: string; amounts: CurrencyAmount[] }) {
  if (!amounts.length) return <span className="medical-stat-value is-unknown" aria-label="暂无数据">—</span>;
  return amounts.map(({ currency, amount }) => (
    <span key={currency} className="medical-stat-value" data-currency={currency} aria-label={label + ' ' + currency + ' ' + amount}>{amount}<small>{currency}</small></span>
  ));
}

function Row({ row, position, onOpen }: { row: VisitRow; position: number; onOpen(id: string): void }) {
  const first = position === 0;
  return (
    <li className="medical-timeline-item">
      <span className="cp-paw-dot" aria-hidden="true"><PawPrint color={pawColors[Math.min(position, 2)]!} /></span>
      <button type="button" className={cx('medical-record-card', first && 'medical-record-card--note')} data-action="medical-detail" data-id={row.id} onClick={() => onOpen(row.id)}>
        {first && <span className="medical-note-tape" aria-hidden="true" />}
        <span className="medical-record-copy">
          <span className="medical-record-top"><strong>{row.title}</strong><time dateTime={row.date}>{row.date.slice(5)}</time></span>
          <span className="medical-record-pills">
            {row.type && <span className={'medical-type-pill medical-type-pill--' + (typeTones[row.type] ?? 'other')}>{row.type}</span>}
            {row.claim !== '未申请' && <span className={'medical-status-pill medical-status-pill--' + (claimTones[row.claim] ?? 'none')}>{row.claim}</span>}
            {row.tag && <span className={'medical-status-pill medical-status-pill--' + row.tag.pill}>{row.tag.text}</span>}
          </span>
          {row.meta && <span className="medical-record-meta">{row.meta}</span>}
        </span>
        <LineIcon name="chevron-right" size={16} />
      </button>
    </li>
  );
}

function FilterPanel({ view, actions }: { view: MedicalHistoryView; actions: MedicalActions }) {
  const values: Record<Choice, string[]> = { year: view.years, type: visitTypes, status: [...recoveryStatuses, ...claimStatuses] };
  return (
    <div id="medicalFilterPanel" className="medical-filter-panel" hidden={!view.filterOpen}>
      {choices.map(([key, title]) => (
        <fieldset key={key} className="medical-filter-group">
          <legend>{title}</legend>
          <div className="medical-filter-row">
            {['', ...values[key]].map(value => (
              <button key={value} type="button" className="choice-chip" data-action="medical-filter-choice" data-filter={key} data-value={value} aria-pressed={view.filter[key] === value}
                onClick={() => actions.setFilter({ [key]: value } as Partial<VisitFilter>)}>{value || '全部'}</button>
            ))}
          </div>
        </fieldset>
      ))}
      <div className="medical-filter-actions">
        <button type="button" className="ios-btn ios-btn-ghost ios-btn-l" data-action="medical-filter-reset" onClick={() => actions.setFilter({ ...noFilter, keyword: view.filter.keyword })}>重置</button>
        <button type="button" className="ios-btn ios-btn-primary ios-btn-l" data-action="medical-filter-close" onClick={() => actions.toggleFilters(false)}>确定</button>
      </div>
    </div>
  );
}

export function MedicalHistory({ view, actions, onHome }: { view: MedicalHistoryView; actions: MedicalActions; onHome(): void }) {
  const { filter, totals, months } = view;
  const active = choices.filter(([key]) => filter[key]);
  const filtered = active.length > 0 || filter.keyword.trim() !== '';
  const notes = [
    totals.unknownCost && totals.unknownCost + ' 条费用未知，未计入统计', totals.pendingClaims && totals.pendingClaims + ' 条理赔待确认，未计入自付'
  ].filter(Boolean).join('；');
  let position = 0;
  return (
    <div id="profileContent">
      <div className="profile-subpage medical-page medical-history">
        <div className="subpage-header">
          <BackPill label="返回档案" action="medical-home" className="subpage-back" onClick={onHome} />
          <header className="page-header page-hero-card page-hero-header hang-tag subpage-tag">
            <div className="page-header__copy page-hero-copy"><h3 className="page-title">就医历史</h3><p className="daily-support">{view.subtitle}</p></div>
            <HeroCat />
          </header>
        </div>
        <div className="medical-search-row">
          <div className="search-field">
            <input className="ios-input" type="search" aria-label="搜索就医记录" data-medical-filter="keyword" defaultValue={filter.keyword} placeholder="搜索标题、医院、诊断等"
              onInput={event => { if (!(event.nativeEvent as InputEvent).isComposing) actions.setFilter({ keyword: event.currentTarget.value }); }}
              onCompositionEnd={event => actions.setFilter({ keyword: event.currentTarget.value })} />
            <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" /></svg>
          </div>
          <button type="button" className="medical-filter-button" data-action="medical-filter-toggle" aria-expanded={view.filterOpen} aria-controls="medicalFilterPanel"
            aria-label={active.length ? '筛选，已选 ' + active.length + ' 项' : undefined} onClick={() => actions.toggleFilters(!view.filterOpen)}>
            <LineIcon name="filter" /><span>筛选</span>{active.length > 0 && <b className="medical-filter-badge" aria-hidden="true">{active.length}</b>}
          </button>
        </div>
        {active.length > 0 && (
          <div className="medical-filter-tags">
            {active.map(([key, title]) => (
              <button key={key} type="button" className="medical-filter-tag" data-action="medical-filter-choice" data-filter={key} data-value="" aria-label={'移除' + title + '筛选 ' + filter[key]}
                onClick={() => actions.setFilter({ [key]: '' } as Partial<VisitFilter>)}><span>{filter[key]}</span><LineIcon name="close" size={12} /></button>
            ))}
          </div>
        )}
        <FilterPanel view={view} actions={actions} />
        {months.length ? (
          <>
            <section className="medical-history-stats" aria-label="就医统计">
              <div className="medical-stat-grid">
                <div className="medical-stat"><span>本年就诊</span><span className="medical-stat-value">{view.visitsThisYear}<small>次</small></span></div>
                <div className="medical-stat medical-stat--total"><span>总费用</span><Amounts label="费用" amounts={totals.total} /></div>
                <div className="medical-stat medical-stat--self"><span>已确认自付</span><Amounts label="已确认自付" amounts={totals.own} /></div>
              </div>
              {notes && <p className="medical-stat-note"><LineIcon name="info" size={14} /><span>{notes}</span></p>}
            </section>
            <div className="medical-paper">
              <PaperHoles count={10} />
              {months.map((month, index) => (
                <section key={index} className="medical-month">
                  <div className="medical-month-head">
                    <p><strong>{month.title}</strong>{' · ' + (filtered ? '筛选结果 ' : '共 ') + month.rows.length + ' 条'}</p>
                    {index === 0 && <AddButton onClick={actions.add} />}
                  </div>
                  <ol className="medical-timeline">{month.rows.map(row => <Row key={row.id} row={row} position={position++} onOpen={actions.openDetail} />)}</ol>
                </section>
              ))}
            </div>
          </>
        ) : (
          <div className="medical-history-empty">
            <LineIcon name="cat" size={44} /><p>{view.hasRecords ? '没有符合条件的就医记录。' : '还没有就医记录'}</p><AddButton onClick={actions.add} />
          </div>
        )}
      </div>
    </div>
  );
}
