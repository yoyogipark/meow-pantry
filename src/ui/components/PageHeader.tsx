// 页面顶部的吊牌卡：标题、一行说明，右边是趴着的猫（DESIGN-SYSTEM.md §13）。

export function PageHeader({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <header className="page-header page-hero-card page-hero-header hang-tag">
      <div className="page-header__copy page-hero-copy">
        <h2 className="page-title">{title}</h2>
        <p className="daily-support">{subtitle}</p>
      </div>
      <span className="page-hero-cat" aria-hidden="true">
        <svg viewBox="0 0 100 70" xmlns="http://www.w3.org/2000/svg">
          <use href="#header-cat-face" />
          <path d="M51 53L63 57V62Q63 68 51 69Q39 68 39 62V57Z" fill="#F9E5CA" stroke="#C99569" strokeWidth="1.3" strokeLinejoin="round" />
          <path d="M46 61L50 65L57 58" fill="none" stroke="#B78053" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
          <use href="#header-cat-paws" />
        </svg>
      </span>
    </header>
  );
}
