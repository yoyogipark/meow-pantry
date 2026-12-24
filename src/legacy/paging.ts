// 翻页：改页码、重画，再滚回列表开头。

import type { LegacyApp } from './globals';

export function turnPage(app: LegacyApp, key: 'pantryPage' | 'tierPage' | 'historyPage', page: number, listId: string, render: () => void): void {
  app.state[key] = page;
  render();
  const list = document.getElementById(listId)!, scroller = list.closest('[data-page-scroll]');
  // 弹窗里的内容自己滚动：滚回开头，弹窗标题行留在原位
  if (scroller) { scroller.scrollTop = 0; return; }
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  list.scrollIntoView?.({ block: 'start', behavior: still ? 'instant' : 'smooth' });
}
