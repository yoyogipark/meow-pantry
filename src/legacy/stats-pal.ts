// 整理「适口性档案」要显示的内容。

import { takePage } from '../core/paging';
import { hiddenPager } from '../ui/components/Pager';
import { stockMood } from '../core/cat-mood';
import { parseAttributes } from '../ui/components/Markup';
import type { PalGroup, PalView, RatingGroup, StockLabel, Tier } from '../ui/stats/types';
import type { LegacyApp, RatingRecord } from './globals';

const groups: { key: PalGroup; label: string }[] = [
  { key: 'food', label: '食品' }, { key: 'supp', label: '营养品' }, { key: 'med', label: '药品' }
];
const tiers: Tier[] = ['love', 'ok', 'coax', 'meh'];

export function buildPalView(app: LegacyApp): PalView {
  const { state, Domain, Stats, Utils, CATEGORIES } = app;
  const records = Stats.ratingRecords(Domain.archiveViewItems(state.items), true);
  const active = groups.find(group => group.key === state.statsPalGroup) ?? groups[0]!;
  if (state.statsTierTab !== 'all' && !tiers.includes(state.statsTierTab as Tier)) state.statsTierTab = 'all';
  const tier = state.statsTierTab === 'all' ? null : state.statsTierTab as Tier;

  const inGroup = (key: PalGroup) => records.filter(record => (groups.some(group => group.key === record.group) ? record.group : 'food') === key);
  const shown = inGroup(active.key);
  const matched = tier ? shown.filter(record => record.palatability === tier) : shown;

  // 营养品和药品共用这四个评价，但叫法不同。
  const category = Object.entries(CATEGORIES).find(([, info]) => info.group === active.key)?.[0] ?? 'dry';
  const tierViews = tiers.map(key => {
    const badge = app.getPalatabilityBadgeInfo({ category, palatability: key })!;
    return {
      key, label: badge.label, emoji: badge.emoji || app.getPalatabilityEmoji(key), active: key === tier,
      count: shown.filter(record => record.palatability === key).length
    };
  });
  const filter = tierViews.find(view => view.active);

  return {
    total: '已评 ' + Utils.formatQuantity(records.length, '条'),
    groups: groups.map(group => {
      const count = inGroup(group.key).length;
      return { ...group, count: Utils.formatNumber(count), active: group === active, empty: !count };
    }),
    tiers: tierViews,
    distributionLabel: active.label + '评价分布：' + tierViews.filter(view => view.count)
      .map(view => `${view.label} ${Utils.formatQuantity(view.count, '条')}`).join('，'),
    filter: filter ? { tier: filter.key, label: filter.label, summary: `当前筛选：${filter.label}，共 ${Utils.formatQuantity(matched.length, '条')}` } : null,
    reviewCount: Utils.formatNumber(matched.length) + ' 条',
    ...currentPage(app, matched),
    empty: matched.length ? null : {
      message: filter ? `还没有「${filter.label}」的记录` : `还没有${active.label}评价记录`,
      emoji: filter?.emoji ?? (active.key === 'food' ? app.getPalatabilityEmoji('ok') : ''),
      iconHtml: Utils.getCategoryIcon(active.key, 20)
    }
  };
}

function currentPage(app: LegacyApp, matched: RatingRecord[]): Pick<PalView, 'records' | 'pager'> {
  const { state, Utils } = app;
  if (!matched.length) return { records: [], pager: { ...hiddenPager, total: '' } };
  const all = app.Stats.groupRatingRecords(matched, tiers), { rows, ...info } = takePage(all, state.tierPage, Number(state.tierPageSize));
  state.tierPage = info.page;
  return { records: rows.map(group => ratingGroup(app, group)), pager: { ...info, hidden: info.pages === 1, total: '共 ' + Utils.formatQuantity(all.length, '个商品') } };
}

function ratingGroup(app: LegacyApp, group: ReturnType<LegacyApp['Stats']['groupRatingRecords']>[number]): RatingGroup {
  const { Utils, state } = app;
  const { latest, batches } = group;
  const multiple = batches.length > 1;
  const emoji = (record: RatingRecord) => record.badge.emoji || app.getPalatabilityEmoji(record.badge.key);
  const stock = (quantity: number, unit: string, record: RatingRecord): StockLabel => quantity > 0
    ? { mood: stockMood(quantity, unit), text: '在库 ' + Utils.formatQuantity(quantity, unit), empty: false }
    : { mood: 'sad', text: record.rep.discardedCount ? '已核销/断货' : '暂无库存', empty: true };
  const cover = parseAttributes(Utils.photoAttributes(app.getItemCoverSrc(latest.rep), latest.rep));
  const title = latest.name + (latest.flavor ? ' · ' + latest.flavor.name : '');
  return {
    key: group.key,
    restockId: latest.rep.id,
    title,
    fullTitle: title + (latest.spec ? ` (${latest.spec})` : ''),
    brand: latest.brand,
    cover: { src: cover.src ?? '', photoId: cover['data-photo-id'], category: cover['data-photo-category'] },
    emoji: emoji(latest),
    emojiLabel: latest.badge.label,
    previousEmoji: group.changed && group.previous ? emoji(group.previous) : '',
    stock: stock(group.inStockQty, latest.unit, latest),
    inStock: group.inStockQty > 0,
    batchLabel: latest.batchLabel,
    changed: group.changed,
    expanded: multiple && Boolean(state.palExpandedGroups?.has(group.key)),
    batches: multiple ? batches.map(record => ({
      number: record.batchNo,
      emoji: emoji(record),
      emojiLabel: record.badge.label,
      trend: record.trend,
      inStock: record.inStockQty > 0,
      stock: stock(record.inStockQty, record.unit, record),
      produced: Utils.normalizeDateStr(record.rep.prodDate),
      expires: Utils.normalizeDateStr(record.rep.expDate),
      expiryTone: expiryTone(app, record)
    })) : []
  };
}

/** 临期和过期的判断和库存页相同；已经没有库存的批次不提示。 */
function expiryTone({ Domain, Utils, state }: LegacyApp, record: RatingRecord): '' | 'is-soon' | 'is-expired' {
  if (!Utils.normalizeDateStr(record.rep.expDate) || record.inStockQty <= 0) return '';
  const { expDays, status } = Domain.evaluateItem(record.rep);
  if (expDays === null) return '';
  if (expDays < 0) return 'is-expired';
  return status === 'expiring' && expDays <= (Number(state.settings.warnDays) || 60) ? 'is-soon' : '';
}
