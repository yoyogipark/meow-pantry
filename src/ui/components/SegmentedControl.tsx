// 分段控件：几个选项里选一个（css/controls.css 的 .seg，设置页用大号 seg--l）。没有选中项时 value 传 null。

export interface SegmentOption<T extends string | number> { value: T; label: string }

export function SegmentedControl<T extends string | number>({ id, label, options, value, dataName, onSelect }: {
  id: string;
  label: string;
  options: readonly SegmentOption<T>[];
  value: T | null;
  /** 写在按钮上的 data- 属性名，例如 warn-days。 */
  dataName: string;
  onSelect(value: T): void;
}) {
  return (
    <div id={id} className="seg seg--l" role="group" aria-label={label}>
      {options.map(option => (
        <button key={option.value} type="button" aria-pressed={option.value === value}
          {...{ ['data-' + dataName]: option.value }} onClick={() => onSelect(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}
