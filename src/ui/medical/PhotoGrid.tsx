// 就医照片的格子：正方形、不显示文件名。图片点开看大图，PDF 在新窗口打开。

import { cx } from '../cx';
import { LineIcon } from '../profile/LineIcon';
import type { PhotosView, PhotoTile } from './types';

function Thumb({ tile, index, onView }: { tile: PhotoTile; index: number; onView(id: string): void }) {
  const label = '查看' + tile.kind + ' ' + (index + 1);
  if (tile.state === 'image') {
    return (
      <button type="button" className="medical-photo-thumb" data-action="medical-photo-view" aria-label={label} title={tile.name} onClick={() => onView(tile.id)}>
        <img src={tile.url} alt="" className="medical-attachment-thumbnail" />
      </button>
    );
  }
  if (tile.state === 'pdf') {
    return <a className="medical-photo-thumb" href={tile.url} target="_blank" rel="noopener noreferrer" aria-label={label} title={tile.name}><LineIcon name="file" size={24} /><span>PDF</span></a>;
  }
  return <span className="medical-photo-thumb">{tile.state === 'loading' ? '核验中' : tile.problem}</span>;
}

export function PhotoGrid({ photos, className, onView, onRemove }:
  { photos: PhotosView; className: string; onView(id: string): void; onRemove?(id: string): void }) {
  return (
    <div className={className} data-medical-attachment-list="">
      {photos.check === 'failed' ? photos.count > 0 && '附件状态无法核验，请稍后重试。' : photos.tiles.map((tile, index) => (
        <div key={tile.id} className={cx('medical-photo-tile', tile.state === 'loading' && 'is-loading', tile.state === 'error' && 'is-error')}>
          <Thumb tile={tile} index={index} onView={onView} />
          {onRemove && (
            <button type="button" className="medical-attachment-remove" data-action="medical-attachment-remove" data-id={tile.id} aria-label={'移除' + tile.kind + ' ' + (index + 1)} onClick={() => onRemove(tile.id)}>
              <LineIcon name="close" size={12} />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
