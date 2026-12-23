// 零食 / 营养品 / 药品 / 日用品小卡的数量行：一行显示，不换行，不出现「…」。
// 按下面的顺序试，用第一个放得下的：
//   1. 不超过 2 项：原字号，项间「 · 」
//   2. 缩小字号（compact），还放不下再缩一级（tight），最多显示 3 项
//   3. 只留数量最多的前几项，其余合并成「+N」

import { useLayoutEffect, useRef, useState } from 'react';
import { useRemeasure } from '../useRemeasure';

interface Candidate { shown: number; mode: 'normal' | 'compact' | 'tight' }

function candidatesFor(count: number): Candidate[] {
  const candidates: Candidate[] = count <= 2 ? [{ shown: count, mode: 'normal' }] : [];
  for (let shown = Math.min(3, count); shown >= 1; shown--) candidates.push({ shown, mode: 'compact' }, { shown, mode: 'tight' });
  return candidates;
}

export function MiniQuantity({ quantities }: { quantities: string[] }) {
  const box = useRef<HTMLElement>(null);
  // attempt 每次重新测量都加 1，保证从头再试一遍。
  const [{ index }, setTry] = useState({ index: 0, attempt: 0 });
  const candidates = candidatesFor(quantities.length);

  useLayoutEffect(() => {
    const line = box.current?.firstElementChild;
    if (!line || !box.current!.clientWidth) return; // 页面没显示时量不出来，显示后会再调用
    if (line.getBoundingClientRect().width > box.current!.clientWidth + 0.5 && index < candidates.length - 1) {
      setTry(last => ({ ...last, index: last.index + 1 }));
    }
  });
  useRemeasure(() => setTry(last => ({ index: 0, attempt: last.attempt + 1 })));

  if (!quantities.length) return <strong className="fnote-mini-qty">0</strong>;
  const { shown, mode } = candidates[index]!;
  return (
    <strong ref={box} className="fnote-mini-qty" data-quantities={JSON.stringify(quantities)} aria-label={quantities.join('、')}>
      <span className={'fnote-mini-line fnote-mini-line--' + mode}>
        {quantities.slice(0, shown).map(text => <span key={text} className="fnote-mini-part">{text}</span>)}
        {shown < quantities.length && <span className="fnote-mini-part fnote-mini-more">{'+' + (quantities.length - shown)}</span>}
      </span>
    </strong>
  );
}
