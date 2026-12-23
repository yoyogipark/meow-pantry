// 近 30 天用药 / 护理 / 营养品的一行。名称放得下就全部显示；放不下时显示前几项加「另 N 项」，
// 并变成可展开的 <details>。没量过宽度之前（页面还没显示）先按可展开处理。

import { useLayoutEffect, useRef, useState } from 'react';
import { UiIcon } from '../components/UiIcon';
import { Markup } from '../components/Markup';
import { cx } from '../cx';
import { useRemeasure } from '../useRemeasure';
import type { CareSummary } from './types';

interface Fit { expandable: boolean; name: string; rest: string; extra: string }

function fitNames(ranked: CareSummary['ranked'], fits: (text: string) => boolean): Fit {
  const labels = ranked.map(({ name, count }) => name + (ranked.length > 1 ? ' ' + count : ''));
  const all = labels.join(' · ');
  if (fits(all)) return { expandable: false, name: all, rest: '', extra: '' };
  if (labels.length === 1) return { expandable: true, name: all, rest: '', extra: '' };
  const others = (shown: number) => ` · 另${labels.length - shown}项`;
  let shown = 1;
  // 每加一项都更长，放不下就不用再试；每次测量都要重新排版，项目多时很慢。
  for (let count = 2; count < labels.length && fits(labels.slice(0, count).join(' · ') + others(count)); count++) shown = count;
  // 连第一项都放不下：名称可以截断，但次数要留着。
  if (!fits(labels[0] + others(1))) return { expandable: true, name: ranked[0]!.name, rest: ' ' + ranked[0]!.count, extra: others(shown) };
  return { expandable: true, name: labels.slice(0, shown).join(' · '), rest: '', extra: others(shown) };
}

export function CareRow({ care }: { care: CareSummary }) {
  const main = useRef<HTMLSpanElement>(null);
  const ruler = useRef<HTMLSpanElement>(null);
  const [fit, setFit] = useState<Fit | null>(null);
  const { ranked, items } = care;
  const empty = !ranked.length;

  const measure = () => {
    if (empty) return;
    const available = main.current!.getBoundingClientRect().width;
    if (!available) return;
    const next = fitNames(ranked, text => {
      ruler.current!.textContent = text; // 看不见的量尺，React 不管它的文字
      return ruler.current!.getBoundingClientRect().width <= available;
    });
    setFit(last => last && JSON.stringify(last) === JSON.stringify(next) ? last : next);
  };
  useLayoutEffect(measure);
  useRemeasure(measure);

  const shown = fit ?? {
    name: ranked.map(({ name, count }) => name + (ranked.length > 1 ? ' ' + count : '')).join(' · ') || '暂无记录', rest: '', extra: ''
  };
  const expandable = !empty && (fit?.expandable ?? true);
  const Row = expandable ? 'details' : 'div';
  const Heading = expandable ? 'summary' : 'div';
  return (
    <Row className={cx('feeding-care-row feeding-care-' + care.kind, empty && 'is-empty', !empty && !expandable && 'is-static')} data-care-entries={empty ? undefined : ''}>
      <Heading className="feeding-care-heading">
        <span className="feeding-care-icon"><UiIcon name={care.icon} /></span>
        <span className="feeding-care-main" ref={main}>
          <span className="feeding-care-label">{care.label}</span>
          <span className="feeding-care-summary-line">
            <span className="feeding-care-preview"><span className="feeding-care-preview-name">{shown.name}</span><span className="feeding-care-preview-rest">{shown.rest}</span></span>
            <span className="feeding-care-extra">{shown.extra}</span>
          </span>
          {!empty && <>
            <span className="feeding-care-measure" aria-hidden="true"><span className="feeding-care-measure-text" ref={ruler} /></span>
            <span className="feeding-care-items" role="list">
              {items.map((item, index) => (
                <span key={index} role="listitem">
                  {item.iconHtml && <Markup html={item.iconHtml} />}{item.name + (items.length > 1 ? ' ' : '')}
                  {items.length > 1 && <span className="feeding-care-item-count">{'×' + item.count}</span>}
                </span>
              ))}
            </span>
          </>}
        </span>
        <span className="feeding-care-meta"><span className={cx('feeding-care-count count-figure', empty && 'is-empty')}><b>{care.count}</b><small>次</small></span></span>
      </Heading>
    </Row>
  );
}
