// 库存页的视图和每页几条，只是显示偏好。但每次保存都要重写全部记录并占住照片仓库，
// 所以等画面更新完再存，连续切换只存一次。
// 等待期间不改 settings，否则别的页面这时保存，会误以为本页有没保存的修改。

import type { LegacyApp, LegacyState } from './globals';

type Prefs = Partial<Pick<LegacyState['settings'], 'pantryDisplayMode' | 'pantryPageSize' | 'compactPantryPageSize'>>;

export function createViewPrefs(app: LegacyApp) {
  let pending: Prefs | null = null, timer = 0;
  function take(): Prefs | null {
    window.clearTimeout(timer);
    const prefs = pending;
    pending = null;
    return prefs;
  }
  function flush(): void {
    if (!pending) return;
    const { settings } = app.state, changed = (Object.keys(pending) as (keyof Prefs)[]).some(key => settings[key] !== pending![key]);
    if (changed && app.Storage.canMutate()) app.Storage.saveToStorage(true);
    else take();
  }
  return {
    /** 保存时由 js/storage.js 取走等待中的偏好，一起写入；切到后台或关掉页面时马上存。 */
    connect(): void {
      app.Storage.takePendingViewPrefs = take;
      document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
      window.addEventListener('pagehide', flush);
    },
    get: <Key extends keyof Prefs>(key: Key) => pending && Object.hasOwn(pending, key) ? pending[key] : app.state.settings[key],
    set<Key extends keyof Prefs>(key: Key, value: Prefs[Key]): void {
      pending = { ...pending, [key]: value };
      window.clearTimeout(timer);
      timer = window.setTimeout(flush, 800);
    }
  };
}
