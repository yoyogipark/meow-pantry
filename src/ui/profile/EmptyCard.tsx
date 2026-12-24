// 还没有档案时，整张卡都能点。

import { catOutline } from './catOutline';
import { LineIcon } from './LineIcon';

export function EmptyCard({ onCreate }: { onCreate(): void }) {
  return (
    <article className="profile-empty-card ios-card" data-action="profile-create" role="button" tabIndex={0} aria-labelledby="profileEmptyTitle" aria-describedby="profileEmptyDescription"
      onClick={onCreate}
      onKeyDown={event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        onCreate();
      }}>
      <div className="profile-empty-stage" aria-hidden="true">
        <div className="polaroid polaroid--back" aria-hidden="true"><div className="polaroid__picture" /></div>
        <span className="profile-empty-spark profile-empty-spark--star" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m12 2 2.4 7.6L22 12l-7.6 2.4L12 22l-2.4-7.6L2 12l7.6-2.4Z" /></svg></span>
        <span className="profile-empty-spark profile-empty-spark--paw" aria-hidden="true"><LineIcon name="paw" size={28} /></span>
        <span className="profile-empty-spark profile-empty-spark--dot" aria-hidden="true" />
        <div className="polaroid polaroid--front" aria-hidden="true">
          <div className="polaroid__picture">
            <svg className="profile-empty-cat-outline" viewBox="0 0 80 80" aria-hidden="true" dangerouslySetInnerHTML={{ __html: catOutline.face + catOutline.smile }} />
            <span className="profile-photo-add" aria-hidden="true">＋</span>
          </div>
          <p>我的小猫 ♡</p>
        </div>
      </div>
      <div className="profile-empty-copy"><h3 id="profileEmptyTitle">创建第一份猫咪档案</h3><p id="profileEmptyDescription">点击拍立得开始，资料可以慢慢补充</p></div>
    </article>
  );
}
