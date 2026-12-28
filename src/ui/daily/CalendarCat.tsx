/** 吊牌卡右边、拿着小日历的猫：顶边是这一页竖条的金色，红格子是今天。脸和爪子的图形在 index.html。 */
export function CalendarCat() {
  return (
    <span className="page-hero-cat" aria-hidden="true">
      <svg viewBox="0 0 100 70" xmlns="http://www.w3.org/2000/svg">
        <use href="#header-cat-face" />
        <rect x="36" y="57.3" width="30" height="11.9" rx="2" fill="#F9E5CA" />
        <path d="M36 61v-1.7a2 2 0 0 1 2-2h26a2 2 0 0 1 2 2V61z" fill="#E3B04B" />
        <rect x="36" y="57.3" width="30" height="11.9" rx="2" fill="none" stroke="#C99569" strokeWidth="1.3" />
        <path d="M44.6 63.4h1.6m4 0h1.6m4 0h1.6M44.6 66.7h1.6m9.6 0h1.6" stroke="#E3C49C" strokeWidth="2.2" strokeLinecap="round" />
        <path d="M50.2 66.7h1.6" stroke="#D9785F" strokeWidth="2.2" strokeLinecap="round" />
        <use href="#header-cat-paws" />
      </svg>
    </span>
  );
}
