// 一勺多重：一袋吃完后，用整袋重量倒推。不依赖外层。

/** 一袋从开封到吃完。grams：中间按克喂掉的；days：开封了几天；recorded：其中有几天是自己记的。 */
export interface EatenPack { size: number; grams: number; scoops: number; current: number; days: number; recorded: number }
/** far：和原来写的差得太多，多半有几顿没记。 */
export interface ScoopWeight { grams: number; far: boolean }

/** 记得太少、算不出来时是 null：漏记的天数超过三分之一，或者按勺喂的不到整袋的三分之一。 */
export function weighScoop({ size, grams, scoops, current, days, recorded }: EatenPack): ScoopWeight | null {
  if (!(size > 0 && scoops > 0 && current > 0 && days > 0) || recorded * 3 < days * 2 || scoops * current * 3 < size) return null;
  const weight = Math.round((size - grams) / scoops * 10) / 10;
  return weight > 0 ? { grams: weight, far: Math.abs(weight - current) > current * 0.2 + 1e-9 } : null;
}
