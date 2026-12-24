// 喂养说明：先看图片，再选写哪些内容，然后分享。

import { useLayoutEffect, useRef } from 'react';
import { cx } from '../cx';
import { useFieldEvent } from '../useFieldEvent';

export interface GuideSheetView {
  /** 画好的图片；还在画时是空的。 */
  picture: string;
  failed: boolean;
  /** 有人上门喂时，一天来几次；寄养时是 null。 */
  visits: 1 | 2 | null;
  /** 寄养时是 null：粮带过去了，写家里放哪儿没有用。 */
  places: boolean | null;
  care: boolean;
  /** 「这几天到期的 2 项」；没有时为空，不显示开关。 */
  careHint: string;
  phone: string;
  notes: string;
  /** share：系统分享；download：电脑上下载；press：长按图片保存。 */
  way: 'share' | 'download' | 'press';
  /** 放大图片，等用户长按。 */
  large: boolean;
}
export interface GuideActions {
  toggle(which: 'places' | 'care', on: boolean): void;
  setVisits(count: 1 | 2): void;
  type(which: 'phone' | 'notes', text: string): void;
  send(): void;
  back(): void;
  close(): void;
  bindSwipeClose(sheet: HTMLElement, onClose: () => void): void;
}

const buttons = { share: '分享图片', download: '保存图片', press: '保存图片' };

export function GuideSheet({ view, actions }: { view: GuideSheetView; actions: GuideActions }) {
  const sheet = useRef<HTMLDivElement>(null), { large } = view;
  useLayoutEffect(() => { actions.bindSwipeClose(sheet.current!, actions.close); }, []);
  useFieldEvent(sheet, ['input'], field => {
    if (field.id === 'guidePhone') actions.type('phone', field.value);
    if (field.id === 'guideNotes') actions.type('notes', field.value);
  });
  const toggle = (which: 'places' | 'care', label: string, hint: string) => (
    <label className="date-sheet-switch">
      <span>{label}{hint && <small>{hint}</small>}</span>
      <input type="checkbox" role="switch" data-guide={which} checked={Boolean(view[which])} onChange={event => actions.toggle(which, event.target.checked)} />
    </label>
  );
  return (
    <div className="modal-sheet confirm-sheet guide-sheet" ref={sheet}>
      <div className="delete-log-handle sheet-swipe-zone" aria-hidden="true" />
      <div className="confirm-heading sheet-swipe-zone">
        <h3 id="guideTitle" className="confirm-sheet-title">喂养说明</h3>
        <p className="confirm-sheet-message">{large ? '长按图片，存到相册，再发给对方' : '发给帮忙的人，对方不用装 App'}</p>
      </div>
      <div className={cx('guide-picture', large && 'is-large')} tabIndex={0} role="region" aria-label="图片预览，可以上下滑动">
        {view.picture ? <img id="guidePicture" src={view.picture} alt="喂养说明图" /> : <p role="status">{view.failed ? '图片没画出来，请关掉再试一次' : '正在画…'}</p>}
      </div>
      {!large && (
        <div className="sheet-card">
          {view.visits && (
            <div className="confirm-field sheet-card-row">
              <span>一天来几次<small>几顿合起来，每次来喂多少</small></span>
              <span className="seg" role="group" aria-label="一天来几次">
                {([1, 2] as const).map(count => <button key={count} type="button" data-guide-visits={count} aria-pressed={view.visits === count} onClick={() => actions.setVisits(count)}>{count} 次</button>)}
              </span>
            </div>
          )}
          {view.places !== null && toggle('places', '写上存放位置', '')}
          {view.careHint && toggle('care', '写上护理和用药', view.careHint)}
          <label className="confirm-field sheet-card-row"><span>联系电话<small>可以不填</small></span><input id="guidePhone" className="ios-input confirm-field-input" type="tel" autoComplete="off" maxLength={30} value={view.phone} /></label>
          <label className="guide-notes"><span>请注意</span><textarea id="guideNotes" className="ios-input" rows={3} maxLength={300} placeholder="例如：水每天换，猫砂每天铲" value={view.notes} onChange={() => { /* 由 useFieldEvent 处理 */ }} /></label>
        </div>
      )}
      <div className="confirm-actions confirm-actions--row">
        <button id="closeGuideBtn" type="button" className="ios-btn ios-btn-ghost ios-btn-cancel" onClick={large ? actions.back : actions.close}>{large ? '返回' : '关闭'}</button>
        <button id="sendGuideBtn" type="button" className="ios-btn ios-btn-primary btn-grow" disabled={!view.picture} onClick={large ? actions.close : actions.send}>{large ? '存好了' : buttons[view.way]}</button>
      </div>
    </div>
  );
}
