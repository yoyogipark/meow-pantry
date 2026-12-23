// 冰箱贴首页里要按实际位置计算的两样装饰：体重圆章和品种小彩旗。
// 拍立得和日历卡都有微小旋转，CSS 只能给近似值，所以画出来以后量一次再调整。

const buntingColors = ['#F9C9A5', '#FBE08F', '#CFE0A0', '#BFD8EC', '#F0C4D0', '#FBE08F', '#F9C9A5'];

function rotation(element: Element): { cos: number; sin: number } | null {
  const match = /matrix\(([^)]+)\)/.exec(getComputedStyle(element).transform || '');
  if (!match) return null;
  const [cos, sin] = match[1]!.split(',').map(Number) as [number, number];
  return { cos, sin };
}

/** 旋转过的卡片在高度 y 处的左边缘。 */
function leftEdgeAt(card: HTMLElement, y: number): number {
  const rect = card.getBoundingClientRect();
  const turn = rotation(card);
  if (!turn) return rect.left;
  const halfWidth = card.offsetWidth / 2, halfHeight = card.offsetHeight / 2;
  const along = ((y - (rect.top + rect.bottom) / 2) + halfWidth * turn.sin) / turn.cos;
  return (rect.left + rect.right) / 2 - halfWidth * turn.cos - Math.max(-halfHeight, Math.min(halfHeight, along)) * turn.sin;
}

/** 圆章的右边缘停在生日日历卡左边 4 的位置。 */
function placeMagnet(board: HTMLElement): void {
  const magnet = board.querySelector<HTMLElement>('.cp-magnet');
  const card = board.querySelector<HTMLElement>('.profile-sticky--birthday')!;
  if (!magnet) return;
  magnet.style.right = '';
  const rect = magnet.getBoundingClientRect(), cardRect = card.getBoundingClientRect();
  if (!rect.width || rect.bottom < cardRect.top || rect.top > cardRect.bottom) return;
  const gap = leftEdgeAt(card, (rect.top + rect.bottom) / 2) - rect.right;
  magnet.style.right = ((parseFloat(getComputedStyle(magnet).right) || 0) - (gap - 4)).toFixed(2) + 'px';
}

const flagWidth = 17, flagGap = 2.5, rowPadding = 6, sag = 11;

/** 绳子左端挂在拍立得左下，右端系在圆章上，旗子沿绳子排开。坐标是拍立得自己的（没有旋转），1 单位 = 1px。 */
function drawBunting(board: HTMLElement): void {
  const box = board.querySelector<HTMLElement>('.fh-bunting');
  const left = board.querySelector<HTMLElement>('.fh-left')!;
  left.style.marginBottom = '';
  if (!box) return;
  const polaroid = box.parentElement!, svg = box.querySelector('svg')!;
  const width = polaroid.offsetWidth, height = polaroid.offsetHeight;
  if (!width || !height) return;
  const letters = Array.from(box.dataset.breed!);

  const magnet = polaroid.querySelector<HTMLElement>('.cp-magnet');
  const anchor = magnet?.offsetWidth ? magnet.offsetParent as HTMLElement : null;
  const seal = magnet && anchor && {
    x: anchor.offsetLeft + magnet.offsetLeft + magnet.offsetWidth / 2, y: anchor.offsetTop + magnet.offsetTop + magnet.offsetWidth / 2, r: magnet.offsetWidth / 2
  };
  const endX = seal ? seal.x - 0.866 * (seal.r - 3) : width - 12;
  const endY = seal ? seal.y + 0.5 * (seal.r - 3) : height - 14;
  // 拍立得转了约 −3°，左端的高度按右端反推，两端在屏幕上才一样高
  const turn = rotation(polaroid);
  const startX = 12;
  const startY = endY + (endX - startX) * Math.tan(turn ? Math.atan2(turn.sin, turn.cos) : 0);

  const chord = endX - startX;
  const controlX = (startX + endX) / 2, controlY = (startY + endY) / 2 + sag * 2;
  const rowLength = (size: number) => letters.length * size + (letters.length - 1) * flagGap;
  const size = rowLength(flagWidth) > chord - rowPadding * 2
    ? Math.max(flagWidth * 0.75, (chord - rowPadding * 2 - (letters.length - 1) * flagGap) / letters.length) : flagWidth;
  const flagHeight = size * 1.65;
  const outline: [number, number][] = [[-size / 2, 0], [size / 2, 0], [size / 2, flagHeight * 0.55], [0, flagHeight], [-size / 2, flagHeight * 0.55]];
  const flagsFrom = (start: number) => letters.map((letter, index) => {
    const x = start + index * (size + flagGap) + size / 2;
    const t = Math.max(0, Math.min(1, (x - startX) / chord));
    const y = (1 - t) * (1 - t) * startY + 2 * t * (1 - t) * controlY + t * t * endY;
    const angle = Math.atan2(2 * (1 - t) * (controlY - startY) + 2 * t * (endY - controlY), chord);
    return { letter, x, y, angle, color: buntingColors[index % buntingColors.length]! };
  });
  const touchesSeal = (flags: ReturnType<typeof flagsFrom>) => seal && flags.some(({ x, y, angle }) => outline.some(([dx, dy]) =>
    Math.hypot(x + dx * Math.cos(angle) - dy * Math.sin(angle) - seal.x, y + dx * Math.sin(angle) + dy * Math.cos(angle) - seal.y) - seal.r < 4));
  // 以名字为中心排开；离圆章不足 4 就整体往左挪
  let start = width / 2 - rowLength(size) / 2;
  while (touchesSeal(flagsFrom(start)) && start > startX + rowPadding) start -= 0.5;

  const draw = (tag: string, attributes: Record<string, string>, ...children: (Node | string)[]) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    node.append(...children);
    return node;
  };
  const n = (value: number) => value.toFixed(1);
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.replaceChildren(
    draw('path', { d: `M${n(startX)} ${n(startY)} Q${n(controlX)} ${n(controlY)} ${n(endX)} ${n(endY)}`, stroke: '#C99A72', 'stroke-width': '1.4', fill: 'none' }),
    draw('circle', { cx: n(startX), cy: n(startY), r: '2.2', fill: '#C99A72' }),
    ...flagsFrom(start).map(flag => draw('g', { transform: `translate(${n(flag.x)} ${n(flag.y)}) rotate(${n(flag.angle * 180 / Math.PI)})` },
      draw('polygon', { points: outline.map(([x, y]) => (x ? n(x) : '0') + ',' + (y ? n(y) : '0')).join(' '), fill: flag.color }),
      draw('text', { x: '0', y: n(flagHeight * 0.38), 'text-anchor': 'middle', 'font-size': n(size * 0.59), 'font-weight': '800', fill: '#6B3E21' }, flag.letter))));

  // 旗子的尖角离底边至少 8，不够就加高左列
  const tip = Math.max(...Array.from(svg.querySelectorAll('g'), flag => flag.getBoundingClientRect().bottom));
  const room = board.getBoundingClientRect().bottom - tip;
  if (room < 8) left.style.marginBottom = 16 + Math.ceil(8 - room) + 'px';
}

export function layoutFridge(board: HTMLElement): void {
  placeMagnet(board);
  drawBunting(board);
}
