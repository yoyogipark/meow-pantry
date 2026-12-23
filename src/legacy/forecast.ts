// 让旧代码照旧用 MeowPantry.Forecast：补上「没传日期就用今天」，再交给 core 计算。

import { createForecast, RESTOCK_DAYS, unitGrams, type FoodCategory, type ForecastItem } from '../core/forecast';
import { legacyApp } from './globals';

export function installForecast(): void {
  const app = legacyApp();
  const { Utils } = app;
  const forecast = createForecast({
    daysUntil: (date, today) => Utils.diffDaysFromToday(date, today),
    openShelfDaysRemaining: (openedDate, limit, today) => Utils.openShelfDaysRemaining(openedDate, limit, today),
    countsAsMeal: item => Utils.countsAsMeal(item)
  });
  (app as { Forecast: unknown }).Forecast = {
    RESTOCK_DAYS,
    unitGrams,
    batchStock: (item: ForecastItem | null, today?: string) =>
      forecast.batchStock(item, today || Utils.getLocalTodayStr()),
    expiryRisk: (item: ForecastItem | null, dailyGrams: unknown, today?: string) =>
      forecast.expiryRisk(item, dailyGrams, today || Utils.getLocalTodayStr()),
    compute: (items: ForecastItem[], _history: unknown, dailyFeedGrams: Partial<Record<FoodCategory, unknown>>,
      today?: string, expiryToday?: string) =>
      forecast.compute(items, dailyFeedGrams, expiryToday || today || Utils.getLocalTodayStr())
  };
}
