// 一样食物：上面是名字，下面是说明和份量。餐单页和「有变化」共用。

import { Photo } from '../components/Photo';
import { StepButton } from '../components/StepButton';
import { UiIcon } from '../components/UiIcon';
import { cx } from '../cx';
import { LineIcon } from '../profile/LineIcon';
import { Cross } from './TodayPlan';
import type { FoodActions, FoodRowView } from './types';

export function FoodRow({ food, actions }: { food: FoodRowView; actions: FoodActions }) {
  const { key } = food, unit = food.units.find(option => option.value === food.unit)!;
  return (
    <div className="meal-food meal-food--edit" data-meal-food={key}>
      <span className="meal-thumb"><Photo cover={food.cover} /></span>
      <div className="meal-food-name">
        <span className="meal-food-title">
          <span className="meal-name" title={food.name}>{food.name}</span>
          {food.notes && <button type="button" className={cx('meal-how', food.notes.length > 0 && 'is-on')} aria-haspopup="dialog" aria-label={`${food.name}怎么喂：${food.notes.join('、') || '没写'}`} onClick={() => actions.note(key)}>
            <LineIcon name={food.notes.length ? 'check' : 'plus'} size={10} /><span>{food.notes.join(' · ') || '备注'}</span>
          </button>}
        </span>
        <button type="button" className="meal-remove" aria-label={'去掉' + food.name} onClick={() => actions.remove(key)}><Cross /></button>
      </div>
      <div className="meal-food-amount">
        <span className="meal-food-notes">
          {food.canPick ? <button type="button" className={cx('meal-swap', food.warning && 'meal-swap--warning')} data-meal-pick="" onClick={() => actions.pick(key)}>{food.detail} ›</button> : <span className="meal-sub">{food.detail}</span>}
        </span>
        <span className="meal-stepper">
          <StepButton label={'减少' + food.name} disabled={!food.canLess} onClick={() => actions.step(key, -1)} />
          <span className="meal-stepper-value">
            {food.typed ? <input type="text" inputMode="decimal" size={Math.max(1, food.amount.length)} aria-label={food.name + '的份量'} value={food.amount} onChange={event => actions.type(key, event.currentTarget.value)} /> : <span>{food.amount}</span>}
            <span className="meal-unit">
              {food.typed && unit.label}<UiIcon name="chevron-down" size={16} />
              <select aria-label={food.name + '的单位'} value={food.unit} onChange={event => actions.selectUnit(key, event.currentTarget.value as FoodRowView['unit'])}>
                {food.units.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </span>
          </span>
          <StepButton plus label={'增加' + food.name} onClick={() => actions.step(key, 1)} />
        </span>
      </div>
    </div>
  );
}
