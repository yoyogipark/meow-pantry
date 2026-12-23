import type { WeightChart, WeightRange } from '../../core/weight-chart';
import type { PassportView } from '../passport/types';

export type ProfileTheme = 'fridge' | 'passport';

export interface WeightCardView {
  /** 和上一次相比；没有变化或只有一次时为 null。 */
  change: { up: boolean; text: string; date: string } | null;
  chart: WeightChart | null;
  chartLabel: string;
  /** 没有图时的说明。 */
  empty: { title: string; hint: string };
  hasRecords: boolean;
  range: WeightRange;
}

export interface MedicalCardView {
  thisYear: number;
  treating: number;
  followUps: number;
  reminders: { id: string; text: string }[];
  latest: { id: string; title: string; date: string; tag: { text: string; tone: string } | null } | null;
}

export interface FridgeView {
  photoUrl: string;
  name: string;
  sex: 'male' | 'female' | '';
  breed: string;
  sterilized: boolean;
  weight: string;
  age: { years: number; months: number } | null;
  birthDate: string;
  birthday: { age: number; days: number; date: string } | null;
  /** 从上个生日到下个生日过了百分之几。 */
  birthdayProgress: number;
}

export interface HomeView {
  theme: ProfileTheme;
  catId: string;
  subtitle: string;
  menuOpen: boolean;
  fridge: FridgeView | null;
  passport: { book: PassportView; page: number } | null;
  weight: WeightCardView;
  medical: MedicalCardView;
}

export interface WeightSheetView {
  /** 每次打开都不同，表单才会重新填。 */
  key: number;
  id: string;
  date: string;
  weightKg: string;
  note: string;
  today: string;
  last: { weight: string; change: string } | null;
}

export interface WeightHistoryView {
  catName: string;
  subtitle: string;
  latest: string;
  /** 「3」「天前」或「今天」。 */
  lastTime: { number: string; text: string };
  rows: { id: string; date: string; when: string; weight: string; label: string; note: string; color: string }[];
}

/** 编辑页的文字栏。 */
export interface ProfileFields {
  name: string; pinyin: string; breed: string; sex: string; coatColor: string; birthDate: string; arrivalDate: string;
  sterilized: string; sterilizationDate: string; chipNumber: string; allergies: string; notes: string;
  insuranceCompany: string; insurancePercent: string; insuranceContractNumber: string; insuranceProduct: string;
  insuranceStartDate: string; insuranceEndDate: string;
}

export interface EditorView {
  key: number;
  creating: boolean;
  today: string;
  fields: ProfileFields;
  hasPhoto: boolean;
  photoUrl: string;
  insurancePhotos: { id: string; url: string }[];
  canAddInsurancePhoto: boolean;
}

export type ProfileScreen =
  | { kind: 'blank' }
  | { kind: 'empty' }
  | { kind: 'home'; home: HomeView; weightSheet: WeightSheetView | null }
  | { kind: 'editor'; editor: EditorView }
  | { kind: 'history'; history: WeightHistoryView }
  /** 就医页面还由旧代码画在同一个位置。 */
  | { kind: 'medical' };

export interface ProfileActions {
  create(): void;
  edit(): void;
  toggleMenu(open: boolean): void;
  changeTheme(theme: ProfileTheme): void;
  setPassportPage(page: number): void;
  setRange(range: WeightRange): void;
  addWeight(): void;
  editWeight(id: string): void;
  openWeightHistory(): void;
  saveWeight(form: HTMLFormElement): void;
  deleteWeight(id: string): void;
  /** changed：表单里有没保存的内容，先问一句。 */
  leaveForm(changed: boolean, stay?: () => void): void;
  goHome(): void;
  saveProfile(form: HTMLFormElement): void;
  deleteProfile(): void;
  choosePhoto(file: File): void;
  removePhoto(): void;
  addInsurancePhotos(files: File[]): void;
  removeInsurancePhoto(id: string): void;
  openMedical(action: 'medical-add' | 'medical-detail' | 'medical-history', id?: string): void;
}

/** 弹窗和整页表单共用的行为，由 js/modal.js 提供（DESIGN-SYSTEM.md §21、§22）。 */
export interface FormShell {
  /** 进入整页表单。按系统返回时调用 onBack；没有真的离开就调用 stay。 */
  enterPage(onBack: (stay: () => void) => void): void;
  mountFloatBack(options: { button: HTMLElement; tag: HTMLElement; anchor: HTMLElement; onBack(): void }): { disconnect(): void } | null;
  bindScrollDivider(scroller: HTMLElement, header: HTMLElement): void;
  bindSwipeClose(sheet: HTMLElement, onClose: () => void): void;
}
