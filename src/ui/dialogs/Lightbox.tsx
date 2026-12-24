// 商品照片大图：左右滑动、方向键或下面的圆点切换。

import { Fragment, useLayoutEffect, useRef } from 'react';
import { Photo } from '../components/Photo';
import { cx } from '../cx';
import type { LightboxView } from './types';

export function Lightbox({ view, onShow, onClose }: { view: LightboxView; onShow(index: number): void; onClose(): void }) {
  const { photos, index, name } = view, count = photos.length, single = count < 2;
  const gallery = useRef<HTMLDivElement>(null);
  const current = () => { const { scrollLeft, clientWidth } = gallery.current!; return Math.round(scrollLeft / clientWidth); };
  const goTo = (target: number) => gallery.current!.scrollTo({ left: Math.max(0, Math.min(count - 1, target)) * gallery.current!.clientWidth, behavior: 'smooth' });
  useLayoutEffect(() => { gallery.current!.scrollLeft = 0; }, [view.key]);
  return (
    <div className="ios-card lightbox-card">
      <div className="lightbox-head">
        <h3 id="lightboxTitle" className="lightbox-title">{view.brand && <span className="lightbox-brand">{view.brand}</span>}<span>{name}</span></h3>
        <button id="closeLightboxBtn" type="button" aria-label="关闭大图" className="icon-btn icon-btn--lg" onClick={onClose}>✕</button>
      </div>
      <div id="lightboxGallery" className="lightbox-gallery" role="region" aria-label="商品照片，可左右滑动或使用左右方向键" tabIndex={0} ref={gallery}
        onScroll={() => { if (gallery.current!.clientWidth && count) onShow(Math.max(0, Math.min(count - 1, current()))); }}
        onKeyDown={event => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          event.preventDefault();
          goTo(current() + (event.key === 'ArrowRight' ? 1 : -1));
        }}>
        {photos.map((photo, at) => (
          <div key={view.key + ':' + at} className="lightbox-slide" role="group" aria-label={`第 ${at + 1} 张，共 ${count} 张`}><Photo cover={photo} alt={`${name}，照片 ${at + 1}`} /></div>
        ))}
      </div>
      <div id="lightboxDots" className={cx('lightbox-dots', single && 'hidden-view')} aria-label="选择照片">
        {photos.map((_, at) => <button key={at} type="button" data-photo-index={at} aria-label={`查看第 ${at + 1} 张照片`} aria-current={at === index} onClick={() => goTo(at)}><span /></button>)}
      </div>
      <p id="lightboxPosition" className={cx('lightbox-position', single && 'hidden-view')} role="status" aria-live="polite">{count > 0 && `${index + 1} / ${count}`}</p>
      <div id="lightboxMeta" className="lightbox-meta">
        {view.dates.map((text, at) => <Fragment key={text}>{at > 0 && ' ｜ '}<span>{text}</span></Fragment>)}
        {view.channel && <div>{view.channel}</div>}
      </div>
    </div>
  );
}
