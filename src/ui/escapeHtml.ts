const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** 只给自己拼 HTML 的地方用（护照）；React 组件里的文字会自动转义。 */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => entities[character]!);
}
