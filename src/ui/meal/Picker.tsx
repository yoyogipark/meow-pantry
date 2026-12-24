// 从几样里选一样：换一罐、换猫粮、加一样。外观和「选择开封口味」一致（DESIGN-SYSTEM.md §5.0）。

import { useLayoutEffect, useRef } from 'react';
import { Photo } from '../components/Photo';
import type { MealShell, PickerActions, PickerView } from './types';

export function Picker({ view, actions, shell }: { view: PickerView; actions: PickerActions; shell: MealShell }) {
  const sheet = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { shell.bindSwipeClose(sheet.current!, actions.close); }, []);
  return (
    <div className="modal-sheet confirm-sheet meal-picker" ref={sheet}>
      <div className="delete-log-handle sheet-swipe-zone" aria-hidden="true" />
      <div className="confirm-heading sheet-swipe-zone"><h3 id="mealPickerTitle" className="confirm-sheet-title">{view.title}</h3><p className="confirm-sheet-message">{view.message}</p></div>
      <div className="meal-picker-options" role="radiogroup" aria-labelledby="mealPickerTitle">
        {view.options.map(option => (
          <label key={option.id} className="flavor-open-option meal-picker-option">
            <span className="meal-thumb"><Photo cover={option.cover} /></span>
            <span className="meal-copy"><strong className="meal-name">{option.name}</strong><small className="meal-sub">{option.detail}</small></span>
            <input type="radio" name="mealPickerOption" value={option.id} checked={option.id === view.chosen} onChange={() => actions.choose(option.id)} />
          </label>
        ))}
      </div>
      <div className="confirm-actions confirm-actions--row">
        <button id="closeMealPickerBtn" type="button" className="ios-btn ios-btn-ghost ios-btn-cancel" onClick={actions.close}>取消</button>
        <button id="confirmMealPickerBtn" type="button" className="ios-btn ios-btn-primary btn-grow" disabled={!view.chosen} onClick={actions.confirm}>{view.ok}</button>
      </div>
    </div>
  );
}
