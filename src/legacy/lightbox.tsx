// 点商品照片看大图。

import { pageMounter } from '../ui/mountPage';
import { Lightbox } from '../ui/dialogs/Lightbox';
import type { LightboxView } from '../ui/dialogs/types';
import { legacyApp } from './globals';
import { coverFrom } from './pantry-cards';

export function installLightbox(): void {
  const app = legacyApp();
  const mount = pageMounter('photoPreviewBackdrop');
  let view: LightboxView = { key: 0, title: '查看商品图片', photos: [], name: '', meta: '', index: 0 };
  const show = (change: Partial<LightboxView> = {}) => {
    view = { ...view, ...change };
    mount(<Lightbox view={view} onShow={index => { if (index !== view.index) show({ index }); }} onClose={close} />);
  };
  function close(): void {
    app.UI.hideModal('photoPreviewBackdrop');
    show({ photos: [] }); // 放掉大图占的内存
  }

  app.UI ??= {} as typeof app.UI;
  Object.assign(app.UI, {
    mountLightbox() {
      show();
      const element = document.getElementById('photoPreviewBackdrop')!;
      element.addEventListener('click', event => { if (event.target === element) close(); });
    },
    openLightbox(item) {
      const { Utils } = app, images = app.getItemImages(item);
      show({
        key: view.key + 1, index: 0, title: `${item.brand || ''} · ${item.name || ''}`, name: item.name || '商品', photos: (images.length ? images : [app.getItemCoverSrc(item)]).map(image => coverFrom(app, image, item)),
        meta: ['生产日期：' + Utils.formatListDate(item.prodDate, '未填写'), '到期日期：' + Utils.formatListDate(item.expDate), item.batchCode && '购入渠道：' + item.batchCode].filter(Boolean).join(' ｜ ')
      });
      app.UI.showModal('photoPreviewBackdrop', 'closeLightboxBtn');
    },
    closeLightbox: close
  } satisfies Partial<typeof app.UI>);
}
