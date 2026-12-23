// 旧代码（js/*.js）都挂在 window.MeowPantry 上。新代码只通过这个目录接触它，
// 旧模块换完一个，就从这里删掉一段。

import type { ForecastItem } from '../core/forecast';

interface LegacyUtils {
  diffDaysFromToday(date: string | undefined, today: string): number | null;
  openShelfDaysRemaining(openedDate: string | undefined, limit: number | undefined, today: string): number | null;
  countsAsMeal(item: ForecastItem): boolean;
  getLocalTodayStr(): string;
}

export interface LegacyApp {
  Utils: LegacyUtils;
  Forecast?: unknown;
}

export function legacyApp(): LegacyApp {
  return (globalThis as unknown as { MeowPantry: LegacyApp }).MeowPantry;
}
