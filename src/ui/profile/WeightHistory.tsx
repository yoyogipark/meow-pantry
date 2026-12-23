// 体重历史。

import { UiIcon } from '../components/UiIcon';
import { cx } from '../cx';
import { PawPrint } from './LineIcon';
import { BackPill, HeroCat } from './parts';
import type { ProfileActions, WeightHistoryView } from './types';

export function WeightHistory({ view, actions }: { view: WeightHistoryView; actions: ProfileActions }) {
  const { rows, lastTime } = view;
  return (
    <div id="profileContent">
      <div className="profile-subpage wh-page">
        <div className="subpage-header">
          <BackPill label="返回档案" action="profile-back" className="subpage-back" onClick={actions.goHome} />
          <header className="page-header page-hero-card page-hero-header hang-tag subpage-tag">
            <div className="page-header__copy page-hero-copy"><h3 className="page-title">体重历史</h3><p className="daily-support">{view.subtitle}</p></div>
            <HeroCat />
          </header>
        </div>
        <div className="wh-paper">
          <span className="wh-tape" aria-hidden="true" />
          <section className="wh-summary" aria-label="体重摘要">
            <div className="wh-stat wh-stat--now"><span>{view.catName + '现在'}</span><b><i>{view.latest || '—'}</i>{view.latest && <small>kg</small>}</b></div>
            <div className="wh-stat wh-stat--count"><span>已称重</span><b><i>{rows.length}</i><small>次</small></b></div>
            <div className="wh-stat wh-stat--last"><span>最近一次</span><b><i>{lastTime.number || lastTime.text}</i>{lastTime.number && <small>{lastTime.text}</small>}</b></div>
          </section>
          {rows.length ? (
            <>
              <p className="wh-hint">轻点一条记录，可以修改</p>
              <ul className="wh-list">
                {rows.map((row, index) => (
                  <li key={row.id} className={cx('wh-item', row.note && 'wh-item--note')}>
                    <button type="button" data-action="weight-edit" data-id={row.id} aria-label={row.label} onClick={() => actions.editWeight(row.id)}>
                      <span className="cp-paw-dot" aria-hidden="true"><PawPrint color={row.color} /></span>
                      <span className="wh-when"><b>{row.date}</b><small>{row.when}</small></span>
                      <span className="wh-leader" aria-hidden="true" />
                      <span className={cx('wh-weight', index === 0 && 'is-latest')}>{row.weight}<small>kg</small></span>
                      <UiIcon name="chevron-right" />
                      {row.note && <p className="note-view"><UiIcon name="message-circle" /><span>{row.note}</span></p>}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : <p className="wh-empty">还没有体重记录</p>}
          <p className="wh-footnote">记录仅供参考，体重突然变化时请咨询兽医。</p>
        </div>
      </div>
    </div>
  );
}
