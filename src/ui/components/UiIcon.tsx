// index.html 里定义好的图标（<symbol id="ui-…">）。

export function UiIcon({ name, size = 16 }: { name: string; size?: number }) {
  return <svg className="ui-icon" width={size} height={size} aria-hidden="true"><use href={'#ui-' + name} /></svg>;
}
