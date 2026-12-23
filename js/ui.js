/* 提示气泡、口味库存文字和桌面图标；页面切换在 src/legacy/navigation.ts */
(function (global) {
  'use strict';
  var MP = global.MeowPantry = global.MeowPantry || {};
  var Utils = MP.Utils;
  var UI = MP.UI = MP.UI || {};

  var toastTimer = null;

  UI.showToast = function (msg, icon, placement, action) {
    var el = document.getElementById('toastEl');
    if (!el) return;
    el.innerHTML = Utils.iconLabel(icon, msg);
    el.classList.toggle('toast-box--action', Boolean(action));
    if (action) {
      var copy = document.createElement('span');
      copy.className = 'toast-box__copy';
      while (el.firstChild) copy.appendChild(el.firstChild);
      el.appendChild(copy);
      var button = document.createElement('button');
      button.type = 'button';
      button.textContent = action.label;
      button.addEventListener('click', function () {
        button.disabled = true;
        el.classList.add('hidden-view');
        clearTimeout(toastTimer);
        action.onClick();
      }, { once: true });
      el.appendChild(button);
    }
    el.classList.toggle('toast-box--bottom', placement === 'bottom');
    el.classList.remove('hidden-view');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.add('hidden-view');
    }, action ? 5000 : 2300);
  };

  UI.purchasePackagingLabel = function (pack, unit) {
    return Utils.formatQuantity(pack.count, pack.outerUnit) + '装，' + (pack.outerUnit === unit ? '内包装' : '') +
      '共' + Utils.formatQuantity(pack.count * pack.size, unit);
  };

  UI.flavorStockText = function (item, plain, remainingView) {
    if (!item.flavors) return '';
    return item.flavors.map(function (flavor) {
      var text = flavor.name + ' ' + Utils.formatQuantity(flavor.quantity, remainingView ? '' : item.unit);
      if (Number(flavor.quantity) > 0 && flavor.openedDate) {
        var rest = flavor.openRemainFraction;
        var spec = Utils.parsePortionSpec(Utils.itemPortionSpec(item));
        var left = '';
        if (rest) {
          left = spec && Number(spec[1]) > 0 && (!spec[3] || spec[3] === item.unit)
            ? '，约余' + Utils.formatQuantity(Number(spec[1]) * rest, spec[2])
            : '，余' + Utils.formatPercent(rest * 100);
        }
        text += '（1' + item.unit + '使用中' + left + '）';
      }
      if (plain) return text;
      var escaped = Utils.escapeHtml(text);
      if (remainingView && Number(flavor.quantity) <= 0) {
        escaped = '<s class="flavor-stock-finished" aria-label="' + Utils.escapeHtml(flavor.name + ' 暂无库存') + '">' + escaped + '</s>';
      }
      if (!remainingView) return escaped;
      var badge = MP.getPalatabilityBadgeInfo({ category: item.category, palatability: flavor.palatability });
      var rating = badge
        ? '<span class="flavor-stock-rating" role="img" aria-label="' + Utils.escapeHtml(badge.label) +
          '" title="' + Utils.escapeHtml(badge.label) + '">' +
          '<span aria-hidden="true">' + Utils.escapeHtml(badge.emoji || MP.getPalatabilityEmoji(badge.key)) + '</span></span>'
        : '';
      return '<span class="flavor-stock-entry">' + rating + '<span class="flavor-stock-name">' + escaped + '</span>' +
        (badge ? '' : '<span class="flavor-stock-unrated">未测</span>') + '</span>';
    }).join(remainingView && !plain ? '' : ' · ');
  };

  UI.syncStaticBrandIcons = function () {
    var covers = MP.COVERS || {};
    if (covers.appIcon) {
      var appleIcon = document.getElementById('appleTouchIconLink');
      if (appleIcon && !appleIcon.getAttribute('data-keep-file')) appleIcon.href = covers.appIcon;
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
