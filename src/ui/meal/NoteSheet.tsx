// 「怎么喂？」：给餐单里的一样食物写备注，可以选几样，也能自己写。外观和选择弹窗一致（DESIGN-SYSTEM.md §5.0）。

import { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { maxNoteLength } from '../../core/meal-plan';
import type { MealShell, NoteSheetView } from './types';

export function NoteSheet({ view, actions, shell }: { view: NoteSheetView; actions: { save(notes: string[]): void; close(): void }; shell: MealShell }) {
  const sheet = useRef<HTMLFormElement>(null), input = useRef<HTMLInputElement>(null);
  const [options, setOptions] = useState(view.options), [chosen, setChosen] = useState(view.chosen), [writing, setWriting] = useState(false), [text, setText] = useState('');
  useLayoutEffect(() => { shell.bindSwipeClose(sheet.current!, actions.close); }, []);
  const own = text.trim();
  /** 写好的一条也算选中。 */
  const withOwn = () => own && !chosen.includes(own) ? [...chosen, own] : chosen;
  const add = () => {
    if (!own) return;
    setOptions(options.includes(own) ? options : [...options, own]);
    setChosen(withOwn());
    setText('');
    setWriting(false);
  };
  return (
    <form className="modal-sheet confirm-sheet meal-picker" noValidate ref={sheet} onSubmit={event => {
      event.preventDefault();
      const all = [...options, own];
      actions.save(withOwn().slice().sort((a, b) => all.indexOf(a) - all.indexOf(b)));
    }}>
      <div className="sheet-grip sheet-swipe-zone" aria-hidden="true" />
      <div className="confirm-heading sheet-swipe-zone"><h3 id="mealPickerTitle" className="confirm-sheet-title">怎么喂？</h3><p className="confirm-sheet-message">{view.message}</p></div>
      <div className="meal-how-options" role="group" aria-labelledby="mealPickerTitle">
        {options.map(option => (
          <button key={option} type="button" className="choice-chip" data-meal-how={option} aria-pressed={chosen.includes(option)}
            onClick={() => setChosen(chosen.includes(option) ? chosen.filter(known => known !== option) : [...chosen, option])}>{option}</button>
        ))}
        {!writing && <button id="writeMealNoteBtn" type="button" className="choice-chip choice-chip--add" onClick={() => {
          flushSync(() => setWriting(true));
          input.current!.focus();
        }}>＋ 自己写</button>}
      </div>
      {writing && (
        <div className="meal-how-own">
          <input id="mealNoteInput" className="ios-input" type="text" aria-label="自己写备注" placeholder="例如：拌南瓜泥" autoComplete="off" enterKeyHint="done" maxLength={maxNoteLength} value={text} ref={input}
            onChange={event => setText(event.currentTarget.value)}
            onKeyDown={event => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              add();
            }} />
          <button id="addMealNoteBtn" type="button" className="ios-btn-text" disabled={!own} onClick={add}>添加</button>
        </div>
      )}
      <p className="meal-sub meal-how-tip">只是备注，不扣库存，也不算进克数</p>
      <div className="confirm-actions confirm-actions--row">
        <button id="closeMealPickerBtn" type="button" className="ios-btn ios-btn-ghost ios-btn-cancel" onClick={actions.close}>取消</button>
        <button id="saveMealNoteBtn" type="submit" className="ios-btn ios-btn-primary btn-grow">确定</button>
      </div>
    </form>
  );
}
