// 商品照片。照片本身由 Utils.watchPhotoViews 按 data-photo-id 读取后换上，key 让换照片时用新的 <img>。

export interface Cover { src: string; photoId?: string; category?: string }

/** instant：已经解码过的照片和文字同一帧画出来，不先空一下。 */
export function Photo({ cover, alt = '', id, instant }: { cover: Cover; alt?: string; id?: string; instant?: boolean }) {
  return <img key={cover.photoId ?? cover.src} id={id} src={cover.src} data-photo-id={cover.photoId} data-photo-category={cover.category} alt={alt} decoding={instant ? 'sync' : undefined} />;
}
