// 就医记录的选项、筛选和统计。保存前的检查还在 js/medical-record.js。

export const visitTypes = ['疾病就诊', '健康体检', '疫苗接种', '手术', '复诊', '其他'];
export const recoveryStatuses = ['治疗中', '观察中', '已康复', '不适用'];
export const claimStatuses = ['未申请', '已申请', '审核中', '已到账', '未通过'];

/** 旧记录里分得更细的类型，显示和筛选时归到一起；保存的值不变。 */
const legacyTypes: Record<string, string> = { 绝育手术: '手术', 其他手术: '手术', 牙科护理: '其他' };
export const visitTypeLabel = (type: string | undefined) => legacyTypes[type ?? ''] ?? type ?? '';
/** 选「手术」「其他」时保存的值：原来是哪种就保持哪种，新选的手术存成「其他手术」。 */
export function visitTypeValue(label: string, current: string): string {
  if (label === '手术') return current === '绝育手术' ? current : '其他手术';
  return label === '其他' && current === '牙科护理' ? current : label;
}

/** 整理过的一次就医：金额已换成数字，没填或无效就是 null。 */
export interface Visit {
  id: string;
  title: string;
  hospital: string;
  date: string;
  type: string;
  recovery: string;
  claim: string;
  currency: string;
  total: number | null;
  paid: number | null;
  /** 搜索用的全部文字。 */
  text: string;
}

export interface VisitFilter { year: string; type: string; status: string; keyword: string }
export const noFilter: VisitFilter = { year: '', type: '', status: '', keyword: '' };

export function filterVisits(visits: Visit[], { year, type, status, keyword }: VisitFilter): Visit[] {
  const wanted = keyword.trim().toLowerCase();
  return visits.filter(visit => (!year || visit.date.slice(0, 4) === year) && (!type || visitTypeLabel(visit.type) === type) &&
    (!status || visit.recovery === status || visit.claim === status) && (!wanted || visit.text.toLowerCase().includes(wanted)));
}

/** 自付：没申请或没通过是全额；已到账是总费用减赔付；其余还不能确定。 */
function ownCost({ total, paid, claim }: Visit): number | null {
  if (total === null) return null;
  if (claim === '未申请' || claim === '未通过') return total;
  return claim === '已到账' && paid !== null && paid <= total ? total - paid : null;
}

export interface CurrencyAmount { currency: string; amount: number }
export interface VisitTotals { total: CurrencyAmount[]; own: CurrencyAmount[]; unknownCost: number; pendingClaims: number }

export function visitTotals(visits: Visit[]): VisitTotals {
  const sum = (cost: (visit: Visit) => number | null) => {
    const amounts = new Map<string, number>();
    for (const visit of visits) {
      const value = cost(visit);
      if (value !== null) amounts.set(visit.currency, (amounts.get(visit.currency) ?? 0) + value);
    }
    return [...amounts].map(([currency, amount]) => ({ currency, amount: Number(amount.toFixed(2)) })).sort((a, b) => a.currency < b.currency ? -1 : 1);
  };
  const unknownCost = visits.filter(visit => visit.total === null).length;
  return { total: sum(visit => visit.total), own: sum(ownCost), unknownCost, pendingClaims: visits.filter(visit => ownCost(visit) === null).length - unknownCost };
}

/** 明细都填了金额，但加起来和总费用对不上。 */
export function expensesDiffer(total: number | null, amounts: (number | null)[]): boolean {
  if (total === null || !amounts.length || amounts.includes(null)) return false;
  return Math.abs((amounts as number[]).reduce((sum, amount) => sum + amount, 0) - total) > 0.000001;
}

/** 明细合计；有一项没填就算不出来。 */
export function expenseTotal(amounts: (number | null)[]): number | null {
  if (!amounts.length || amounts.includes(null)) return null;
  return Number((amounts as number[]).reduce((sum, amount) => sum + amount, 0).toPrecision(15));
}
