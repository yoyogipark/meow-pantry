// 「近 30 天喂食」「健康与护理」卡片里的商品行。

import type { PreferenceProduct } from './types';

export function ProductRows({ products }: { products: PreferenceProduct[] }) {
  return products.map(product => [
    <div key={product.key + '-divider'} className="pref-divider" aria-hidden="true" />,
    <div key={product.key} className="pref-row">
      <span className="pref-dot" aria-hidden="true" />
      <span className="pref-name" title={[product.brand, product.name, product.spec].filter(Boolean).join(' · ')}>
        {product.brand && <span className="pref-brand">{product.brand}</span>}
        <strong className="pref-product">{product.name}</strong>
        {product.spec && <span className="pref-spec">{product.spec}</span>}
      </span>
      <span className="pref-count count-figure"><b>{product.count}</b><small>次</small></span>
    </div>
  ]);
}
