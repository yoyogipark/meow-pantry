// 护照本：显示当前页、翻页动画和页码圆点。
// 翻页时页面同时有四层（当前页、纸的正反面、下面露出的目标页），印章位置要按实际尺寸测量，
// 所以由这个类直接管理自己的内容，React 只负责创建它和交给它新数据。

import { copyStampLayout, positionStamps } from './layout';
import { band, pageContent, pageCount, turningPage } from './pages';
import type { PassportView } from './types';

const sheetHeight = 250;
const bandHeight = 44;
const turnDuration = 560;

interface Turn {
  from: number;
  to: number;
  sheet: HTMLElement;
  progress: number;
  timeout: number;
  frame: number;
  indicatorFrame: number;
  onTransitionEnd?: (event: TransitionEvent) => void;
}

export class PassportBook {
  private view!: PassportView;
  private page = 0;
  private turn: Turn | null = null;
  /** 每次重画或翻页加一，图案编号就不会和上一次的重复。 */
  private serial = 0;

  constructor(private readonly host: HTMLElement, private readonly onPageChange: (page: number) => void) {}

  get turning(): boolean { return this.turn !== null; }

  draw(view: PassportView, page: number): void {
    this.cancelTurn();
    this.view = view;
    const count = pageCount(view);
    this.setPage(Math.max(0, Math.min(page, count - 1)));
    this.serial++;
    const dots = Array.from({ length: count }, (_, index) =>
      `<button type="button" data-action="passport-page-dot" data-page-index="${index}" aria-label="第 ${index + 1} 页：` +
      `${index === 0 ? '身份资料页' : '成长印记页 ' + index}"${index === this.page ? ' aria-current="page"' : ''}><span aria-hidden="true"></span></button>`).join('');
    this.host.innerHTML = `<article class="growth-passport-book" data-page="${this.page}">` +
      `<article class="profile-passport-document" tabindex="0" role="group" data-passport-page="${this.page}" ` +
      `aria-keyshortcuts="Enter Space" aria-label="${this.label(this.page)}">${band(view)}<div class="growth-passport-spread">` +
      `<div class="growth-passport-current">${this.content(this.page, 'current')}</div>` +
      '<div class="growth-passport-underlay" aria-hidden="true" hidden></div><div class="growth-passport-shadow" aria-hidden="true" hidden></div>' +
      '</div><div class="growth-passport-flip-layer" aria-hidden="true" hidden></div></article></article>' +
      `<nav class="growth-passport-pagination" aria-label="成长护照页码">${dots}</nav>`;
    this.resize();
  }

  /** 按当前宽度重新排印章。 */
  resize(): void {
    if (this.turn) return;
    const { borderTopWidth, borderBottomWidth } = getComputedStyle(this.part('.profile-passport-document'));
    const borders = (parseFloat(borderTopWidth) || 0) + (parseFloat(borderBottomWidth) || 0);
    const height = Math.max(0, sheetHeight - borders - (this.page === 0 ? bandHeight : 0));
    this.part('.growth-passport-book').style.setProperty('--passport-sheet-height', height + 'px');
    const spread = this.part('.growth-passport-spread');
    spread.style.height = height + 'px';
    if (spread.clientWidth) positionStamps(this.host.querySelector('.growth-passport-current .passport-stamp-canvas'));
  }

  advance(): void {
    this.turnTo((this.page + 1) % pageCount(this.view));
  }

  turnTo(page: number): void {
    if (this.turn || page === this.page || page < 0 || page >= pageCount(this.view)) return;
    this.animate(this.begin(page));
  }

  /** 取消正在进行的翻页，回到翻之前的那一页。 */
  cancelTurn(): void {
    if (this.turn) this.finish(this.turn, false);
  }

  private part(selector: string): HTMLElement { return this.host.querySelector<HTMLElement>(selector)!; }
  private content(page: number, layer: string): string { return pageContent(this.view, page, this.serial + '-' + layer); }
  private label(page: number): string { return `猫咪护照，第 ${page + 1} 页，共 ${pageCount(this.view)} 页。按 Enter 或空格翻页`; }

  private setPage(page: number): void {
    this.page = page;
    this.onPageChange(page);
  }

  private showIndicator(page: number): void {
    this.part('.growth-passport-book').dataset.page = String(page);
    this.part('.profile-passport-document').setAttribute('aria-label', this.label(page));
    this.host.querySelectorAll('.growth-passport-pagination button').forEach((dot, index) => {
      if (index === page) dot.setAttribute('aria-current', 'page');
      else dot.removeAttribute('aria-current');
    });
  }

  private begin(to: number): Turn {
    const from = this.page;
    const current = this.part('.growth-passport-current');
    const underlay = this.part('.growth-passport-underlay');
    const shadow = this.part('.growth-passport-shadow');
    const layer = this.part('.growth-passport-flip-layer');
    const paper = this.part('.profile-passport-document');
    const height = (parseFloat(this.part('.growth-passport-book').style.getPropertyValue('--passport-sheet-height')) || 0) +
      (from === 0 ? bandHeight : 0) + 'px';
    const side = (page: number, name: string) => turningPage(this.view, page, this.serial + '-' + name);
    this.serial++;

    underlay.innerHTML = side(to, 'underlay');
    underlay.style.top = from === 0 ? -bandHeight + 'px' : '0px';
    underlay.style.height = height;
    underlay.style.bottom = 'auto';
    underlay.hidden = false;
    positionStamps(underlay.querySelector('.passport-stamp-canvas'));
    shadow.hidden = false;
    shadow.classList.add('is-active');
    layer.innerHTML = '<div class="growth-passport-flip-sheet">' +
      `<div class="growth-passport-flip-face growth-passport-flip-front">${side(from, 'front')}</div>` +
      `<div class="growth-passport-flip-face growth-passport-flip-back">${side(to, 'back')}</div></div>`;
    layer.style.height = height;
    layer.hidden = false;
    copyStampLayout(current, layer.querySelector('.growth-passport-flip-front')!);
    copyStampLayout(underlay, layer.querySelector('.growth-passport-flip-back')!);
    paper.classList.add('is-turning');
    if (to === 0) paper.classList.add('is-turning-to-identity');
    current.style.visibility = 'hidden';

    this.turn = { from, to, sheet: this.part('.growth-passport-flip-sheet'), progress: 0, timeout: 0, frame: 0, indicatorFrame: 0 };
    this.flip(this.turn, 0);
    return this.turn;
  }

  private flip(turn: Turn, progress: number): void {
    turn.progress = progress;
    turn.sheet.style.transform = `rotateX(${(-180 * progress).toFixed(2)}deg)`;
  }

  private animate(turn: Turn): void {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || typeof window.requestAnimationFrame !== 'function') {
      this.flip(turn, 1);
      this.finish(turn, true);
      return;
    }
    turn.onTransitionEnd = event => {
      if (event.target === turn.sheet && event.propertyName === 'transform') this.finish(turn, true);
    };
    turn.sheet.addEventListener('transitionend', turn.onTransitionEnd);
    turn.sheet.style.transition = `transform ${turnDuration}ms cubic-bezier(0.22, 0.61, 0.36, 1)`;
    turn.sheet.getBoundingClientRect(); // 先让浏览器记下起点，下一帧改终点才有动画
    turn.timeout = window.setTimeout(() => this.finish(turn, true), turnDuration + 120);
    turn.frame = window.requestAnimationFrame(() => {
      turn.frame = 0;
      if (this.turn !== turn) return;
      this.flip(turn, 1);
      turn.indicatorFrame = window.requestAnimationFrame(() => this.followSheet(turn));
    });
  }

  /** 纸翻过一半、正面看不见时，页码圆点跟着换到目标页。 */
  private followSheet(turn: Turn): void {
    turn.indicatorFrame = 0;
    if (this.turn !== turn) return;
    const matrix = /^matrix3d\(([^)]+)\)$/.exec(getComputedStyle(turn.sheet).transform);
    if (matrix && Number(matrix[1]!.split(',')[5]) <= 0) this.showIndicator(turn.to);
    else turn.indicatorFrame = window.requestAnimationFrame(() => this.followSheet(turn));
  }

  private finish(turn: Turn, commit: boolean): void {
    if (this.turn !== turn) return;
    window.clearTimeout(turn.timeout);
    if (turn.frame) window.cancelAnimationFrame(turn.frame);
    if (turn.indicatorFrame) window.cancelAnimationFrame(turn.indicatorFrame);
    if (turn.onTransitionEnd) turn.sheet.removeEventListener('transitionend', turn.onTransitionEnd);
    this.turn = null;
    this.setPage(commit ? turn.to : turn.from);

    const current = this.part('.growth-passport-current');
    if (commit) current.innerHTML = this.content(turn.to, 'current');
    current.style.visibility = '';
    const underlay = this.part('.growth-passport-underlay');
    underlay.hidden = true;
    underlay.innerHTML = '';
    underlay.style.top = underlay.style.height = underlay.style.bottom = '';
    const shadow = this.part('.growth-passport-shadow');
    shadow.classList.remove('is-active');
    shadow.hidden = true;
    const layer = this.part('.growth-passport-flip-layer');
    layer.hidden = true;
    layer.innerHTML = '';
    layer.style.height = '';
    const paper = this.part('.profile-passport-document');
    paper.dataset.passportPage = String(this.page);
    this.showIndicator(this.page);
    this.resize();
    paper.classList.remove('is-turning', 'is-turning-to-identity');
  }
}
