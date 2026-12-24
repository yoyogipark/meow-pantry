// 功效：表单里只占一行，点开后在下面选（docs/design/effects.md）。

import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import { Markup } from '../components/Markup';
import { cx } from '../cx';
import type { EffectsView, StockActions } from './types';

const gap = 6;

/** 已选的放得进第一行就接在「已选 N」后面，否则换到第二行。 */
function useChipLayout(view: EffectsView) {
  const body = useRef<HTMLSpanElement>(null);
  const measure = () => {
    const row = body.current!, chips = Array.from(row.querySelector<HTMLElement>('.effect-field-chips')!.children) as HTMLElement[];
    if (view.open) return;
    // 没有标签就一定是单行，不用量宽度（量一次会强制整页排版）
    if (!chips.length) { row.classList.remove('is-multi'); return; }
    if (!row.clientWidth) return;
    const width = (element: HTMLElement) => gap + element.offsetWidth;
    const need = [row.querySelector<HTMLElement>('.effect-field-count')!, ...chips].reduce((sum, element) => sum + width(element), row.querySelector<HTMLElement>('.effect-field-label')!.offsetWidth);
    row.classList.toggle('is-multi', need > row.clientWidth - (parseFloat(getComputedStyle(row).paddingRight) || 0));
  };
  const latest = useRef(measure);
  latest.current = measure;
  const chips = view.chips.map(chip => chip.tag).join('\n');
  useLayoutEffect(measure, [view.open, chips]);
  useLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => latest.current());
    observer.observe(body.current!);
    return () => observer.disconnect();
  }, []);
  return body;
}

export function Effects({ view, name, hidden, actions }: { view: EffectsView; name: string; hidden: boolean; actions: StockActions['effects'] }) {
  const body = useChipLayout(view), nameField = useRef<HTMLInputElement>(null);
  const { chips, open, creating } = view;
  useLayoutEffect(() => { if (creating) nameField.current!.focus({ preventScroll: true }); }, [creating]);
  useLayoutEffect(() => {
    if (!creating) return;
    const close = (event: MouseEvent) => {
      if (!(event.target as Element).closest('#effectCreateCard, [data-effect-new]')) actions.create(false);
    };
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [creating]);
  return (
    <div id="stockEffectTagsField" className={cx('effect-field', hidden && 'hidden-view', open && 'is-open', !open && !chips.length && 'is-empty')}>
      <button id="openEffectPickerBtn" type="button" className="effect-field-row" aria-expanded={open} aria-controls="effectPickerPanel" onClick={() => actions.open(!open)}>
        <span id="stockEffectBody" className="effect-field-body" ref={body}>
          {/* 没选过：和「添加备注」一样是虚线框 */}
          {!open && !chips.length && <span className="effect-field-plus" aria-hidden="true">+</span>}
          <span id="stockEffectLabel" className="effect-field-label">{!open && !chips.length ? '添加功效' : '功效'}</span>
          <span id="stockEffectCount" className="effect-field-count" hidden={!chips.length}>{'已选 ' + chips.length}</span>
          <span id="stockEffectHint" className="effect-field-hint" hidden={chips.length > 0}>点击选择</span>
          <span id="stockEffectTags" className="effect-field-chips" role="group" aria-labelledby="stockEffectLabel">{chips.map(chip => <Markup key={chip.tag} html={chip.html} />)}</span>
          <span className="effect-field-add" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
          </span>
        </span>
      </button>
      <div className="effect-expand">
        <div id="effectPickerPanel" className="effect-picker-panel" inert={!open}>
          <div id="effectPickerTabs" className="effect-picker-tabs no-scrollbar" role="group" aria-label="功效分组">
            {view.groups.map(group => <button key={group.name} type="button" className="effect-picker-tab" data-effect-group={group.name} aria-pressed={group.active} onClick={() => actions.group(group.name)}>{group.name}</button>)}
          </div>
          <div id="effectPickerGrid" className="effect-picker-grid effect-badge-grid">
            {view.cells.map(({ tag, badgeHtml, selected, custom }) => (
              <div key={tag} className="effect-picker-cell">
                <button type="button" className="effect-badge-cell" data-effect-pick={tag} aria-pressed={selected} onClick={() => actions.toggle(tag)}>
                  <Markup html={badgeHtml} /><span className="effect-badge-name">{tag}</span>
                </button>
                {custom && <button type="button" className="effect-cell-del" data-effect-delete={tag} aria-label={'删除自定义功效 ' + tag} onClick={() => actions.remove(tag)}>×</button>}
              </div>
            ))}
            {view.canCreate && (
              <div className="effect-picker-cell">
                <button type="button" className="effect-badge-cell" data-effect-new="1" aria-expanded={creating} aria-controls="effectCreateCard" onClick={() => actions.create(!creating)}>
                  <span className="effect-new-circle" aria-hidden="true">+</span><span className="effect-badge-name">新建</span>
                </button>
              </div>
            )}
          </div>
          <div className={cx('effect-expand effect-create-wrap', creating && 'is-open')}>
            <div className="effect-create-inner">
              <div id="effectCreateCard" className="effect-create-card" inert={!creating}>
                <input id="fieldEffectCustom" type="text" className="ios-input" maxLength={6} placeholder="功效名称，≤6字" aria-label="自定义功效名称" autoComplete="off" value={name} ref={nameField}
                  onKeyDown={event => {
                    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                    event.preventDefault();
                    actions.add();
                  }} />
                <div id="effectCreateColors" className="effect-picker-colors" role="group" aria-label="颜色">
                  {view.colors.map(({ value, active }) => (
                    <button key={value} type="button" className="effect-color-dot" data-effect-color={value} aria-pressed={active} aria-label={'颜色 ' + value} style={{ '--eff-col': value } as CSSProperties}
                      onClick={() => actions.color(value)} />
                  ))}
                </div>
                <button id="addEffectCustomBtn" type="button" className="ios-btn ios-btn-primary effect-add-btn" onClick={actions.add}>添加</button>
              </div>
            </div>
          </div>
          <div className="effect-picker-foot">
            <span id="effectPickerCount" className="effect-picker-count" aria-live="polite">{`已选 ${chips.length} 个`}</span>
            <button id="effectPickerDoneBtn" type="button" className="ios-btn-text" onClick={() => actions.open(false)}>收起</button>
          </div>
        </div>
      </div>
    </div>
  );
}
