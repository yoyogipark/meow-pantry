// 份量、快捷份量，以及同时记开封、扣库存两个开关。

import { useLayoutEffect, useRef } from 'react';
import { UiIcon } from '../components/UiIcon';
import { cx } from '../cx';
import { ChipText, SwitchRow } from './parts';
import type { FeedActions, FeedView, PortionChip } from './types';

function Chip({ chip, care, onSelect }: { chip: PortionChip; care: boolean; onSelect(chip: PortionChip): void }) {
  const { kind } = chip;
  return (
    <button type="button" id={kind === 'last' ? 'chipLastPortion' : undefined} className={cx('choice-chip', chip.hidden && 'hidden-view')} data-portion={chip.portion}
      data-frac={chip.fraction === null ? undefined : chip.fraction === 1 / 3 ? '0.34' : chip.fraction}
      data-package-portion={kind === 'package' ? '' : undefined} data-configured-portion={kind === 'other' ? '' : undefined} data-care-portion={kind === 'other' && care ? '' : undefined}
      aria-pressed={chip.active} disabled={chip.disabled} onClick={() => onSelect(chip)}>
      {care ? <ChipText text={chip.text} /> : kind === 'last' ? <><UiIcon name="zap" />{chip.text}</> : chip.text}
    </button>
  );
}

export function Amount({ view, actions, openIcon }: { view: FeedView; actions: FeedActions; openIcon: string }) {
  const { amount, opening, deduct, values, care } = view, { unit, grams } = amount, only = deduct.recordOnly, message = only?.help ?? deduct.message;
  const { scoop } = amount;
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { field.current!.setCustomValidity(amount.invalid); }, [amount.invalid]);
  return (
    <>
      <div data-medication-field="">
        <div className="feed-amount-head">
          <label htmlFor="feedAmountInput"><span id="feedAmountLabel">{amount.label}</span> <span className="required-mark">*</span></label>
          <span id="feedSplitHintTag" className="feed-remaining-hint">{amount.left}</span>
        </div>
        <div className="feed-amount-row">
          <div className={cx('feed-amount-input-wrap', !unit.fixed && unit.text && 'has-default-unit', unit.fixed && 'has-fixed-unit')}>
            <input id="feedAmountInput" type="text" required={amount.required} placeholder={amount.placeholder} inputMode={scoop ? 'decimal' : unit.fixed ? 'numeric' : 'text'}
              className={cx('ios-input', amount.error && 'is-invalid', amount.long && 'is-long')} aria-invalid={Boolean(amount.error)}
              aria-describedby="feedAmountDefaultUnit feedAmountError feedAmountHint" value={values.amount} ref={field} onInvalid={event => actions.amountInvalid(event.currentTarget)} />
            <span id="feedAmountDefaultUnit" className={cx('feed-amount-default-unit', !unit.text && 'hidden-view')}>{unit.text}</span>
          </div>
          <div id="feedAmountUnitSwitch" className={cx('seg seg--field feed-unit-switch', !grams.shown && 'hidden-view')} role="group" aria-label="份量单位">
            <button type="button" data-feed-unit="can" aria-pressed={!grams.on} onClick={() => actions.selectUnit(false)}>{grams.unit}</button>
            <button type="button" data-feed-unit="g" aria-pressed={grams.on} onClick={() => actions.selectUnit(true)}>g</button>
          </div>
        </div>
        <div className={cx('feed-scoop-row', !scoop && 'hidden-view')}>
          <span>一勺约</span><input id="feedScoopGrams" type="text" inputMode="decimal" className="ios-input" placeholder="12" aria-label="一勺大约多少克" value={values.scoopGrams} /><span>g</span>
          <span id="feedScoopTotal" className="feed-scoop-total" role="status">{scoop?.total}</span>
        </div>
        <p id="feedAmountError" className={cx('feed-amount-error', !amount.error && 'hidden-view')} role="status">{amount.error}</p>
        <p id="feedAmountHint" className={cx('feed-amount-hint', !amount.warning && 'hidden-view')} role="status">{amount.warning}</p>
        <div id="feedPortionChips" className="no-scrollbar">{amount.chips.map(chip => <Chip key={chip.kind + chip.key} chip={chip} care={care} onSelect={actions.selectPortion} />)}</div>
        <button type="button" id="feedReopenLink" className={cx('feed-reopen-link', !amount.reopen && 'hidden-view')} onClick={actions.recordOpening}>{amount.reopen}</button>
      </div>

      <SwitchRow id="feedAutoOpen" wrapId="feedAutoOpenBox" className="feed-auto-open" hidden={!opening.shown} icon={openIcon} checked={values.open} disabled={opening.off} onChange={() => actions.change('feedAutoOpen')}>
        <span><strong id="feedAutoOpenTitle">{opening.title}</strong><small id="feedAutoOpenHelp">{opening.help}</small></span>
      </SwitchRow>
      <div data-medication-field="" id="feedDeductBox" className={cx(!deduct.shown && 'hidden-view')}>
        <SwitchRow id="feedDeductStock" wrapId="feedManualDeductLabelWrap" className="feed-deduct-row" icon="package" checked={values.deduct} disabled={deduct.off} onChange={() => actions.change('feedDeductStock')}
          instead={only ? only.swap ? <button id="feedSwapPackBtn" type="button" className="feed-swap-link" onClick={actions.swapPack}>{only.swap}</button> : null : undefined}>
          <span className="feed-deduct-copy">
            <span id="feedDeductLabel" className="feed-deduct-title">{only ? '这次只记录，不扣库存' : '同步扣减库存'}</span>
            <small id="feedCareDeductHelp" className={cx(!care && 'hidden-view')}>{message}</small><small id="feedSplitAutoInfo" className={cx(care && 'hidden-view')} title={message}>{message}</small>
          </span>
        </SwitchRow>
      </div>
    </>
  );
}
