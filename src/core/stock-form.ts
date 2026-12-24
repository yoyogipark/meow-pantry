// 录入 / 编辑商品用到的计算：数字框是否符合范围、到期天数的说法、混合口味的配色和分配。

/** 数字框的内容是否符合范围和间隔。空着也算符合，和浏览器的规则一样。 */
export function fitsNumber(value: string, { min = -Infinity, max = Infinity, step }: { min?: number; max?: number; step?: number }): boolean {
  if (value === '') return true;
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) return false;
  if (!step) return true;
  const steps = number / step;
  return Math.abs(steps - Math.round(steps)) < 1e-6;
}

export function expiryDaysText(days: number): string {
  if (days < 0) return '已过期 ' + -days + ' 天';
  return days === 0 ? '今天到期' : '剩 ' + days + ' 天';
}

/** 品名里写了「85g」这样的规格。 */
export const mentionsWeight = (name: string) => /\d+(?:\.\d+)?\s*(?:ml|毫升|升|kg|千克|g|克)(?![a-z])/i.test(name);

/** 和已有的位置很像、但不完全一样：可能是同一个地方。 */
export function similarLocation(location: string, existing: string[]): string {
  if (location.length < 2 || existing.includes(location)) return '';
  return existing.find(value => value.length >= 2 && Math.abs(location.length - value.length) <= 2 &&
    (value.includes(location) || location.includes(value))) ?? '';
}

// ---- 混合口味 ----

const palette = ['--flavor-orange', '--flavor-green', '--flavor-blue', '--flavor-purple', '--flavor-gold'];
const namedColors: [RegExp, string][] = [
  [/蓝莓|蓝|blue/i, '--flavor-blue'], [/紫|purple/i, '--flavor-purple'], [/草莓|红|red/i, '--status-danger-progress'],
  [/绿|green/i, '--flavor-green'], [/黄|金色|yellow/i, '--flavor-gold'], [/橙|orange/i, '--flavor-orange']
];

/** 每种口味一个颜色：名字里有颜色就用那个，否则按顺序取，并避开相邻的。 */
export function flavorColors(names: string[]): string[] {
  const hints = names.map(name => namedColors.find(([pattern]) => pattern.test(name))?.[1] ?? '');
  const colors: string[] = [];
  let last = '';
  hints.forEach((hint, index) => {
    const start = index % palette.length;
    const token = hint || [...palette.slice(start), ...palette.slice(0, start)].find(candidate => candidate !== last && candidate !== hints[index + 1])!;
    const color = 'var(' + token + ')';
    colors.push(colors[index - 1] === color ? 'color-mix(in srgb, ' + color + ' 65%, var(--text-main))' : color);
    last = token;
  });
  return colors;
}

/** 平均分给几种口味，除不尽的给最后一种。 */
export function evenShares(total: number, count: number): number[] {
  const share = Math.floor(total / count);
  return Array.from({ length: count }, (_, index) => share + (index === count - 1 ? total % count : 0));
}
