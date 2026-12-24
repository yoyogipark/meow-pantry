/**
 * 「在库」小猫的表情，全应用只有这一条规则：没货难过，剩 1 件普通，2 件以上开心。
 * 按克、千克算的东西不存在「只剩一件」，有就是开心。
 */
export function stockMood(count: number, unit: string): 'sad' | 'normal' | 'happy' {
  if (!(count > 0)) return 'sad';
  if (/^(克|千克|毫克|g|kg|mg)$/i.test(unit.trim())) return 'happy';
  return count <= 1 ? 'normal' : 'happy';
}
