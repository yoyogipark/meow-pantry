// 分页：第几页、一共几页、这一页显示哪几条。

export interface PageInfo { page: number; pages: number; size: number }

/** page 超出范围时取最近的一页；size 不是正数时按 5 条。 */
export function takePage<T>(entries: T[], page: number, size: number): PageInfo & { rows: T[] } {
  const perPage = size > 0 ? size : 5, pages = Math.max(1, Math.ceil(entries.length / perPage));
  const current = Math.min(pages, Math.max(1, page));
  return { page: current, pages, size: perPage, rows: entries.slice((current - 1) * perPage, current * perPage) };
}
