// 录入 / 编辑商品的整页表单（docs/design/stock-form.md）。
// 输入框和下拉框不写 onChange：表单统一监听浏览器自己的 input / change 事件，读出所有内容后立即重画，
// 自动填入和系统日期选择也能收到。勾选框例外，React 在点击时就要知道新的状态。

import { useLayoutEffect, useRef, type CSSProperties, type RefObject } from 'react';
import { Markup } from '../components/Markup';
import { UiIcon } from '../components/UiIcon';
import { cx } from '../cx';
import { StockBar } from '../pantry/parts';
import { DeleteRow } from '../profile/parts';
import { Dates, Opening } from './Dates';
import { More } from './More';
import { Product } from './Product';
import { Quantity, UsageConfig } from './Quantity';
import { Icon } from './parts';
import type { StockActions, StockCategory, StockFormView, StockShell } from './types';

function Heading({ view, tag }: { view: StockFormView; tag: RefObject<HTMLElement | null> }) {
  const { heading, mode } = view;
  return (
    <header className="page-header page-hero-card page-hero-header hang-tag form-hang-tag" ref={tag}>
      <div className="page-header__copy page-hero-copy form-tag-create">
        <h2 id="modalTitle" className="page-title">{mode === 'add' ? '录入商品' : mode === 'edit' ? '编辑商品' : '同款复购入库（新建批次）'}</h2>
        <p className="daily-support">带 * 的是必填，填完即可保存</p>
      </div>
      <div id="stockEditHead" className={cx('stock-edit-head form-tag-edit', mode !== 'edit' && 'hidden-view')}>
        <div className="page-header__copy page-hero-copy stock-edit-copy">
          <p id="stockEditName" className="page-title" title={heading.name}>{heading.name}</p>
          <p id="stockEditMeta" className="daily-support">{heading.meta}</p>
        </div>
        <div id="stockEditStock" className="stock-edit-stock" aria-label="库存概况">{heading.stock && <StockBar view={heading.stock} />}</div>
      </div>
      <span className="page-hero-cat form-tag-create" aria-hidden="true">
        <svg viewBox="0 0 100 70" xmlns="http://www.w3.org/2000/svg">
          <use href="#header-cat-face" />
          <rect x="18" y="56" width="66" height="13" rx="2" fill="#E9C69D" stroke="#C99569" strokeWidth="1.3" />
          <path d="M18 59H84M51 59V69" fill="none" stroke="#C99569" strokeWidth="1.3" />
          <rect x="43" y="61" width="16" height="5" rx="1.5" fill="#F9E5CA" />
          <use href="#header-cat-paws" />
        </svg>
      </span>
    </header>
  );
}

/** 滚动到能看见的位置；尊重「减少动态效果」。 */
function scrollToField(element: Element, smooth: boolean): void {
  const calm = !smooth || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  element.scrollIntoView?.({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
}

function Progress({ view }: { view: StockFormView }) {
  const { done, total, dateMissing } = view.progress;
  return (
    <div className="stock-form-progress">
      <div id="stockFormProgressTrack" className="stock-form-progress-track" style={{ '--progress': done / total } as CSSProperties}>
        <progress id="requiredProgress" max={total} value={done} aria-label="必填项目进度" />
        <span className="stock-form-progress-paw" aria-hidden="true" />
      </div>
      <span id="requiredProgressText" className={cx(done === total && 'is-complete')}>{`必填 ${done}/${total}`}</span>
      <button id="stockDateMissing" type="button" className={cx('stock-form-link', !dateMissing && 'hidden-view')} onClick={() => {
        scrollToField(document.getElementById('stockFormDates')!, false);
        document.getElementById(view.dates.mode === 'expiry' ? 'fieldExpDate' : 'fieldProdDate')!.focus({ preventScroll: true });
      }}>日期尚未填写，前往填写</button>
    </div>
  );
}

/** 横向滑动的分类；两边还有内容时渐隐，选中的滚到中间。 */
function Categories({ view, onSelect }: { view: StockFormView; onSelect(category: StockCategory): void }) {
  const strip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { syncCategories(strip.current!); }, [view.category]);
  return (
    <div>
      <div className="stock-form-category-strip">
        <div id="modalCatSelector" className="stock-form-chips no-scrollbar" aria-label="商品分类，可横向滑动" ref={strip} onScroll={() => syncFade(strip.current!)}>
          {view.categories.map(({ id, label, iconHtml }) => (
            <button key={id} type="button" data-form-cat={id} className={cx('category-chip', id === view.category && 'active')} onClick={() => onSelect(id)}>
              <span data-category-icon={id}><Markup html={iconHtml} /></span>{' ' + label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
function syncFade(strip: HTMLElement): void {
  const { scrollLeft, scrollWidth, clientWidth, parentElement } = strip;
  parentElement!.classList.toggle('has-before', scrollLeft > 1);
  parentElement!.classList.toggle('has-more', scrollWidth - clientWidth - scrollLeft > 1);
}
/** 表单刚显示出来时也要调用一次：隐藏时量不到宽度。 */
export function syncCategories(strip: HTMLElement): void {
  const selected = strip.querySelector<HTMLElement>('.active')!;
  const left = selected.getBoundingClientRect().left - strip.getBoundingClientRect().left + strip.scrollLeft;
  strip.scrollLeft = Math.max(0, Math.min(left + selected.offsetWidth / 2 - strip.clientWidth / 2, strip.scrollWidth - strip.clientWidth));
  syncFade(strip);
}

function Footer({ view }: { view: StockFormView }) {
  const { missing } = view.progress;
  const goToFirst = () => {
    const target = document.getElementById(missing[0]!.target);
    if (!target) return;
    const more = target.closest('details');
    if (more) more.open = true;
    scrollToField(target.closest('.ios-date-wrap, .stock-form-combo, .stock-form-suffix') ?? target, true);
    target.focus({ preventScroll: true });
  };
  return (
    <div className={cx('stock-form-footer', missing.length > 0 && 'is-incomplete')}>
      <div id="stockFormMissing" className={cx('stock-form-missing', !missing.length && 'hidden-view')} role="status">
        <span className="stock-form-missing-dot" aria-hidden="true" />
        <span className="stock-form-missing-text">{'还差 '}<span id="stockFormMissingCount">{missing.length}</span>{' 项：'}<b id="stockFormMissingList">{missing.map(field => field.label).join('\u00a0· ')}</b></span>
        <button id="stockFormMissingGo" type="button" className="stock-form-missing-go" onClick={goToFirst}>去填写 ›</button>
      </div>
      <button id="saveItemBtn" type="submit" className="ios-btn ios-btn-primary" disabled={view.photos.pending}>{view.saveLabel}</button>
    </div>
  );
}

export function StockForm({ view, actions, shell }: { view: StockFormView; actions: StockActions; shell: StockShell }) {
  const { values, mode } = view, supplies = view.category === 'supplies', editing = mode === 'edit';
  const form = useRef<HTMLFormElement>(null), sheet = useRef<HTMLDivElement>(null), tag = useRef<HTMLElement>(null), float = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const element = form.current!;
    const idOf = (event: Event) => (event.target as Element).id;
    // 下拉框接着会发 change，照片选择框另外处理
    element.addEventListener('input', event => { if (!(event.target as Element).matches('select, [type=file]')) actions.input(idOf(event)); });
    element.addEventListener('change', event => { if (!(event.target as Element).matches('[type=file]')) actions.change(idOf(event)); });
    shell.mountFloatBack({ button: float.current!, tag: tag.current!, root: sheet.current!, onBack: actions.back });
  }, []);
  const dates = <Dates view={view.dates} values={values} actions={actions} shell={shell} />;
  return (
    <div className="modal-sheet stock-form-sheet" data-cat={view.category} data-form-mode={mode} ref={sheet}>
      <button id="itemFloatBack" type="button" className="form-float-back" aria-label="返回库存" aria-hidden="true" tabIndex={-1} ref={float}><UiIcon name="chevron-left" size={20} /></button>
      <div className="form-page-bar">
        <button id="closeItemModalBtn" type="button" className="back-pill" aria-label="返回库存" onClick={actions.back}><UiIcon name="chevron-left" /><span>返回库存</span></button>
      </div>
      <Heading view={view} tag={tag} />
      <Progress view={view} />
      <form id="itemForm" noValidate ref={form} className={cx(supplies && 'stock-form-supplies', view.attempted && 'validation-attempted')} onSubmit={event => {
        event.preventDefault();
        actions.save();
      }}>
        <div className="stock-form-body" onClickCapture={event => { if ((event.target as Element).closest('button')) actions.pressed(); }}>
          <input type="hidden" id="fieldId" value={view.itemId} /><input type="hidden" id="fieldIsRestockMode" value={mode === 'restock' ? '1' : ''} />
          <Categories view={view} onSelect={actions.selectCategory} />
          <Product view={view} actions={actions} shell={shell} />
          <Quantity view={view} actions={actions} />
          <UsageConfig view={view.usageConfig} values={values} countAbove={Boolean(view.weight.pieces)} />
          {!supplies && dates}
          <Opening view={view.opening} values={values} onToggle={() => actions.change('fieldIsOpened')} />
          <More view={view} actions={actions} shell={shell} dates={supplies && dates} />
          <div id="cloneBatchFromEditWrap" className={cx(!editing && 'hidden-view')}>
            <button id="cloneBatchFromEditBtn" type="button" onClick={actions.buyAgain}>
              <svg className="stock-form-clone-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 5V4H6a2 2 0 0 0-2 2v10h1m6-2h6m-3-3v6" />
              </svg>
              <span><span className="stock-form-clone-title">新买了一批同款？</span><span className="stock-form-note">带入资料新建独立批次，保留原批次</span></span>
              <Icon size={13} stroke={2}><path d="m9 6 6 6-6 6" /></Icon>
            </button>
          </div>
          {editing && <DeleteRow action="delete" id={view.itemId} title="删除这批商品" note="删除后不能恢复" onClick={actions.remove} />}
        </div>
        <Footer view={view} />
      </form>
    </div>
  );
}
