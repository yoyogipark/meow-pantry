// 「商品信息」：照片、品牌、品名、类型和净含量。

import { useRef } from 'react';
import { Photo } from '../components/Photo';
import { cx } from '../cx';
import { LabeledPicks, QuickPicks, Required, Segments, Select } from './parts';
import type { StockActions, StockFormView, StockShell } from './types';

function Photos({ view, actions }: { view: StockFormView['photos']; actions: StockActions }) {
  const files = useRef<HTMLInputElement>(null);
  const { list, max, pending } = view, full = list.length >= max;
  const add = (
    <button id="pickPhotoBtn" type="button" className="stock-photo-add" disabled={pending || full} onClick={() => files.current!.click()}>
      <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 8.5h3l1.6-2.5h6.8L17 8.5h3v10.5H4z" /><circle cx="12" cy="13.3" r="3.3" />
      </svg>
      <span className="stock-photo-add-row">拍照</span><span className="stock-photo-add-tile"><span aria-hidden="true">+</span>添加</span>
    </button>
  );
  return (
    <>
      <div className={cx('stock-form-photo', list.length > 0 && 'has-photos')}>
        <Photo id="formPhotoPreview" cover={view.cover} alt="商品配图预览" />
        <div className="stock-form-photo-copy">
          <div className="stock-form-photo-title">
            {'包装实拍 '}<span className="stock-form-photo-optional">选填<span className="stock-form-photo-sep"> · </span></span>
            <span className="stock-form-photo-count">
              <span id="formPhotoFull" className={cx(!full && 'hidden-view')}>拍满啦 · </span><span id="formPhotoCount" aria-label="照片张数">{list.length + '/' + max}</span>
            </span>
          </div>
          <div id="photoCompressHint" role="status">{pending ? '正在压缩照片，请稍候…' : list.length ? '首张为封面 · 点击缩略图可更换' : '使用默认插画'}</div>
        </div>
        {!list.length && add}
      </div>
      <div className={cx('stock-photo-strip', full && 'is-full')} aria-label="商品照片，点击缩略图设为封面，可横向滑动">
        <div id="formPhotoThumbs" className="stock-photo-thumbs">
          {list.map((photo, index) => (
            <div key={index} className={cx('stock-photo-thumb', index === 0 && 'is-cover')}>
              <button type="button" data-photo-cover={index} aria-label={index === 0 ? '当前封面，第 1 张照片' : `将第 ${index + 1} 张照片设为封面`} aria-pressed={index === 0}
                disabled={pending} onClick={() => actions.coverPhoto(index)}>
                <Photo cover={photo} alt={'商品照片 ' + (index + 1)} />{index === 0 && <span className="stock-photo-cover-label">封面</span>}
              </button>
              <button type="button" className="stock-photo-remove" data-photo-remove={index} aria-label={`删除第 ${index + 1} 张照片`} disabled={pending}
                onClick={() => actions.removePhoto(index)}>✕</button>
            </div>
          ))}
        </div>
        {list.length > 0 && add}
      </div>
      <input id="fieldPhotoInput" type="file" accept="image/*" multiple className="hidden-view" ref={files} onChange={event => {
        const chosen = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = ''; // 再选同一张也能收到
        actions.addPhotos(chosen);
      }} />
      <p className="stock-form-note">最多 6 张；新照片将压缩后保存在本机。</p>
    </>
  );
}

export function Product({ view, actions, shell }: { view: StockFormView; actions: StockActions; shell: StockShell }) {
  const { values, subtype, weight } = view, wet = view.category === 'can', custom = values.subtype === '__custom__';
  return (
    <section className="stock-form-section" aria-labelledby="stockSectionInfoTitle">
      <div className="stock-form-card-head">
        <h3 id="stockSectionInfoTitle" className="stock-form-section-title">商品信息</h3>
        <span id="stockFormCategoryNote" className={cx('stock-form-card-aside', wet && 'hidden-view')}>{view.categoryNote}</span>
        <Segments id="stockUsageMode" className={cx('seg--s', !wet && 'hidden-view')} label="湿粮用途" attribute="data-stock-usage" data={{ 'data-usage': view.usage }} value={view.usage}
          options={[{ value: 'main', label: '主食' }, { value: 'snack', label: '零食' }]} onSelect={actions.selectUsage} />
      </div>
      <Photos view={view.photos} actions={actions} />

      <div>
        <label htmlFor="fieldBrand">{'品牌 '}<Required /></label>
        <input id="fieldBrand" type="text" required placeholder="例如：渴望 Orijen / 巅峰 Ziwi / 红狗 / 大宠爱" className="ios-input" value={values.brand} />
        <QuickPicks id="quickBrandChips" label="品牌快捷选择，可横向滑动" attribute="brand" values={view.brands} current={values.brand.trim()} shell={shell} onPick={actions.pickBrand} />
      </div>

      <div>
        <label htmlFor="fieldName"><span id="stockFormNameLabel">{view.nameLabel}</span> <Required /></label>
        <input id="fieldName" type="text" required placeholder={view.namePlaceholder} className="ios-input" aria-describedby="stockNameSpecHint" value={values.name} />
        <p id="stockNameSpecHint" className={cx('stock-form-note', !view.nameHasSpec && 'hidden-view')} role="status">品名含规格时，请核对下方净含量；建议将规格单独填写。</p>
      </div>

      <div id="itemPackageWeight" className="stock-form-grid stock-form-two">
        <div id="itemSubtypeWrap" className={cx(subtype.hidden && 'hidden-view')}>
          <label htmlFor="fieldSubtype"><span id="itemSubtypeLabel">{subtype.label}</span>{subtype.required && <>{' '}<Required /></>}</label>
          <Select id="fieldSubtype" value={values.subtype} choices={subtype.choices} required={subtype.required} />
        </div>
        <div id="customSubtypeField" className={cx(!custom && 'hidden-view')}>
          <label htmlFor="fieldSubtypeCustom">{subtype.customLabel + ' '}<Required /></label>
          <input id="fieldSubtypeCustom" className="ios-input" type="text" maxLength={60} placeholder="例如：滴耳液" disabled={!custom} value={values.customSubtype} />
        </div>
        {weight.pieces && (
          <div>
            <label htmlFor="fieldUsagePerItem">{weight.pieces.label}</label>
            <div className="field-box stock-form-suffix stock-form-spec-input">
              <input id="fieldUsagePerItem" className="ios-input" type="number" min="0" step="any" inputMode="decimal" placeholder="选填" value={weight.pieces.value} />
              <span aria-hidden="true">{weight.pieces.unit}</span>
            </div>
          </div>
        )}
        <div id="netWeightField" className={cx(weight.pieces && 'hidden-view')}>
          <label htmlFor="fieldNetWeight"><span id="fieldNetWeightLabel">{weight.label}</span> <Required id="netWeightRequired" hidden={!weight.required} /></label>
          <div className="field-box stock-form-suffix stock-form-spec-input">
            <input id="fieldNetWeight" aria-describedby="netWeightUnit" className="ios-input" type="number" min="0" step="any" inputMode="decimal" required={weight.required}
              placeholder={weight.placeholder} value={values.weight} />
            <span id="netWeightUnit" className={cx(!weight.fixedUnit && 'hidden-view')}>{weight.fixedUnit}</span>
            <Select id="fieldNetWeightUnit" className={cx(weight.fixedUnit && 'hidden-view')} label="每份规格单位" value={values.weightUnit} choices={weight.units ?? []} />
          </div>
        </div>
        <LabeledPicks id="stockWeightPresets" labelId="stockWeightPresetLabel" optionsId="stockWeightPresetOptions" label={weight.presets.label} hidden={!weight.presets.choices.length} shell={shell}>
          {weight.presets.choices.map(({ value, label, active }) =>
            <button key={value} type="button" {...{ [weight.presets.byUnit ? 'data-spec-unit' : 'data-preset-weight']: value }} className="choice-chip" aria-pressed={active}
              onClick={() => weight.presets.byUnit ? actions.pickWeightUnit(value) : actions.pickWeight(value)}>{label}</button>)}
        </LabeledPicks>
      </div>
    </section>
  );
}
