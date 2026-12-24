/** 猫头冰箱贴：贴在便签（.note）顶部正中，颜色由 --cat-head 决定（DESIGN-SYSTEM.md §20.1）。 */
export function CatMagnet() {
  return (
    <svg className="cat-magnet" viewBox="0 0 30 24" width="26" height="21" aria-hidden="true" focusable="false">
      <path className="cat-magnet-body" d="M3 1l7 4.5h10L27 1l2 13.5c.5 5-5 8.5-14 8.5S.5 19.5 1 14.5z" />
      <ellipse className="cat-magnet-shine" cx="8" cy="9" rx="3.4" ry="2.2" transform="rotate(-28 8 9)" />
      <circle className="cat-magnet-eye" cx="10.5" cy="14" r="1.4" /><circle className="cat-magnet-eye" cx="19.5" cy="14" r="1.4" />
      <path className="cat-magnet-mouth" d="M13.4 17.4q1.6 1.5 3.2 0" />
    </svg>
  );
}
