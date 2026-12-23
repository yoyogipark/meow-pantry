// 印章在一页里的摆放：先按固定的位置表给出理想位置，再按实际画出来的大小移动，保证不重叠、不出界。

import type { PassportStamp } from './types';

const viewHeight = 220;
/** 印章放大或缩小到大约同样的面积。 */
const referenceArea = 112 * 79;

export interface Placement { x: number; y: number; rotation: number; scale: number }
type StampKind = Pick<PassportStamp, 'type' | 'age'>;
type Point = { x: number; y: number };
interface Bounds { left: number; right: number; top: number; bottom: number }

/** 1–5 枚印章时各自的位置和角度，按 340×220 的画布。 */
const slots: [x: number, y: number, rotation: number][][] = [
  [[170, 105, -3]],
  [[115, 96, -3], [225, 96, 4]],
  [[60, 92, -3], [170, 92, 4], [280, 92, 3]],
  [[60, 55, -3], [280, 55, 4], [60, 145, 3], [280, 145, -3]],
  [[58, 62, -3], [170, 62, 4], [282, 62, 3], [112, 160, -3], [228, 160, -3]]
];

/** 满 5 枚时，出生、到家、绝育放上排，1 岁和 2 岁生日放下排；其余补空位。 */
function slotOrder(stamps: StampKind[]): number[] {
  if (stamps.length !== 5) return stamps.map((_, index) => index);
  const preferred = stamps.map(stamp => stamp.type === 'birthday' ? (stamp.age === 1 ? 3 : stamp.age === 2 ? 4 : -1)
    : { birth: 0, arrival: 1, sterilization: 2 }[stamp.type]);
  const free = [0, 1, 2, 3, 4].filter(slot => !preferred.includes(slot));
  return preferred.map(slot => slot >= 0 ? slot : free.shift()!);
}

function rotationOf(stamp: StampKind, fallback: number): number {
  if (stamp.type === 'birthday') return stamp.age === 1 ? 9 : stamp.age === 2 ? -8 : fallback;
  return { birth: -13, arrival: 8, sterilization: 11 }[stamp.type];
}

export function stampPlacements(stamps: StampKind[], width = 340, height = viewHeight): Placement[] {
  const layout = slots[stamps.length - 1] ?? [];
  const order = slotOrder(stamps);
  return stamps.map((stamp, index) => {
    const [x, y, rotation] = layout[order[index]!]!;
    return { x: x * (width / 340), y: y * (height / viewHeight), rotation: rotationOf(stamp, rotation), scale: 1 };
  });
}

/** 旋转、缩放后的四个角（四周多留 2），以及外接的范围。 */
function transformBox(box: { x: number; y: number; width: number; height: number }, rotation: number, scale: number): Bounds & { points: Point[] } {
  const angle = rotation * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const left = box.x - 2, right = box.x + box.width + 2, top = box.y - 2, bottom = box.y + box.height + 2;
  const points = [[left, top], [right, top], [right, bottom], [left, bottom]].map(corner => {
    const x = corner[0]! * scale, y = corner[1]! * scale;
    return { x: x * cos - y * sin, y: x * sin + y * cos };
  });
  const xs = points.map(point => point.x), ys = points.map(point => point.y);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys), points };
}

/** 两个凸多边形是否重叠：能找到一条把两边分开的直线就不重叠。 */
function overlaps(left: Point[], right: Point[]): boolean {
  const separatedBy = (polygon: Point[]) => polygon.some((point, index) => {
    const next = polygon[(index + 1) % polygon.length]!;
    let axisX = -(next.y - point.y), axisY = next.x - point.x;
    const length = Math.sqrt(axisX * axisX + axisY * axisY);
    if (!length) return false;
    axisX /= length;
    axisY /= length;
    const project = (points: Point[]) => points.map(vertex => vertex.x * axisX + vertex.y * axisY);
    const first = project(left), second = project(right);
    return Math.max(...first) <= Math.min(...second) + 0.5 || Math.max(...second) <= Math.min(...first) + 0.5;
  });
  return !separatedBy(left) && !separatedBy(right);
}

interface Item {
  stamp: SVGGraphicsElement;
  index: number;
  box: DOMRect;
  placement: Placement;
  bounds: ReturnType<typeof transformBox>;
  dateBottom: number;
  area: number;
}
interface Position extends Point { item: Item; translateX: number; translateY: number; bounds: Bounds; polygon: Point[] }

function measure(stamps: SVGGraphicsElement[], width: number): Item[] {
  const placements = stampPlacements(stamps.map(stamp => ({
    type: stamp.dataset.stampType as PassportStamp['type'], age: Number(stamp.dataset.age) || undefined
  })), width);
  return stamps.map((stamp, index) => {
    const box = stamp.getBBox();
    const placement = placements[index]!;
    const type = stamp.dataset.stampType;
    const area = (box.width + 4) * (box.height + 4);
    if (Number.isFinite(area) && area > 0) {
      placement.scale = (type === 'sterilization' ? 1.1 : type === 'birthday' ? 1.05 : 1) * Math.sqrt(referenceArea / area);
      if (stamps.length === 5 && type !== 'sterilization') placement.scale *= 0.9;
    }
    const date = stamp.querySelector<SVGGraphicsElement>('.passport-stamp-date')!;
    return {
      stamp, index, box, placement,
      bounds: transformBox(box, placement.rotation, placement.scale),
      dateBottom: transformBox(date.getBBox(), placement.rotation, placement.scale).bottom,
      area: box.width * box.height * placement.scale * placement.scale
    };
  });
}

/** 这枚印章所有放得下的位置，离理想位置近的在前。 */
function candidates(item: Item, placed: Position[], width: number, usableBottom: number, gap: number): Position[] {
  const { bounds, placement } = item;
  const halfWidth = (bounds.right - bounds.left) / 2, halfHeight = (bounds.bottom - bounds.top) / 2;
  const offsetX = (bounds.left + bounds.right) / 2, offsetY = (bounds.top + bounds.bottom) / 2;
  const minX = offsetX - bounds.left, maxX = width - bounds.right + offsetX;
  const minY = offsetY - bounds.top;
  const maxY = Math.min(viewHeight - bounds.bottom + offsetY, usableBottom - item.dateBottom + offsetY);
  const xs = [minX, maxX, placement.x, width / 2], ys = [minY, maxY, placement.y, viewHeight / 2];
  for (const other of placed) {
    xs.push(other.bounds.right + gap + halfWidth - offsetX, other.bounds.left - gap - halfWidth - offsetX);
    ys.push(other.bounds.bottom + gap + halfHeight - offsetY, other.bounds.top - gap - halfHeight - offsetY);
  }
  for (let x = minX; x <= maxX; x += 8) xs.push(x);
  for (let y = minY; y <= maxY; y += 8) ys.push(y);
  const found: (Position & { score: number })[] = [];
  for (const x of xs) for (const y of ys) {
    if (x < minX - 0.01 || x > maxX + 0.01 || y < minY - 0.01 || y > maxY + 0.01) continue;
    const translateX = x - offsetX, translateY = y - offsetY;
    const polygon = bounds.points.map(point => ({ x: point.x + translateX, y: point.y + translateY }));
    if (placed.some(other => overlaps(polygon, other.polygon))) continue;
    found.push({
      item, x, y, translateX, translateY, polygon,
      bounds: { left: bounds.left + translateX, right: bounds.right + translateX, top: bounds.top + translateY, bottom: bounds.bottom + translateY },
      score: (x - placement.x) ** 2 + (y - placement.y) ** 2
    });
  }
  return found.sort((a, b) => a.score - b.score || a.y - b.y || a.x - b.x);
}

function arrange(items: Item[], width: number, scalePerUnit: number, svgHeight: number): Position[] | null {
  // 满 5 枚时先放最瘦高的那枚，其余按顺序；不满时大的先放
  const tallest = items.length === 5
    ? items.reduce((current, item) => item.box.height / item.box.width > current.box.height / current.box.width ? item : current) : null;
  const queue = items.slice().sort((a, b) => {
    if (tallest && (a === tallest || b === tallest)) return a === tallest ? -1 : 1;
    return tallest ? a.index - b.index : b.area - a.area || a.index - b.index;
  });
  const placed: Position[] = [];
  const placeNext = (index: number): boolean => {
    const item = queue[index];
    if (!item) return true;
    for (const candidate of candidates(item, placed, width, (svgHeight - 16) / scalePerUnit, 6 / scalePerUnit)) {
      placed.push(candidate);
      if (placeNext(index + 1)) return true;
      placed.pop();
    }
    return false;
  };
  return placeNext(0) ? placed : null;
}

const layoutAttributes = ['transform', 'data-layout-x', 'data-layout-y', 'data-layout-rotation', 'data-layout-scale'];
/** 同样的印章、同样的尺寸不重复计算，翻回来时位置也不会变。 */
const measuredLayouts = new Map<string, string[][]>();
const stampsIn = (canvas: Element) => Array.from(canvas.querySelectorAll<SVGGraphicsElement>('.passport-event-stamp'));

export function positionStamps(canvas: SVGSVGElement | null): void {
  if (!canvas) return;
  const { width: svgWidth, height: svgHeight } = canvas.getBoundingClientRect();
  if (!svgWidth || !svgHeight) return;
  const stamps = stampsIn(canvas);
  const width = Math.ceil(svgWidth / svgHeight * viewHeight);
  canvas.setAttribute('viewBox', `0 0 ${width} ${viewHeight}`);
  const key = JSON.stringify([svgWidth.toFixed(2), svgHeight.toFixed(2),
    stamps.map(stamp => [stamp.dataset.stampId, stamp.dataset.stampType, stamp.dataset.age, stamp.textContent])]);
  const known = measuredLayouts.get(key);
  if (known) {
    stamps.forEach((stamp, index) => layoutAttributes.forEach((name, at) => stamp.setAttribute(name, known[index]![at]!)));
    return;
  }
  const positions = arrange(measure(stamps, width), width, svgHeight / viewHeight, svgHeight);
  if (!positions) {
    console.error('Passport stamp layout could not fit without clipping or overlap.', stamps.map(stamp => stamp.dataset.stampId));
    return;
  }
  for (const { item: { stamp, placement }, x, y, translateX, translateY } of positions) {
    const values = [`translate(${translateX.toFixed(2)} ${translateY.toFixed(2)}) rotate(${placement.rotation}) scale(${placement.scale})`,
      x.toFixed(2), y.toFixed(2), String(placement.rotation), placement.scale.toFixed(3)];
    layoutAttributes.forEach((name, index) => stamp.setAttribute(name, values[index]!));
  }
  measuredLayouts.set(key, stamps.map(stamp => layoutAttributes.map(name => stamp.getAttribute(name)!)));
  if (measuredLayouts.size > 32) measuredLayouts.delete(measuredLayouts.keys().next().value!);
}

/** 纸的正反面和它对应的那一页，印章位置要一样。 */
export function copyStampLayout(source: Element, target: Element): void {
  const from = source.querySelector('.passport-stamp-canvas'), to = target.querySelector('.passport-stamp-canvas');
  if (!from || !to) return;
  to.setAttribute('viewBox', from.getAttribute('viewBox')!);
  const originals = stampsIn(from);
  stampsIn(to).forEach((stamp, index) => {
    for (const name of layoutAttributes) stamp.setAttribute(name, originals[index]!.getAttribute(name)!);
  });
}
