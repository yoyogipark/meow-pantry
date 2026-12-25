// 日期文字的共用写法。日期一律是 YYYY-MM-DD 字符串。

const pattern = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 2026-12-02 → 2026.12.02，不是日期就原样返回。只给护照用（印章的样子）；其他地方直接写 2026-12-02。 */
export function displayDate(value: string | undefined): string {
  const match = pattern.exec(value || '');
  return match ? match[1] + '.' + match[2] + '.' + match[3] : value || '';
}

/** 真实存在的日期（2 月 30 日之类不算）。 */
export function isCalendarDate(value: string | undefined): value is string {
  const match = pattern.exec(value || '');
  if (!match) return false;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12);
  return date.getFullYear() === Number(match[1]) && date.getMonth() === Number(match[2]) - 1 && date.getDate() === Number(match[3]);
}
