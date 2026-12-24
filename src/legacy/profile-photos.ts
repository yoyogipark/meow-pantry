// 档案照片：从本机存储读出来，转成页面能显示的地址；读过的不再读。

import type { LegacyApp } from './globals';

export interface PhotoCache {
  /** 还没读好时返回空，读好后调用 onLoad。 */
  url(id: string | undefined): string;
}

export function photoCache(app: LegacyApp, onLoad: (id: string) => void): PhotoCache {
  const urls = new Map<string, string>();
  const loading = new Set<string>();
  return {
    url(id) {
      if (!id) return '';
      const known = urls.get(id);
      if (known) return known;
      if (!loading.has(id)) {
        loading.add(id);
        app.Storage.attachments.read(id).then(
          ({ blob }) => { urls.set(id, URL.createObjectURL(blob)); },
          () => console.warn('无法读取猫咪档案照片。')
        ).then(() => {
          loading.delete(id);
          if (urls.has(id)) onLoad(id);
        });
      }
      return '';
    }
  };
}
