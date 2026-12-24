import { useLayoutEffect, useRef } from 'react';
import { useRemeasure } from '../useRemeasure';
import { PassportBook as Book } from './book';
import type { PassportView } from './types';

const controls = 'button, a, input, select, textarea, summary, [role="button"]';

/** page 是打开时显示哪一页；翻页后通过 onPageChange 告诉外面，下次打开还在那一页。 */
export function PassportBook({ view, page, onPageChange }: { view: PassportView; page: number; onPageChange(page: number): void }) {
  const host = useRef<HTMLDivElement>(null);
  const book = useRef<Book>(null);
  useLayoutEffect(() => {
    book.current ??= new Book(host.current!, onPageChange);
    book.current.draw(view, page);
  }, [view]);
  useLayoutEffect(() => () => book.current?.cancelTurn(), []);
  useRemeasure(() => book.current?.resize());

  const advance = () => { if (!book.current!.turning) book.current!.advance(); };
  return (
    <div className="profile-passport-main" ref={host}
      onClick={event => {
        const target = event.target as Element;
        const dot = target.closest<HTMLElement>('.growth-passport-pagination [data-page-index]');
        if (dot) book.current!.turnTo(Number(dot.dataset.pageIndex));
        else if (target.closest('.profile-passport-document') && !target.closest(controls)) advance();
      }}
      onKeyDown={event => {
        const target = event.target as Element;
        if (![' ', 'Enter'].includes(event.key) || !target.closest('.profile-passport-document') || target.closest(controls)) return;
        event.preventDefault();
        advance();
      }} />
  );
}
