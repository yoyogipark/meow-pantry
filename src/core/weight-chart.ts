// 体重趋势图的坐标：把记录换成图上的脚印、数值和日期标签。图宽固定 720。

export type WeightRange = 'all' | 'y1' | 'm3';
export interface WeightPoint { date: string; weightKg: number }

export interface ChartPoint {
  x: number;
  y: number;
  color: string;
  /** 脚印大小；0 表示挤在一起，改画小圆点。 */
  paw: number;
  value?: { text: string; y: number };
  /** 最新一次的气泡，tip 是尖角的位置。 */
  bubble?: { text: string; width: number; tip: number };
}
export interface WeightChart {
  width: number;
  height: number;
  baseY: number;
  labelY: number;
  points: ChartPoint[];
  labels: { x: number; text: string }[];
}

const width = 720;
const side = 66;
const pawColors = ['#F2B58C', '#EA8F55', '#D9662F'];
const pawSizes = [2.1, 2.5, 3.1];
const latestPaw = 3.1;
export const dotRadius = 6.5;
const labelFont = 26; // 各主题标签字号的上限
const day = 86400000;

export const weightText = (value: number) => String(Number(Number(value).toFixed(2)));
const daysBetween = (from: string, to: string) => (Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / day;

function monthsBefore(today: string, months: number): string {
  const [year, month, date] = today.split('-').map(Number) as [number, number, number];
  const first = new Date(year, month - 1 - months, 1);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  return [String(first.getFullYear()).padStart(4, '0'), String(first.getMonth() + 1).padStart(2, '0'), String(Math.min(date, last)).padStart(2, '0')].join('-');
}

export function weightsInRange<T extends WeightPoint>(rows: T[], range: WeightRange, today: string): T[] {
  if (range === 'all') return rows;
  const start = monthsBefore(today, range === 'y1' ? 12 : 3);
  return rows.filter(row => row.date >= start);
}

/** t 从 0 到 1，在几档数值之间平滑过渡。 */
function between(list: number[], t: number): number {
  const at = t * (list.length - 1), index = Math.min(list.length - 2, Math.floor(at));
  return list[index]! + (list[index + 1]! - list[index]!) * (at - index);
}
const channel = (color: string, at: number) => parseInt(color.slice(at, at + 2), 16);
export function mixColors(colors: string[], t: number): string {
  return '#' + [1, 3, 5].map(at => Math.round(between(colors.map(color => channel(color, at)), t)).toString(16).padStart(2, '0')).join('');
}

/** rows 从新到旧。compact 是护照主题的矮图：脚印从小到大，数值标在中间；另一种（冰箱贴）只突出最新一次。 */
export function weightChart(rows: WeightPoint[], compact: boolean): WeightChart {
  const height = compact ? 270 : 330, top = compact ? 118 : 140, bottom = compact ? 96 : 109;
  const points = rows.slice().reverse();
  const weights = rows.map(row => row.weightKg);
  const min = Math.min(...weights), max = Math.max(...weights);
  const dates = rows.map(row => row.date).sort();
  const start = dates[0]!, end = dates[dates.length - 1]!;
  const span = daysBetween(start, end);
  const last = points.length - 1;
  const middle = points.length >= 3 ? Math.floor(last / 2) : -1;

  const sameDay = new Map<string, number>();
  const spots = points.map(row => {
    const rank = sameDay.get(row.date) ?? 0;
    sameDay.set(row.date, rank + 1);
    const onDay = points.filter(other => other.date === row.date).length;
    const x = span ? side + daysBetween(start, row.date) / span * (width - side * 2) : width / 2;
    return {
      row,
      x: Math.max(side + 8, Math.min(width - side - 8, x + (rank - (onDay - 1) / 2) * 13)), // 同一天的几次左右错开
      y: max === min ? (height - bottom + top) / 2 : top + (max - row.weightKg) / (max - min) * (height - top - bottom)
    };
  });

  const smallPaw = latestPaw / 2;
  const crowded = (index: number) => [spots[index - 1], spots[index + 1]]
    .some(other => other && Math.abs(other.x - spots[index]!.x) < 14.4 * smallPaw); // 脚印宽约 14.4 个单位
  const chartPoints = spots.map(({ row, x, y }, index): ChartPoint => {
    const t = last ? index / last : 1;
    const paw = compact ? between(pawSizes, t) : index === last ? latestPaw : crowded(index) ? 0 : smallPaw;
    const above = paw ? -(8.6 * paw) - 8 : -dotRadius - 8;
    const point: ChartPoint = { x, y, color: mixColors(pawColors, t), paw };
    if (index === last) {
      const text = weightText(row.weightKg) + ' kg';
      point.bubble = { text, width: Math.max(112, text.length * 17 + 44), tip: above };
    } else if (compact ? index === middle : index === 0 && spots[last]!.x - x > 90) { // 离气泡太近时不标
      point.value = { text: weightText(row.weightKg), y: above };
    }
    return point;
  });

  // 日期最多 3 个。太近时只留一个：先放中间，再放终点、起点
  const withYear = start.slice(0, 4) !== end.slice(0, 4);
  const labels: { x: number; half: number; text: string }[] = [];
  for (const index of [middle, last, 0]) {
    const spot = spots[index];
    if (!spot) continue;
    const [year, month, date] = spot.row.date.split('-');
    const text = withYear ? year + '.' + month : month + '.' + date;
    const half = text.length * labelFont * 0.62 / 2;
    const x = Math.max(half + 4, Math.min(width - half - 48, spot.x)); // 右下角有折角，终点标签停在它左边
    if (!labels.some(other => other.text === text || Math.abs(other.x - x) < half + other.half + labelFont * 0.6)) labels.push({ x, half, text });
  }
  return {
    width, height, baseY: height - 70, labelY: height - 21, points: chartPoints,
    labels: labels.sort((a, b) => a.x - b.x).map(({ x, text }) => ({ x, text }))
  };
}
