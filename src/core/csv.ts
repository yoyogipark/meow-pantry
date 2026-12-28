// 把表格变成 CSV 文字：每格加引号，开头的标记让 Excel 按 UTF-8 打开。

export type CsvCell = string | null | undefined;

export function rowsToCsv(rows: readonly (readonly CsvCell[])[]): string {
  return '\uFEFF' + rows.map(row => row.map(cell => '"' + String(cell ?? '').replace(/"/g, '""') + '"').join(',')).join('\r\n');
}
