// 就医照片大图。左右滑动、方向键或两侧按钮切换。

import type { PhotoViewerView } from './types';

function Stroke({ path, width }: { path: string; width: string }) {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>;
}

export function PhotoViewer({ view, onStep, onClose }: { view: PhotoViewerView; onStep(by: number): void; onClose(): void }) {
  const { photos, index } = view;
  const count = photos.length, position = index + 1 + ' / ' + count;
  return (
    <>
      <div className="medical-photo-viewer-bar">
        <h3 id="medicalPhotoTitle">{count > 1 ? '照片 ' + position : '就医照片'}</h3>
        <button id="closeMedicalPhotoBtn" type="button" aria-label="关闭大图" onClick={onClose}><Stroke path="M18 6 6 18M6 6l12 12" width="1.75" /></button>
      </div>
      <img id="medicalPhotoImage" className="medical-photo-viewer-image" src={photos[index]} alt={count ? '就医照片 ' + position : '就医照片大图'} />
      <button id="medicalPhotoPrev" className="medical-photo-viewer-nav medical-photo-viewer-nav--prev" type="button" aria-label="上一张" hidden={count < 2} disabled={index === 0} onClick={() => onStep(-1)}><Stroke path="m15 18-6-6 6-6" width="2" /></button>
      <button id="medicalPhotoNext" className="medical-photo-viewer-nav medical-photo-viewer-nav--next" type="button" aria-label="下一张" hidden={count < 2} disabled={index >= count - 1} onClick={() => onStep(1)}><Stroke path="m9 18 6-6-6-6" width="2" /></button>
    </>
  );
}
