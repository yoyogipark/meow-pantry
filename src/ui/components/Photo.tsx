// 商品照片。照片本身由 Utils.watchPhotoViews 按 data-photo-id 读取后换上，key 让换照片时用新的 <img>。

export interface Cover { src: string; photoId?: string; category?: string }

export function Photo({ cover, alt = '', id }: { cover: Cover; alt?: string; id?: string }) {
  return <img key={cover.photoId ?? cover.src} id={id} src={cover.src} data-photo-id={cover.photoId} data-photo-category={cover.category} alt={alt} />;
}
