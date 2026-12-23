// 显示旧代码生成的图标 HTML（Utils.getCategoryIcon、UI.catFace 等），不多包一层元素，样式才和原来一样。
// 只用于旧代码自己拼的、已转义的 HTML；这些图标换成组件后删掉本文件。

import { createElement } from 'react';

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
const decode = (value: string) => value.replace(/&(amp|lt|gt|quot|#39);/g, (_, name: string) => entities[name]!);

export function parseAttributes(source: string): Record<string, string> {
  return Object.fromEntries(Array.from(source.matchAll(/([\w:-]+)="([^"]*)"/g), match => [match[1]!, decode(match[2]!)]));
}

export function Markup({ html }: { html: string }) {
  const match = /^<(\w+)([^>]*)>([\s\S]*)<\/\1>$/.exec(html);
  if (!match) return null;
  const { class: className, style, ...attributes } = parseAttributes(match[2]!);
  return createElement(match[1]!, {
    ...attributes,
    className,
    style: style && Object.fromEntries(style.split(';').filter(Boolean).map(rule => {
      const colon = rule.indexOf(':');
      return [rule.slice(0, colon).trim(), rule.slice(colon + 1).trim()];
    })),
    dangerouslySetInnerHTML: { __html: match[3]! }
  });
}
