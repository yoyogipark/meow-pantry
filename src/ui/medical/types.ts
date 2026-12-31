import type { VisitFilter, VisitTotals } from '../../core/medical';

export interface VisitRow {
  id: string;
  title: string;
  date: string;
  type: string;
  claim: string;
  /** 医院和费用。 */
  meta: string;
  tag: { text: string; pill: string } | null;
}

export interface MedicalHistoryView {
  subtitle: string;
  /** 这只猫有没有任何记录（不看筛选）。 */
  hasRecords: boolean;
  years: string[];
  filter: VisitFilter;
  filterOpen: boolean;
  visitsThisYear: number;
  totals: VisitTotals;
  months: { title: string; rows: VisitRow[] }[];
}

export interface PhotoTile {
  id: string;
  /** 就诊照片、检查报告等，读屏用。 */
  kind: string;
  state: 'loading' | 'image' | 'pdf' | 'error';
  url: string;
  name: string;
  /** 出错时的说明。 */
  problem: string;
}
export interface PhotosView {
  tiles: PhotoTile[];
  /** 张数；格子还没列出来时也知道有几张。 */
  count: number;
  /** checking：正在核对；failed：核对不了；数字：有几张没从备份恢复。 */
  check: 'checking' | 'failed' | number;
}

export interface Money {
  parse(value: string): number | null;
  /** 1234.5 → 1,234.5 */
  plain(value: string | number): string;
  withSymbol(value: string | number, currency: string): string;
  symbol(currency: string): string;
}

export interface FollowUpView {
  id: string;
  date: string;
  /** 今年的只写月日。 */
  shortDate: string;
  weekday: string;
  daysLeft: number | null;
  done: boolean;
  reminder: string;
  recovery: string;
  notes: string;
}

export interface MedicalDetailView {
  id: string;
  subtitle: string;
  title: string;
  type: string;
  date: string;
  dateText: string;
  hospital: string;
  reason: string;
  weight: string;
  total: string;
  diagnosis: string;
  examItems: string;
  examResults: string;
  treatment: string;
  prescriptions: string;
  advice: string;
  /** 没有总费用、明细，也没申请理赔时为 null，整张卡不显示。 */
  fee: {
    expenses: { name: string; amount: string }[];
    expensesTotal: string;
    differs: boolean;
    claim: string;
    claimDate: string;
    paidDate: string;
    claimNumber: string;
    result: string;
  } | null;
  photos: PhotosView;
  followUp: FollowUpView;
}

export interface MedicalFields {
  visitDate: string; visitType: string; hospital: string; title: string; reason: string;
  diagnosis: string; weightKg: string; treatment: string; prescriptions: string; examItems: string; examResults: string; advice: string;
  currency: string; totalCost: string; insuranceStatus: string; claimDate: string; claimNumber: string; paidAmount: string; paidDate: string;
  recoveryStatus: string; followUpDate: string; reminderDays: string; reminderCompleted?: string; notes: string;
}

export interface MedicalEditorView {
  /** 每次打开都不同，表单才会重新填。 */
  key: number;
  creating: boolean;
  subtitle: string;
  fields: MedicalFields;
  expenses: { name: string; amount: string }[];
  hospitals: string[];
  allergies: string;
  photos: PhotosView;
  /** 正在暂存照片时的说明。 */
  photoProgress: string;
}

export type MedicalScreen =
  | { kind: 'medical-history'; history: MedicalHistoryView }
  | { kind: 'medical-detail'; detail: MedicalDetailView | null }
  | { kind: 'medical-edit'; editor: MedicalEditorView };

export interface MedicalActions {
  add(): void;
  openHistory(): void;
  openDetail(id: string): void;
  edit(): void;
  setFilter(change: Partial<VisitFilter>): void;
  toggleFilters(open: boolean): void;
  /** 从编辑页返回；changed 表示表单有改动，stay 见 FormShell.enterPage。 */
  leaveEditor(changed: boolean, stay?: () => void): void;
  save(form: HTMLFormElement): void;
  remove(): void;
  addPhotos(files: File[], original: boolean): void;
  removePhoto(id: string): void;
  viewPhoto(id: string): void;
  addFollowUp(): void;
  completeFollowUp(): void;
}

export interface FollowUpSheetView { key: number; subtitle: string; visitDate: string; today: string }
export interface PhotoViewerView { photos: string[]; index: number }
