// 混合口味的商品：选开封的是哪种口味、哪一天。

import { useLayoutEffect, useRef } from 'react';
import { useFieldEvent } from '../useFieldEvent';
import { OpenDateMessage, OpenDatePicker } from './OpenDatePicker';
import type { FlavorOpenView } from './types';

export interface FlavorOpenActions { choose(flavorId: string): void; pickDate(date: string): void; open(): void; close(): void; bindSwipeClose(sheet: HTMLElement, onClose: () => void): void }

export function FlavorOpenSheet({ view, actions }: { view: FlavorOpenView; actions: FlavorOpenActions }) {
  const sheet = useRef<HTMLDivElement>(null), options = useRef<HTMLDivElement>(null);
  useFieldEvent(options, ['change'], field => actions.choose(field.value));
  useLayoutEffect(() => { actions.bindSwipeClose(sheet.current!, actions.close); }, []);
  return (
    <div className="modal-sheet confirm-sheet flavor-open-sheet" ref={sheet}>
      <div className="delete-log-handle sheet-swipe-zone" aria-hidden="true" />
      <div className="confirm-heading sheet-swipe-zone">
        <h3 id="flavorOpenModalTitle" className="confirm-sheet-title">选择要开封的口味</h3>
        <p id="flavorOpenDateMessage" className="confirm-sheet-message"><OpenDateMessage message={view.date.message} /></p>
      </div>
      <div id="flavorOpenOptions" className="flavor-open-options sheet-card" role="radiogroup" aria-labelledby="flavorOpenModalTitle" ref={options}>
        {view.options.map(({ id, name, left }) => (
          <label key={id} className="flavor-open-option"><input type="radio" name="menuOpenFlavor" value={id} /><span><strong>{name}</strong><small>{left}</small></span></label>
        ))}
      </div>
      <OpenDatePicker id="flavorOpenDatePicker" view={view.date} onPick={actions.pickDate} />
      <div className="confirm-actions confirm-actions--row">
        <button id="closeFlavorOpenModalBtn" type="button" className="ios-btn ios-btn-ghost ios-btn-cancel" onClick={actions.close}>取消</button>
        <button id="confirmFlavorOpenBtn" type="button" className="ios-btn ios-btn-primary btn-grow" disabled={!view.ready} onClick={actions.open}>确认开封</button>
      </div>
    </div>
  );
}
