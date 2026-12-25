// 近 30 天健康与护理：用药、营养品和喂食用同一种卡片；护理按项目排成两列。

import { Markup } from '../components/Markup';
import { UiIcon } from '../components/UiIcon';
import { ProductRows } from './ProductRows';
import type { CareProducts, CareProjects, CareView } from './types';

function Head({ icon, label, count, last }: { icon: string; label: string; count: string; last?: string }) {
  return (
    <header className="pref-card-head">
      <span className="analysis-card-icon pref-icon" data-tone="care" aria-hidden="true"><UiIcon name={icon} /></span>
      <span className="pref-cat-name">{label}</span><span className="pref-pill">{count}</span>{last && <span className="pref-summary">{last}</span>}
    </header>
  );
}

function Products({ care }: { care: CareProducts }) {
  return (
    <section className={'pref-card pref-card--care pref-cat-' + care.kind}>
      <Head {...care} /><ProductRows products={care.products} />
    </section>
  );
}

function Projects({ care }: { care: CareProjects }) {
  return (
    <section className="pref-card pref-cat-nursing">
      <Head icon="sparkles" label="护理" count={care.count} />
      <div className="pref-divider" aria-hidden="true" />
      <ul className="care-projects">
        {care.projects.map(({ name, iconHtml, count, last }) => (
          <li key={name}>
            <Markup html={iconHtml} /><span className="care-project-name"><b>{name}</b> <span className="count-figure"><b>{count}</b><small>次</small></span></span>
            <span className="care-project-last">{last}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function CareCards({ care }: { care: CareView }) {
  return (
    <>
      <div className="pref-cards">
        {care.med && <Products care={care.med} />}
        {care.nursing && <Projects care={care.nursing} />}
        {care.supp && <Products care={care.supp} />}
      </div>
      {care.none && <p className="care-none">{care.none}暂无记录</p>}
    </>
  );
}
