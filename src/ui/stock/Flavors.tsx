// 组合包装里的「混合口味」：每种口味几件；以及「更多信息」里每种口味的适口性。

import { useLayoutEffect, useRef, type CSSProperties, type KeyboardEvent } from 'react';
import { UiIcon } from '../components/UiIcon';
import { StepButton } from '../components/StepButton';
import { cx } from '../cx';
import type { FlavorRowView, StockActions, StockFormView } from './types';

const colored = (color: string) => ({ '--flavor-color': color }) as CSSProperties;

function FlavorRow({ row, actions }: { row: FlavorRowView; actions: StockActions['flavor'] }) {
  const { id, stock } = row, name = row.name.trim() || '口味名称';
  const nameField = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { if (row.naming) nameField.current!.focus(); }, [row.naming]);
  const leaveOnEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.currentTarget.blur();
  };
  return (
    <div className={cx('flavor-row', stock && 'flavor-row--stock', row.naming && 'is-naming')} data-flavor-id={id} style={colored(row.color)}>
      <i className="flavor-dot" aria-hidden="true" />
      <div className="flavor-name-field">
        <input className={cx('ios-input stock-flavor-name', !row.naming && 'hidden-view')} data-flavor-name="" aria-label="口味名称" placeholder="口味名称"
          value={row.name} ref={nameField} onKeyDown={leaveOnEnter} onBlur={() => actions.finishName(id)} />
        <button type="button" className={cx('stock-flavor-name', row.naming && 'hidden-view')} data-flavor-name-display="" title={name} aria-label={'编辑口味名称 ' + name} onClick={() => actions.edit(id)}>
          {stock ? <><span>{name}</span><UiIcon name="pencil" size={14} /></> : name}
        </button>
      </div>
      {stock && (
        <div className={cx('flavor-stock-note', row.naming && 'hidden-view')}>
          <small className={cx('flavor-ratio', stock.changed && 'hidden-view')}>{stock.ratio}</small>
          <small data-flavor-changed="" className={cx(!stock.changed && 'hidden-view')}>{stock.changed}</small>
          {stock.canAdjustOpen && <button type="button" data-flavor-open="" aria-expanded={stock.panelOpen} aria-label={`${name}，${stock.opened}，修改余量`} onClick={() => actions.toggleOpened(id)}>{stock.opened}<UiIcon name="chevron-right" size={12} /></button>}
        </div>
      )}
      <div className="flavor-quantity">
        {stock && <span>余</span>}
        <div className="flavor-stepper">
          <StepButton label="减少一件" data-flavor-step="-1" disabled={stock?.locked} onClick={() => actions.step(id, -1)} />
          <input type="number" min="0" step="1" inputMode="numeric" data-flavor-count="" aria-label="口味数量" disabled={stock?.locked} value={row.count} onKeyDown={leaveOnEnter} />
          <StepButton plus label="增加一件" data-flavor-step="1" disabled={stock ? stock.locked : !row.canAdd} onClick={() => actions.step(id, 1)} />
        </div>
      </div>
      {!stock && <button type="button" data-remove-flavor="" aria-label="删除口味" onClick={() => actions.remove(id)}>×</button>}
      {stock?.canAdjustOpen && (
        <label data-flavor-open-panel="" className={cx(!stock.panelOpen && 'hidden-view')}>
          <span>开着的还剩几 %（0 是吃完）</span>
          <input className="ios-input" type="number" min="0" max="100" step="0.01" inputMode="decimal" data-flavor-percent="" value={stock.percent} />
        </label>
      )}
    </div>
  );
}

export function Flavors({ view, actions }: { view: StockFormView; actions: StockActions }) {
  const { flavors, values } = view, editing = view.mode === 'edit';
  return (
    <div className="stock-pack-option-card stock-pack-flavor-card">
      <div className="stock-form-flavor-heading">
        <label className="purchase-packaging-toggle stock-form-pack-label">
          <span>混合口味<small className="stock-form-flavor-sub">{`一${values.packOuter}多种口味`}</small></span>
          <input id="fieldMixedFlavors" type="checkbox" role="switch" checked={values.mixed} disabled={view.mixedLocked} onChange={() => actions.change('fieldMixedFlavors')} />
        </label>
      </div>
      <div id="flavorFields" className={cx(!flavors.enabled && 'hidden-view')}>
        <div id="flavorProgress" className={cx(!flavors.segments && 'hidden-view')} aria-hidden="true">
          {flavors.segments?.map(({ grow, color }, index) => <span key={index} className={cx(!color && 'is-empty')} style={{ flexGrow: grow, backgroundColor: color }} />)}
        </div>
        <div id="flavorRows">{flavors.rows.map(row => <FlavorRow key={row.id} row={row} actions={actions.flavor} />)}</div>
        <div id="flavorQuickActions">
          <div className={cx('stock-form-flavor-actions', editing && 'hidden-view')}>
            <button type="button" className="stock-form-link" data-flavor-distribute="even" disabled={!flavors.canDistribute} onClick={actions.distributeFlavors}>平均分配</button>
            <p id="flavorSummary" role="status" tabIndex={-1} data-allocation={flavors.allocation}>{flavors.summary}</p>
          </div>
          <div id="flavorSuggestions" className={cx(editing && 'hidden-view')}>
            {flavors.suggestions.map(({ name, used }) => (
              <button key={name} type="button" className={cx('choice-chip', used && 'hidden-view')} data-suggest-flavor={name} onClick={() => actions.addFlavor(name)}><span>{'＋ ' + name}</span></button>
            ))}
            <button type="button" className="choice-chip choice-chip--add" id="addFlavorBtn" onClick={() => actions.addFlavor()}><span>＋ 自定义口味</span></button>
          </div>
        </div>
        <label id="flavorReasonWrap" className={cx(!flavors.adjusted && 'hidden-view')}>
          {'调整原因（选填） '}<input id="adjustFlavorReason" className="ios-input" maxLength={100} placeholder="盘点少了 / 送人了 / 过期" value={values.flavorReason} />
        </label>
      </div>
    </div>
  );
}

// ---- 每种口味的适口性 ----

const ratings = [['love', '😍', '超爱吃'], ['ok', '😋', '正常吃'], ['coax', '😐', '需哄吃'], ['meh', '😣', '不爱吃']] as const;
const RatingLabel = ({ emoji, label }: { emoji: string; label: string }) => <><span className="palatability-emoji" aria-hidden="true">{emoji}</span><span>{label}</span></>;

function FlavorRating({ row, index, onRate }: { row: FlavorRowView; index: number; onRate(key: string): void }) {
  const picker = useRef<HTMLDetailsElement>(null);
  const chosen = ratings.find(([key]) => key === row.rating);
  const name = row.name.trim() || '口味 ' + (index + 1);
  const close = () => {
    picker.current!.open = false;
    picker.current!.querySelector('summary')!.focus();
  };
  return (
    <div className="flavor-rating-field" style={colored(row.color)}>
      <span className="flavor-rating-caption"><i className="flavor-dot" aria-hidden="true" /><span className="stock-flavor-name" data-flavor-rating-name="">{name}</span></span>
      <details className="flavor-rating-picker" ref={picker} onKeyDown={event => {
        if (event.key !== 'Escape' || !picker.current!.open) return;
        event.stopPropagation();
        close();
      }}>
        <summary className={cx(!chosen && 'is-placeholder')} aria-label={name + '适口性：' + (chosen?.[2] ?? '没选')}>{chosen ? <RatingLabel emoji={chosen[1]} label={chosen[2]} /> : <span>选适口性</span>}</summary>
        <div className="flavor-rating-options" role="group" aria-label="适口性选项">
          {ratings.map(([key, icon, text]) => (
            <button key={key} type="button" data-flavor-rate={key} aria-pressed={key === row.rating} onClick={() => { onRate(key === row.rating ? '' : key); close(); }}><RatingLabel emoji={icon} label={text} /></button>
          ))}
        </div>
      </details>
    </div>
  );
}

export function FlavorRatings({ view, onRate }: { view: StockFormView['flavors']; onRate: StockActions['flavor']['rate'] }) {
  return (
    <div id="stockFlavorRatingSection" className={cx(!view.enabled && 'hidden-view')} role="group" aria-labelledby="stockFlavorRatingTitle">
      <h3 id="stockFlavorRatingTitle">猫咪适口性</h3>
      <div id="stockFlavorRatings">{view.rows.map((row, index) => <FlavorRating key={row.id} row={row} index={index} onRate={key => onRate(row.id, key)} />)}</div>
    </div>
  );
}
