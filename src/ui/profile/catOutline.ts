// 还没有照片时画的小猫线条（80×80）。护照用 HTML 文字拼页面，其他地方用 React，都取这里的图形。

export const catOutline = {
  face: '<path d="M17 33 12 14l20 9a29 29 0 0 1 16 0l20-9-5 19a27 27 0 1 1-46 0Z"/><circle cx="30" cy="39" r="2.5"/><circle cx="50" cy="39" r="2.5"/>',
  smile: '<path d="M37 48q3 3 6 0"/>',
  /** 嘴和胡须。 */
  whiskers: '<path d="M37 48q3 3 6 0M21 47l10 2m-10 4 11-1m27-5-10 2m10 3-11-1"/>'
};
