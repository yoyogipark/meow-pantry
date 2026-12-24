// 混合口味的商品记开封：选口味和日期。

import { openFlavor } from '../actions/stock';
import { toastOpened } from './item-actions';
import { pageMounter } from '../ui/mountPage';
import { FlavorOpenSheet, type FlavorOpenActions } from '../ui/dialogs/FlavorOpenSheet';
import { legacyApp, type LegacyItem } from './globals';
import { buildOpenDate } from './open-date';

export function installFlavorOpen(): void {
  const app = legacyApp();
  const mount = pageMounter('flavorOpenModalBackdrop');
  let key = 0, itemId = '', flavorId = '', date = '', saidDate = '';
  const currentItem = () => app.state.items.find(item => item.id === itemId);

  function show(): void {
    const item = currentItem(), shared = Boolean(item && app.Domain.hasSharedSeal(item));
    const flavors = (item?.flavors ?? []).filter(flavor => Number(flavor.quantity) > 0 && (shared ? !item!.isOpened : !flavor.openedDate));
    const view = buildOpenDate(app, item, date, saidDate);
    mount(<FlavorOpenSheet key={key} actions={actions} view={{
      key, date: view, ready: Boolean(flavorId) && !view.error,
      options: flavors.map(({ id, name, quantity }) => ({ id, name, left: '剩余 ' + app.Utils.formatQuantity(quantity, item!.unit || '件') }))
    }} />);
  }
  function open(item: LegacyItem): void {
    key++;
    itemId = item.id;
    flavorId = '';
    date = saidDate = app.Utils.getTodayStr();
    show();
    app.UI.showModal('flavorOpenModalBackdrop');
  }
  function close(): void {
    itemId = '';
    app.UI.hideModal('flavorOpenModalBackdrop');
  }
  const actions: FlavorOpenActions = {
    choose(id) { flavorId = id; show(); },
    pickDate(day) {
      date = app.Utils.normalizeDateStr(day);
      saidDate = date || saidDate;
      show();
    },
    open() {
      const item = currentItem(), flavor = item && app.Domain.findFlavor(item, flavorId);
      if (!item || !flavor || !date) return;
      const openedDate = date;
      if (!openFlavor(app, item, flavor, openedDate, ok => { if (ok) toastOpened(app, openedDate); })) return;
      app.UI.renderAll();
      close();
    },
    close,
    bindSwipeClose: (sheet, onClose) => app.UI.bindSheetSwipeClose(sheet, onClose)
  };

  app.UI ??= {} as typeof app.UI;
  Object.assign(app.UI, {
    mountFlavorOpen() {
      show();
      const element = document.getElementById('flavorOpenModalBackdrop')!;
      element.addEventListener('click', event => { if (event.target === element) close(); });
    },
    openFlavorOpenModal: open,
    closeFlavorOpenModal: close
  } satisfies Partial<typeof app.UI>);
}
