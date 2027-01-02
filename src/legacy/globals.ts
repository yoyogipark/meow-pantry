// 旧代码（js/*.js）都挂在 window.MeowPantry 上。新代码只通过这个目录接触它，
// 旧模块换完一个，就从这里删掉一段。这里只声明新代码用到的部分。

import type { Progress, ProgressKind } from '../core/restore-progress';
import type { Tier } from '../ui/pantry/types';
import type { ConfirmFact } from '../ui/dialogs/types';
import type { FormShell } from '../ui/profile/types';
import type { Portion, PortionItem } from './feed-portion';
import type { BatchStock, CategoryForecast, FoodCategory, ForecastFlavor, ForecastItem } from '../core/forecast';

interface LegacyUtils {
  diffDaysFromToday(date: string | undefined, today: string): number | null;
  openShelfDaysRemaining(openedDate: string | undefined, limit: number | undefined, today?: string): number | null;
  countsAsMeal(item: ForecastItem): boolean;
  getLocalTodayStr(): string;
  /** 护理和提醒用的「今天」。 */
  getTodayStr(): string;
  /** 喂食用的「今天」：凌晨算前一天。 */
  getFeedingDate(): string;
  formatDateObj(date: Date): string;
  shiftDaysFromDate(date: string, days: number): string;
  getWeekdayName(date: string): string;
  formatMealSlot(slot: string | undefined): string;
  stockHistoryWords(text: string): string;
  formatStockHistoryNote(action: string, note: string): string;
  formatSentenceDate(date: string): string;
  formatFeedingDate(date: string, reference?: string): string;
  formatRelativeYearDate(date: string | undefined, today: string): string;
  normalizeFeedingDateTime(value: unknown): string;
  normalizeMealSlot(slot: unknown): string;
  mealSlotOptions(): { id: string; label: string; icon: string }[];
  getCurrentMealSlot(): string;
  getMealSlotFromDateTime(time: string): string;
  /** 凌晨 2 点前算前一天。 */
  getFeedingDateFromTime(time: string): string;
  formatFeedingDateTime(time: string): string;
  /** 2026-12-02 18:20 */
  getNowDateTimeStr(): string;
  addShelfLife(date: string, amount: number, unit: 'days'): string;
  /** 「85g」拆成 [全文, '85', 'g', 单位]。 */
  parsePortionSpec(spec: string): RegExpExecArray | null;
  itemPortionSpec(item: { unit_net_weight_g?: unknown }): string;
  /** 旧数据把净含量写在规格里。 */
  legacyUnitWeight(spec: string | undefined, unit: string | undefined): number;
  /** 0.5 写成 1/2。 */
  formatPortionNumber(value: number): string;
  /** 余 5罐 + 2/3罐（约482g） */
  formatStockBalance(item: LegacyItem): string;
  formatNumber(value: number, maxDigits?: number): string;
  /** 例如「剩 12 天」「已过期 3 天」。 */
  formatExpiryCountdown(days: number): string;
  formatQuantity(value: number, unit: string): string;
  formatFileSize(bytes: number): string;
  formatDecimal(value: number, minDigits: number, maxDigits: number): string;
  /** unit 传了就写成「12.00元/罐」。没有价格时为空。 */
  formatMoney(price: unknown, currency: string | undefined, unit?: string): string;
  /** 允许千分位；不是数字就是 null。 */
  parseAmount(value: unknown): number | null;
  formatCurrency(value: unknown, currency: string | undefined, options?: { plain: boolean }): string;
  currencySymbol(currency: string): string;
  /** 2026-12-04 · 周五 */
  formatDateWeekday(date: string): string;
  formatDays(days: number | null): { text: string; tone: 'expired' | 'urgent' | 'warning' | 'fresh' | 'unknown' };
  formatExpiryShort(days: number | null, opening: boolean): string;
  formatMonthLabel(month: string): string;
  /** 没有日期时写 fallback，默认是「—」。 */
  formatListDate(date: string | undefined, fallback?: string): string;
  shortStockHistoryNote(action: string, note: string): string;
  formatItemSpec(item: LogProduct): string;
  normalizeDateStr(date: string | undefined): string;
  round2(value: number): number;
  isSnackCan(item: LegacyItem): boolean;
  /** 照片压缩到合适大小；读不出来时给 null。 */
  compressImageFile(file: File, done: (result: { dataUrl: string; kb: number } | null) => void): void;
  /** 算不出来时为空。 */
  calculateExpiryDate(produced: string, shelf: string, unit: string): string;
  calculateProductionDate(expires: string, shelf: string, unit: string): string;
  openShelfEndDate(openedDate: string, limit: number): string;
  /** 2026年12月2日 */
  formatCnDateText(date: string): string;
  /** 克 → g、毫升 → ml；其他单位原样。只用来显示。 */
  unitLabel(unit: string | undefined): string;
  requiresUnitWeight(category: Category): boolean;
  isPresetEffect(tag: string): boolean;
  getCustomEffects(): { name: string; col: string }[];
  addCustomEffect(name: string, color: string): void;
  removeCustomEffect(name: string): void;
  /** 湿粮零食罐归到「零食」。 */
  pantryCategory(item: LegacyItem): Category;
  formatInventoryItemSpec(item: LegacyItem): string;
  diffDaysBetween(from: string, to: string): number | null;
  /** 「余半罐」；没记录时为空。 */
  formatRemainFractionText(fraction: unknown, unit: string, display?: boolean): string;
  /** 在份量后面加上换算的克数，例如「剩余1/2罐（约43g）」。 */
  computePortionGramLabel(label: string, fraction: number, spec: string): string;
  formatOpeningExpiry(days: number | null): string;
  formatPercent(value: number): string;
  formatPer100gPrice(price: unknown, currency: string | undefined, grams: unknown): string;
  expiryTier(days: number | null, threshold: number): Tier;
  calcConsumeDays(opened: string | undefined, finished: string | undefined): number | null;
  /** 下面几个返回 HTML，用 <Markup> 显示。 */
  getCategoryIcon(category: string, size?: number): string;
  nursingProjectIcon(project: string): string;
  effectBadge(tag: string, options: { count?: string; small?: boolean; selected: boolean }): string;
  effectChip(tag: string, className: string): string;
  /** 返回 <img> 的属性：src="…" data-photo-id="…" data-photo-category="…" */
  photoAttributes(src: string, item: Partial<LogProduct>): string;
  effectInfo(tag: string): { col: string; bg: string; fill: string; extra: string };
  /** 按 state[pageKey] 取出当前页，并直接更新翻页条。 */
}

export type Category = 'dry' | 'can' | 'freeze' | 'treat' | 'supp' | 'med' | 'supplies';
export type CategoryGroup = 'food' | 'supp' | 'med' | 'supplies';

export interface LegacyFlavor extends ForecastFlavor { id: string; name: string; palatability?: string; perPack?: number; spec?: string; revision?: string }

export interface LegacyItem extends ForecastItem {
  id: string;
  category: Category;
  brand: string;
  name: string;
  quantity: number;
  unit?: string;
  price?: number;
  currency?: Currency;
  prodDate?: string;
  subtype?: string;
  spec?: string;
  batchCode?: string;
  location?: string;
  flavors?: LegacyFlavor[] | null;
  eatenCount?: number;
  consumedCount?: number;
  lastQuantity?: number;
  discardedCount?: number;
  manualFeedArchive?: boolean;
  palatability?: string;
  purchasePackaging?: { count: number; size: number; outerUnit: string; seal?: string } | null;
  /** 液体、毫克和日用品按自己的单位填规格。 */
  unit_spec_value?: number | null;
  unit_spec_unit?: string;
  /** 湿粮：正餐还是零食。 */
  usage?: string;
  feedUsageUnit?: string;
  feedUsagePerItem?: number | null;
  /** 块、粒、根、条是用户自己选的，不按品名猜。 */
  feedUnitChosen?: boolean;
  effectTags?: string[];
  /** 旧数据的规格写在备注里。 */
  legacySpecInNotes?: boolean;
  portionRevision?: string;
  /** 归档来自哪一批。 */
  sourceBatchId?: string;
  images?: string[];
  photoIds?: string[];
  imageData?: string;
  image?: string;
  shelfLifeValue?: number;
  shelfLifeUnit?: 'days' | 'months';
  notes?: string;
  finishedDate?: string;
  archivedOpenedDate?: string;
  isSample?: boolean;
  medicationUsageEvents?: { id?: string; date: string; quantity: number; mode?: string; pending?: boolean }[];
}

/** 同款核销过的几批合在一起。 */
export interface ArchiveGroup { groupKey: string; latestItem: LegacyItem; batches: LegacyItem[] }

/** 日用品按以往用量估的情况。 */
export interface SupplyEstimate { key: string; quantity: number; averageCycleDays: number | null; currentUsedDays?: number; latestArrivalDate?: string }

export interface LegacyLog {
  id: string;
  date: string;
  category: Category;
  brand: string;
  name: string;
  itemId: string;
  amount?: string;
  note?: string;
  mealSlot?: string;
  subtype?: string;
  flavorName?: string;
  /** 实际喂食时间，例如 2026-12-02T18:20。 */
  fedAt?: string;
  /** 按勺喂的有几勺；amount 是换算好的克数。 */
  scoops?: number;
  /** 按餐单补上的是 true；补上以后用户改过，或者自己选了哪一罐的是 false。 */
  auto?: boolean;
  /** 旧版本留下的时间。 */
  time?: unknown;
  timestamp?: unknown;
  careProjects?: string[];
  careOther?: string;
  medicationOutcome?: string;
  nextDueDate?: string;
  reminderDays?: number;
  reminderDone?: boolean;
  deductedUnit?: number;
  deductedFrac?: number;
  portionChange?: FeedingChange;
  flavorChange?: FeedingChange;
  consumeHistoryId?: string;
  flavorId?: string;
  flavorPalatability?: string;
  medicationUsageMode?: string;
  careType?: string;
  /** 自制、没有品牌的食物。 */
  unstocked?: boolean;
  /** 记录时商品的规格，商品改了或删了也能换算。 */
  productSpec?: string;
  productUnit?: string;
  productUnitWeightGrams?: number;
  productFeedUsageUnit?: string;
  productFeedUsagePerItem?: number;
}

export interface ItemEvaluation {
  status: 'expired' | 'expiring' | 'empty' | string;
  group?: string;
  expDays: number | null;
  openRemaining: number | null;
  effectiveDays: number;
}

/** 记录对应的商品；商品已删除时就是记录自己。 */
export type LogProduct = (LegacyItem | LegacyLog | { brand?: string; name: string; category: Category }) &
  Partial<Pick<LegacyItem, 'unit' | 'spec' | 'subtype'>> & { unit_net_weight_g?: unknown };

/** 一批库存里到期日不同的一部分（按口味、是否开封分开）。 */
export interface StockEntry {
  item: LegacyItem;
  flavor: LegacyFlavor | null;
  opened: boolean;
  quantity: number;
  evaluation: ItemEvaluation;
}

/** 扣库存的方案：used 是扣几件，after 是扣完开封的一件还剩多少。 */
export interface FeedingPlan {
  error?: string;
  used?: number;
  after?: number;
  /** 用完开着的一件（剩 previous），再从新的一件扣 nextUsed。 */
  rollover?: boolean;
  previous?: number;
  nextUsed?: number;
  /** 一次用掉几件没开封的。 */
  sealedUnits?: number;
}
/** 实际扣了多少；before 用来撤销。 */
export interface FeedingChange { units: number; fraction: number; revision?: string; before?: object }

/** 已经记下来的一条流水。 */
export interface LegacyHistory extends StockEvent { id: string; timestamp?: string; date?: string; beforeQty: number; afterQty: number; unit: string }
/** 要记的一条库存流水。 */
export interface StockEvent {
  action: string;
  itemId: string;
  category: Category;
  brand: string;
  name: string;
  unit?: string;
  deltaText: string;
  beforeQty?: number;
  afterQty?: number;
  note: string;
  /** 不写就是今天。 */
  date?: string;
  isSample?: boolean;
  openingDate?: string;
  supplyEvent?: 'opening_changed' | 'history_dates_changed';
}
type Packaging = NonNullable<LegacyItem['purchasePackaging']>;

export interface LegacyDomain {
  /** 这一天当时的每日喂食量。 */
  feedGramsOn(settings: LegacySettings, date: string): Partial<Record<FoodCategory, number>>;
  /** 改每日喂食量之前调用，返回要存进 pastFeedGrams 的列表。 */
  keepPastFeedGrams(settings: LegacySettings, logs: LegacyLog[]): NonNullable<LegacySettings['pastFeedGrams']>;
  /** 这次份量怎么扣库存；不能扣时 error 说明原因。 */
  planFeedingPortion(item: LegacyItem, flavor: LegacyFlavor | undefined, portion: Portion, options?: { sealedOnly: boolean }): FeedingPlan;
  feedBatchPortion(item: LegacyItem, plan: FeedingPlan, date: string, amount: string, usageMode: string): FeedingChange | null;
  feedFlavor(item: LegacyItem, flavor: LegacyFlavor, fraction: number | undefined, finish: boolean | undefined, date: string, inventoryOnly: boolean, sealedOnly: boolean,
    plan?: FeedingPlan): FeedingChange | null;
  openFlavor(item: LegacyItem, flavor: LegacyFlavor, date: string): boolean;
  /** 整理好、放进记录列表，返回放进去的那一条。 */
  appendFeedingLog(entry: object): LegacyLog;
  updateMedicationUsageMode(itemId: string, historyId: string | undefined, mode: string): void;
  normalizeMedicationOutcome(outcome: string | undefined): string | undefined;
  getSampleItemIds(items: LegacyItem[]): Set<string>;
  /** 补齐、整理成标准的商品记录。 */
  sanitizeItem(raw: object): LegacyItem;
  /** 填得不对时为 null。 */
  validatePackaging(raw: { count: unknown; outerUnit: string; size: unknown; seal?: string }, unit: string): Packaging | null;
  validateFlavors(rows: object[], pack: Packaging, quantity: number, isArchive: boolean): LegacyFlavor[] | null;
  findFlavor(item: LegacyItem, flavorId: string): LegacyFlavor | undefined;
  adjustFlavorStock(item: LegacyItem, flavor: LegacyFlavor, whole: number, percent: number, reason: string): boolean;
  /** 单位能不能直接更正；不能时返回原因。 */
  stockUnitCorrectionError(item: LegacyItem, unit: string, outerUnit?: string): string;
  syncStockUnitCorrection(item: LegacyItem, previousUnit: string): boolean;
  appendStockHistory(event: StockEvent): LegacyHistory | undefined;
  /** 核销几件，返回实际核销的件数。 */
  recordConsumedUnits(item: LegacyItem, quantity: number, date: string, note: string, adjustment: string | null, usageMode: string | undefined): number;
  /** 把记录扣掉的库存退回去；库存后来又变过、退不了时返回 false。 */
  revertConsumedFromLog(log: LegacyLog): boolean;
  discardExpiredStock(item: LegacyItem, flavorId: string, opened: boolean, quantity: number): { error?: string; quantity?: number };
  /** 一件就是一顿，例如一罐、一支。 */
  isSingleServingUnit(item: LegacyItem): boolean;
  createStockArchive(item: LegacyItem, photosKnown: boolean, date: string | undefined, openedDate: string | undefined): LegacyItem | null;
  isFirstStockArchive(item: LegacyItem): boolean;
  /** 归档跟着改名字、规格等。 */
  syncLinkedArchiveForActiveItem(item: LegacyItem, previous: LegacyItem): void;
  preserveArchiveIdentityOnEdit(previous: LegacyItem, edited: LegacyItem): void;
  /** 这一批的照片留着给「撤销核销」用。 */
  isArchiveUndoBatch(item: LegacyItem, items: LegacyItem[], logs: LegacyLog[], history: unknown[]): boolean;
  stockExpiryEntries(item: LegacyItem): StockEntry[];
  evaluateItem(item: LegacyItem): ItemEvaluation;
  hasSharedSeal(item: LegacyItem): boolean;
  archiveViewItems(items: LegacyItem[]): LegacyItem[];
  representsStockBatch(item: LegacyItem): boolean;
  summarizeStockQuantity(items: LegacyItem[]): { pieces: number | null; units: Record<string, { opened: number }> };
  summarizeStockDetailStatuses(items: LegacyItem[]): Record<string, { expiring: number; expired: number }>;
  isStockOpened(item: LegacyItem): boolean;
  /** 罐、袋、盒等能一件件数的单位。 */
  isPackageUnit(unit: string): boolean;
  archiveConsumedQuantity(item: LegacyItem): number;
  /** 旧数据里同一批的几份副本编号相同。 */
  archiveQuantityGroupId(item: LegacyItem): string;
  isFullyRevertedStockArchive(item: LegacyItem): boolean;
  groupEmptyItemsByProduct(items: LegacyItem[]): ArchiveGroup[];
  getLastFedInfoForItem(item: LegacyItem, accepts?: (log: LegacyLog) => boolean): LegacyLog | null;
  getSupplyBatchEstimate(item: LegacyItem, group: SupplyEstimate | undefined): SupplyEstimate & { remainingDays: number | null };
  getSupplyUsageEstimates(items: LegacyItem[], history: unknown[]): {
    key: string; item: LegacyItem; quantity: number; remainingDays: number | null; averageCycleDays: number | null; openedCount: number; sampleCount: number;
  }[];
  resolveLogProduct(log: LegacyLog, forRanking?: boolean): LogProduct;
  getCareType(log: LegacyLog): 'nursing' | 'medication' | '';
  nursingLabel(log: LegacyLog): string;
  /** 零食罐不算正餐。 */
  logCountsAsMeal(log: LegacyLog): boolean;
  getProductGroupKey(item: LogProduct): string;
}

export interface CategoryStats {
  skus: number;
  stockByUnit: Record<string, number>;
  durationByUnit: Record<string, { days: number; quantity: number }>;
}

export interface RatingRecord {
  rep: LegacyItem;
  flavor: LegacyFlavor | null;
  palatability: string;
  badge: { key: string; label: string; emoji?: string };
  group: CategoryGroup;
  brand: string;
  name: string;
  spec: string;
  unit: string;
  inStockQty: number;
  batchLabel: string;
  batchNo: number;
  trend: '' | 'up' | 'down';
}

export interface UniqueProduct {
  key: string;
  category: Category;
  group: CategoryGroup;
  brand: string;
  name: string;
  unit: string;
  inStockQty: number;
  discardedCount: number;
}

export interface LegacyStats {
  computeOverviewMetrics(items: LegacyItem[], logs: LegacyLog[]): {
    groupTotals: Record<CategoryGroup, { cny: number; jpy: number }>;
    catStats: Record<Category, CategoryStats>;
    recent30: Record<'all' | 'food' | 'supp' | 'med' | 'nursing', LegacyLog[]>;
  };
  effectReserve(items: LegacyItem[]): Map<string, { item: LegacyItem; units: Record<string, number>; unknown: boolean }[]>;
  ratingRecords(items: LegacyItem[], includeIndependentArchives: boolean): RatingRecord[];
  groupRatingRecords(records: RatingRecord[], tierOrder: readonly string[]): {
    key: string; batches: RatingRecord[]; latest: RatingRecord; previous: RatingRecord | null; inStockQty: number; changed: boolean;
  }[];
  aggregateUniqueProducts(items: LegacyItem[]): UniqueProduct[];
  // 由新代码提供
  renderStatsView?(): void;
  syncCareExpandability?(): void;
}

export type Currency = 'CNY' | 'JPY';

export interface LegacySettings {
  warnDays: number;
  defaultCurrency: Currency;
  dailyFeedGrams: Record<FoodCategory, number>;
  /** 以前的每日喂食量，用到 until 那天为止；用 Domain.feedGramsOn 读取。 */
  pastFeedGrams?: { until: string; grams: Partial<Record<FoodCategory, number>> }[];
  profileTheme?: string;
  /** 喂食餐单，由 src/core/meal-plan.ts 的 readBook 读取。 */
  mealPlans?: unknown;
  /** 「粮快吃完了」点过「知道了」的种类，由 src/core/restock.ts 的 readSeen 读取。 */
  restockSeen?: unknown;
  pantryStatusHintSeen?: boolean;
  pantryDisplayMode: 'card' | 'compact';
  /** 详细和极简各记各的每页条数。 */
  pantryPageSize: number;
  compactPantryPageSize: number;
  lastBackupDate: string;
  lastCompleteBackupAt: string;
  lastJsonExportAt: string;
  lastLightweightBackupAt: string;
  unsavedChangesCount: number;
}

export interface LegacyCat {
  id: string;
  name: string;
  breed?: string;
  sex?: 'female' | 'male' | 'unknown' | '';
  coatColor?: string;
  birthDate?: string;
  arrivalDate?: string;
  sterilized?: boolean;
  sterilizationDate?: string;
  chipNumber?: string;
  allergies?: string;
  notes?: string;
  insuranceCompany?: string;
  insurancePercent?: number | string;
  insuranceContractNumber?: string;
  insuranceProduct?: string;
  insuranceStartDate?: string;
  insuranceEndDate?: string;
  photoAttachmentId?: string;
  insuranceAttachmentIds?: string[];
  /** 这份档案用到的所有照片。 */
  attachmentIds?: string[];
}

export interface LegacyWeight { id: string; catId: string; date: string; weightKg: number; note?: string; recordedAt?: number }

/** 一次就医。 */
export interface LegacyVisit {
  id: string;
  catId: string;
  revision?: string;
  title: string;
  visitDate: string;
  visitType?: string;
  createdAt?: string | number;
  hospital?: string;
  reason?: string;
  diagnosis?: string;
  examItems?: string;
  examResults?: string;
  treatment?: string;
  prescriptions?: string;
  advice?: string;
  notes?: string;
  weightKg?: number | null;
  /** 从这次就医同步出去的体重记录。 */
  weightRecordId?: string;
  currency?: string;
  totalCost?: number | null;
  expenses?: { name: string; amount: number | null }[];
  insuranceStatus?: string;
  claimDate?: string;
  claimNumber?: string;
  paidAmount?: number | null;
  paidDate?: string;
  insurancePercentSnapshot?: number | null;
  recoveryStatus?: string;
  followUpDate?: string;
  reminderDays?: number | null;
  reminderCompleted?: boolean;
  attachmentIds?: string[];
  attachmentGroups?: PhotoGroup[];
  _mpUnrestoredAttachments?: unknown;
}

/** 就医照片的类别和大小；一组一张。 */
export interface PhotoGroup { kind: 'photo' | 'report' | 'receipt'; attachmentIds: string[]; byteSize: number }

export interface LegacyState {
  items: LegacyItem[];
  logs: LegacyLog[];
  stockHistory: LegacyHistory[];
  historyItemFilter: string;
  /** 同款的几批一起看时，是哪一款。 */
  historyProductFilter: string;
  historyTypeFilter: string;
  historySearchQuery: string;
  historyPage: number;
  historyPageSize: number;
  cats: LegacyCat[];
  weightRecords: LegacyWeight[];
  medicalRecords: LegacyVisit[];
  settings: LegacySettings;
  storageHealth: { hasPreRestoreSnapshot?: boolean; preRestoreSnapshotTime?: string };
  activeTab: string;
  statusFilter: string;
  pantryHealthFilter: string;
  pantryPage: number;
  catFilter: string;
  brandFilter: string;
  searchQuery: string;
  sortBy: string;
  archiveSortBy?: string;
  supplySortBy?: string;
  pantryDisplayMode: 'card' | 'compact';
  pantryPageSize: number;
  selectedLogDate: string;
  /** 用户自己选过日期：新记录就记到那一天。 */
  dailyDateSelected?: boolean;
  statsSubTab: 'stock' | 'pal' | 'brand';
  statsPalGroup: string;
  statsTierTab: string;
  tierPage: number;
  tierPageSize: number;
  /** 商品表单里的照片；压缩期间换了表单，编号就会变。 */
  formImages: string[];
  photoUploadToken: number;
  photoUploadPending: boolean;
  /** 展开的评价分组；第一次展开时才有。 */
  palExpandedGroups?: Set<string>;
  brandScopeFilter: 'all' | CategoryGroup;
  brandCurrency: Currency | '';
  brandSort: 'spend' | 'stock';
  brandShowAll: boolean;
  /** 照顾小结正在看哪边；重新打开 App 从喂食开始。 */
  recentShown?: 'food' | 'care';
  brandOpen: string;
}

/** 打开确认弹窗时的数据版本；用户确认时数据已变化就不执行。 */
/** 校验过的备份。ok 为 false，或者既不能覆盖也不能合并时，error 说明原因。 */
export interface CheckedBackup {
  ok: boolean;
  error?: string;
  canRestore?: boolean;
  canMerge?: boolean;
  /** 不含照片和附件的 JSON，只能合并。 */
  isLightweight?: boolean;
  omittedContent?: { photos?: { count: number }[]; attachments?: string[] } | null;
  archiveType?: string;
  archivePhotoRefs?: unknown[];
  archiveAttachments?: number;
  restoreJobId?: string;
  items: unknown[];
  logs: unknown[];
  stockHistory: unknown[];
  missingDeductionTargets?: number;
  detachedArchives?: number;
  missingIdCount?: number;
}

export type Confirmation = { readonly __confirmation: unique symbol };

export interface BackupToken {
  generatedAt: string;
  filename?: string;
  size?: number;
}

export interface PendingBackupExport { token: BackupToken; name: string }

export interface LegacyAttachment { blob: Blob; fileName?: string; mimeType: string; byteSize: number; sha256?: string }

export interface StorageUsage {
  photoBytes: number; photoCount: number; attachmentBytes: number; attachmentCount: number; stagedBytes: number; stagedPartCount: number;
  businessBytesEstimate: number; pendingCleanupBytes: number; pendingCleanupCount: number; cleanupStatus: 'staged-only';
  browserUsageEstimate: number | null; browserQuotaEstimate: number | null;
}
/** localStorage 里的精简副本。 */
export interface MirrorInfo {
  status: string; integrity: string; revision: number | null; bytes: number | null; fieldBytes: { label: string; bytes: number }[];
  payloads: { count: number; imageBytes: number; pdfBytes: number; otherBytes: number; truncated: boolean }; readErrorName: string;
}
export interface StorageDiagnostics {
  capturedAt: number;
  revisions: {
    indexedDBObserved: number | null; indexedDBStatus: string; indexedDBMarkerPresent: boolean | null; indexedDBValidatedInPage: number | null; memory: number | null;
    mirror: number | null; mirrorIntegrity: string;
  };
  mirrorWrite: object; mirror: MirrorInfo;
  localStorage: { status: string; bytes: number | null; keyCount: number | null; readErrorName: string };
  usage: StorageUsage | null; usageErrorName: string;
}
export interface LegacyStorage {
  canMutate(): boolean;
  notifyWriteBlocked(): void;
  getPreviewSources(): { settings?: string; logs?: string; items?: string; stockHistory?: string; mixed?: boolean } | null;
  /** 照片只读时不能改数据，也不显示操作提示。 */
  isPhotoReadOnly(): boolean;
  /** 左滑提示只出现一次；这次可以显示时 recorded 为 true。 */
  recordCompactSwipeHint(done: (recorded: boolean) => void): void;
  saveToStorage(silent?: boolean, done?: (ok: boolean, outcome: string, revision: number) => void,
    options?: { requireComplete?: boolean; recoveryPoint?: unknown; snapshot?: unknown }): void;
  getSaveState(): { memoryRevision: number };
  recordSaveRollback(revision: number): void;
  captureConfirmation(): Confirmation;
  confirmationStillCurrent(confirmation: Confirmation): boolean;
  /** 备份里没带回来的就医照片。 */
  getUnrestoredMedicalAttachments(): Promise<{ recordId: string; attachmentId: string }[]>;
  /** 商品照片。 */
  readPhoto(id: string): Promise<Blob>;
  /** 照片：选好先暂存，保存档案时一起写入。 */
  attachments: {
    stage(photo: { fileName: string; mimeType: string; blob: Blob }): Promise<{ id: string; byteSize: number }>;
    discardStage(id: string): void;
    read(id: string): Promise<LegacyAttachment>;
  };
  /** 保存时取走还没写入的显示偏好。 */
  takePendingViewPrefs?(): object | null;
  exportZipBackup(done: (handedOff: boolean, token: BackupToken | string) => void): void;
  exportItemsCsv(): boolean;
  exportLogsCsv(): boolean;
  exportStockHistoryCsv(): boolean;
  /** 返回 false 表示浏览器没有接下这次下载。 */
  triggerFileDownload(name: string, content: string | Blob, mimeType: string): boolean;
  openIDB(done: (db: IDBDatabase | null) => void): void;
  inspectDataSource(kind: 'state', record: { status: string; value: unknown; raw?: string }): { status: string };
  getStorageUsage(): Promise<StorageUsage>;
  getStorageDiagnostics(): Promise<StorageDiagnostics>;
  /** 内部状态，只读。photoReadOnly、previewSources 是原始值。 */
  readState(): {
    loading: boolean; photoReadOnly: boolean; previewSources: { items?: string; logs?: string; stockHistory?: string; mixed?: boolean } | null;
    database: IDBDatabase | null; indexedRevision: number; memoryRevision: number; mirrorWrite: { status: string; reason: string; scope: string };
  };
  inspectMedicalMerge(backup: unknown, confirmation: Confirmation): { error?: string; token: unknown; conflicts: MedicalConflict[] };
  applyBackupData(backup: unknown, merge: boolean, done: ((ok: boolean, error?: string) => void) | undefined, confirmation: Confirmation,
    medical?: { token: unknown; choices: { id: string; choice: string }[] }): void;
  confirmBackupExport(token: BackupToken, done: (saved: boolean, error?: string) => void): void;
  backupExportTokenCurrent(token: BackupToken): boolean;
  getPreparedRestoreJobs(): Promise<{ jobId: string; state: string }[]>;
  discardRestoreJob(jobId: string): Promise<unknown>;
  validateAndParseBackup(text: string): CheckedBackup;
  /** 读取并校验 ZIP，照片和附件放进暂存（restoreJobId）。 */
  validateAndParseArchive(file: File): Promise<CheckedBackup>;
  setRestoreProgressListener(listener: ((progress: Progress) => void) | null): void;
  savePreRestoreSnapshot(done: (ok: boolean, snapshot?: unknown, error?: string) => void, options?: { defer: boolean }): void;
  restorePreRestoreSnapshot(done: (ok: boolean, writeFailed?: boolean) => void, confirmation: Confirmation): void;
}

export interface ConfirmOptions {
  alternativeLabel?: string;
  backupConfirm?: boolean;
  onAlternative?(): void;
  confirmTone?: 'accent';
  /** 「放弃修改」的样式。 */
  unsaved?: boolean;
  onCancel?(): void;
  facts?: ConfirmFact[];
  /** 勾选项，例如「同时退回库存」。 */
  label?: string;
  defaultChecked?: boolean;
  /** 一行开关，结果也放在 checked 里。 */
  toggle?: { label: string; note: string };
  /** 恢复备份：选合并还是覆盖。 */
  restoreMode?: boolean;
  /** 要选用药方式；写的是先选好哪一种。 */
  medicationUsageMode?: 'single' | 'continuous';
  /** 核销几件；all 表示只能全部核销。 */
  redemption?: { quantity: number; unit: string; all: boolean };
  /** 记开封：可以改日期。 */
  openDateItem?: LegacyItem;
  openDate?: string;
  /** 丢弃过期库存；fixed 表示数量不能改，whole 表示只能是整数。 */
  discard?: { quantity: number; unit: string; fixed?: boolean; whole?: boolean; card?: RecordCard };
  deleteLog?: RecordCard & { amount: string; restore: string };
  /** 同一条记录的两个版本，二选一。 */
  compare?: { local: unknown; incoming: unknown; incomingAttachments?: unknown; localAttachments?: Promise<unknown> };
}
/** 弹窗里显示的那件商品或那条记录。 */
interface RecordCard { category: string; item: Partial<LegacyItem>; cover: string; name: string; meta: string }
/** checked：勾选项；恢复备份时表示选了合并。extra：开封日期、用药方式，或选中的版本。 */
export type ConfirmResult = (checked: boolean, quantity: number, eaten: number, extra: string | undefined) => void;

/** 备份里和本机不同的一条就医记录。 */
export interface MedicalConflict { id: string; local: LegacyVisit; incoming: LegacyVisit; incomingAttachments?: unknown }

/** 一条记录的份量：primary 是显示的文字，secondary 是换算出来的「约 43 克」。 */
export interface FeedingAmount { primary: string; secondary?: string; grams: number | null; estimated?: boolean }

export interface LegacyUI {
  /** placement 为 'bottom' 时显示在底部；action 是提示里的按钮。 */
  showToast(message: string, icon?: string, placement?: string, action?: { label: string; onClick(): void; /** 显示多久，默认 5000 毫秒。 */ duration?: number }): void;
  openConfirm(title: string, message: string, okLabel: string, onConfirm: ConfirmResult, options?: ConfirmOptions): void;
  switchTab(tab: string): void;
  renderAll(options?: { resetMissingCategory?: boolean }): void;
  mountRestoreProgress?(): void;
  showRestoreProgress(kind: ProgressKind): void;
  hideRestoreProgress(): void;
  isBackupBannerSnoozed(): boolean;
  /** 每种口味还剩多少；remaining 为 true 时返回 HTML。 */
  flavorStockText(item: LegacyItem, plain: boolean, remaining: boolean): string;
  purchasePackagingLabel(pack: NonNullable<LegacyItem['purchasePackaging']>, unit: string | undefined): string;
  /** 估算备份大小；算好时调用 show（可能是立即，也可能稍后，也可能不调用）。 */
  estimateBackupSize(preview: boolean, writable: boolean, show: (bytes: number) => void): void;
  logStorageDiagnostics(preview: boolean, writable: boolean): void;
  pendingBackupExport?: PendingBackupExport | null;
  // 整页表单和弹窗（js/modal.js）
  /** 打开弹窗，焦点放在 focusId 上。 */
  showModal(id: string, focusId?: string): void;
  hideModal(id: string): void;
  mountFormFloatBack(options: { button: HTMLElement; tag: HTMLElement; anchor?: HTMLElement; root?: HTMLElement; onBack(): void }): { disconnect(): void } | null;
  bindHScroll(outer: HTMLElement): void;
  bindScrollDivider: FormShell['bindScrollDivider'];
  bindSheetSwipeClose: FormShell['bindSwipeClose'];
  syncNoteFields(root: Element): void;
  /** 进入整页表单；按系统返回时调用 onBack，stay() 表示留在这一页。 */
  enterPage(id: string, onBack: (control: { stay(): void }) => void): void;
  leavePage(): void;
  // 由新代码提供
  getFeedingAmount(log: LegacyLog): FeedingAmount;
  /** 页面从隐藏变为显示后，重新按宽度调整。 */
  remeasure?(): void;
  mountPantryView?(): void;
  /** resetCategory：选中的分类没有商品了就回到「全部」。 */
  renderPantry?(resetCategory?: boolean): void;
  closePantryDetail?(): void;
  /** 打开「批次详情」弹窗。 */
  openPantryBatch?(itemId: string): void;
  mountConfirm?(): void;
  closeConfirm?(): void;
  /** 点左边的按钮。 */
  chooseConfirmAlternative?(): void;
  /** 点「确定」。 */
  consumePendingConfirm?(): void;
  applyBackupWithMedicalChoices?(backup: unknown, merge: boolean, done: ((ok: boolean, error?: string) => void) | undefined, confirmation: Confirmation): void;
  mountFlavorOpen?(): void;
  openFlavorOpenModal?(item: LegacyItem): void;
  closeFlavorOpenModal?(): void;
  requestCloseTrip?(): void;
  closeGuide?(): void;
  mountFirstItem?(): void;
  /** 录好第一件自己的商品后打开；没有可说的就不打开，返回 false。 */
  openFirstItem?(item: LegacyItem, samplesCleared: boolean): boolean;
  closeFirstItem?(): void;
  mountLeftSheet?(): void;
  /** 打开「还剩多少？」。 */
  openLeftSheet?(item: LegacyItem, after?: () => void): void;
  closeLeftSheet?(): void;
  mountHistory?(): void;
  /** itemId 为空时显示全部；byProduct 表示同款的几批合在一起。 */
  openStockHistoryModal?(itemId: string, byProduct?: boolean): void;
  renderStockHistoryModal?(): void;
  closeStockHistoryModal?(): void;
  mountLightbox?(): void;
  openLightbox?(item: LegacyItem): void;
  closeLightbox?(): void;
  mountFeedForm?(): void;
  /** date 不传时用当前时间；manual 表示手填商品；fixedProduct 表示不能换商品；fromDaily 表示从每日记录页打开。 */
  openFeedModal?(itemId: string, date?: string, manual?: boolean, fixedProduct?: boolean, fromDaily?: boolean): void;
  openEditFeedModal?(logId: string): void;
  openFeedFromReminder?(log: LegacyLog): void;
  closeFeedModal?(): void;
  /** 有没保存的内容时先问。 */
  requestCloseFeedModal?(): void;
  /** 把「半罐」「1/2袋」换成占一件的比例。 */
  parseFeedPortion?(text: string, item: PortionItem): Portion;
  mountStockForm?(): void;
  openAddModal?(): void;
  /** focusId：打开后定位到哪个输入框。 */
  openEditModal?(itemId: string, focusId?: string): void;
  /** 同款再买一批；blankDates 表示不带生产日期。 */
  openRestockModal?(item: LegacyItem | undefined, options?: { blankDates: boolean }): void;
  closeItemModal?(): void;
  /** 有没保存的内容时先问。 */
  requestCloseItemModal?(stay?: () => void): void;
  /** 照片在别处变了之后重画。 */
  syncModalPhotoUI?(): void;
  mountDailyView?(): void;
  renderDailyView?(): void;
  renderMedReminderBanner?(): void;
  mountNavigation?(): void;
  snoozeBackupBanner?(): void;
  showPantryHistoryHint?(): void;
  syncDailyWeek?(date: string, reset?: boolean): void;
  openDailyHistory?(): void;
  closeDailyHistory?(): void;
  filterDailyHistory?(filter: string): void;
  mountStatsView?(): void;
  mountSettingsView?(): void;
  renderSettingsView?(): void;
  refreshBackupReminders?(): void;
  mountMealPlan?(): void;
  /** 打开喂食餐单页；backLabel 是左上角返回按钮的文字。 */
  openMealPlan?(backLabel?: string): void;
  /** 有没保存的内容时先问。 */
  requestCloseMealPlan?(stay?: () => void): void;
  requestCloseMealRecord?(): void;
  closeMealPicker?(): void;
  /** 不问就全部关掉：重新读取数据时用。 */
  closeMealPlan?(): void;
  /** 照常喂不用记：补上昨天为止没记的几顿。 */
  fillMissedMeals?(): void;
}

type Saved<T = never> = (ok: boolean, error?: string, record?: T) => void;

export interface LegacyCatProfile {
  ageAt(birthDate: string, today: string): { years: number; months: number } | null;
  birthdayCountdown(birthDate: string, today: string): { date: string; days: number } | null;
  birthdayStamps(birthDate: string, today: string): { age: number; date: string }[];
  daysSince(date: string, today: string): number | null;
  /** 从新到旧。 */
  sortWeights(records: LegacyWeight[]): LegacyWeight[];
  saveProfile(profile: Omit<LegacyCat, 'id'> & { id?: string }, done: Saved<LegacyCat>): void;
  deleteProfile(catId: string, done: Saved): void;
  saveWeight(record: Record<string, unknown>, done: Saved): void;
  deleteWeight(id: string, done: Saved): void;
}

/** 就医记录的保存规则（js/medical-record.js）。 */
export interface LegacyMedical {
  normalizeInsuranceStatus(status: string | undefined): string;
  /** 自付 = 总费用 − 赔付；缺一项就是 null。 */
  selfPaid(visit: LegacyVisit): number | null;
  /** 有问题时返回说明。 */
  validate(visit: object): string;
  save(visit: object, options: { weightAction: WeightAction; attachmentIds?: string[]; attachmentGroups?: PhotoGroup[] }, done: Saved<LegacyVisit>): void;
  remove(id: string, options: { deleteWeight: boolean }, done: Saved): void;
  changeStatus(id: string, change: { reminderCompleted: boolean }, done: Saved): void;
}
/** 就医里的体重要不要同步到体重记录。 */
export type WeightAction = 'keep' | 'sync' | 'delete';

/** 由新代码提供；js/app.js、js/ui.js、js/modal.js 会用到。 */
export interface LegacyCatProfileUI {
  mount(): void;
  render(): void;
  closeMedicalPhoto(): void;
  closeFollowUpSheet(): void;
}

/** 录入商品时可选的单位和规格，说明见 js/constants.js。 */
export interface ItemFormOptions {
  units?: string[];
  /** 数组，或者按用途（main / snack）、按规格单位分组。 */
  specs?: number[] | Record<string, number[]>;
  /** 片剂、胶囊填每盒几片、几粒，不填净含量。 */
  pieces?: '片' | '粒';
  pieceSpecs?: Record<string, number[]>;
  /** false：没有混合口味。 */
  flavors?: boolean;
  outerUnits?: string[];
  specUnit?: string;
  specUnits?: string[];
}

export interface LegacyApp {
  CatProfile: LegacyCatProfile;
  CatProfileUI: LegacyCatProfileUI;
  Medical: LegacyMedical;
  MedicalAttachments: {
    maxBytes: number;
    /** 检查并压缩；original 为 true 时保留原图。 */
    prepare(file: File, kind: 'photo', original: boolean): Promise<{ blob: Blob; fileName: string }>;
  };
  CATEGORIES: Record<Category, { label: string; group: CategoryGroup; defaultUnit: string; defaultOpenDays: number; defaultShelfMonths: number | null }>;
  // 商品表单的选项（js/constants.js）
  FOOD_SUBTYPES: Record<Category, {
    label: string; options: string[]; custom?: boolean; optional?: boolean; hidden?: boolean;
    /** 必须由用户选，不预先选第一个。 */
    mustChoose?: boolean;
  }>;
  ITEM_FORM_DEFAULTS: { units: string[] };
  ITEM_FORM_OPTIONS: Record<Category, ItemFormOptions & { units: string[]; outerUnits: string[]; shelfMonths: number[] }>;
  ITEM_FORM_RULES: Partial<Record<Category, Record<string, ItemFormOptions & {
    conversionLayout?: 'none' | 'inline' | 'collapsible'; feedUnit?: string; /** 可以选的几种，先按品名猜。 */ feedUnits?: string[]; help?: string;
  }>>>;
  /** 流水的操作名、图标和归类。 */
  CATEGORY_GROUPS: Record<CategoryGroup, { label: string }>;
  STORAGE_KEYS: { LOCAL_STATE: string; SETTINGS: string; IDB_COMMIT: string };
  IDB_CONFIG: { STORE: string; PHOTOS: string; ATTACHMENTS: string; RESTORE_PARTS: string };
  STOCK_ACTION_META: Partial<Record<string, { label: string; icon: string; group: string }>>;
  FEED_USAGE_UNITS: string[];
  FEED_PORTION_PRESETS: Partial<Record<string, string[]>>;
  FEEDING_DAY_START_HOUR: number;
  FEED_DUPLICATE_WINDOW_MINUTES: number;
  FEED_RECENT_PORTION_SAMPLE_SIZE: number;
  FEED_RECENT_PORTION_LIMIT_MULTIPLIER: number;
  NURSING_PROJECTS: Record<string, { icon: string }>;
  /** 护理项目建议多少天做一次。 */
  NURSING_REMINDER_DAYS: Partial<Record<string, number>>;
  SUPPLY_SPEC_UNITS: string[];
  COMMON_BRANDS: string[];
  COMMON_LOCATIONS: string[];
  MAX_ITEM_IMAGES: number;
  EFFECT_ICONS: {
    groups: string[]; aliases: Partial<Record<string, string>>; items: { name: string; group: string }[]; custom: { maxLength: number; col: string; colors: string[] };
  };
  getCategoryGroup(category: string): CategoryGroup;
  getItemCoverSrc(item: Partial<LogProduct>): string;
  getDefaultCoverSrc(item: { category: string }): string;
  getItemImages(item: LegacyItem): string[];
  /** 「开封」用的图标名。 */
  ICON_OPEN: string;
  CURRENCIES: Record<string, { unitWord: string; decimals: number; step: string; placeholder: string }>;
  getMedicationOutcomeInfo(outcome: string): { label: string; emoji: string };
  isFoodCategory(category: string): boolean;
  /** 没评价过时为 null。 */
  getPalatabilityBadgeInfo(item: { category: string; palatability?: string }): { key: string; label: string; emoji?: string } | null;
  getPalatabilityEmoji(key: string): string;
  Utils: LegacyUtils;
  Domain: LegacyDomain;
  Stats: LegacyStats;
  state: LegacyState;
  Storage: LegacyStorage;
  UI: LegacyUI;
  App: {
    selectLogDate(date: string): void;
  };
  Forecast: {
    RESTOCK_DAYS: number;
    unitGrams(item: ForecastItem): number;
    batchStock(item: ForecastItem | null, today?: string): BatchStock | null;
    compute(items: ForecastItem[], history: unknown[], dailyFeedGrams: object, today?: string,
      expiryToday?: string): Record<FoodCategory, CategoryForecast>;
  };
}

export function legacyApp(): LegacyApp {
  return (globalThis as unknown as { MeowPantry: LegacyApp }).MeowPantry;
}
