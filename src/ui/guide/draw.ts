// 喂养说明图：用画布画成一张图片。上面照猫咪档案首页（拍立得、便签、撕页日历），下面照今日餐单的小食堂（篷布、格子边、磁铁）。
// 图片固定浅色，发给别人时和对方手机的深浅色无关，所以颜色写在这里，不用 tokens.css。

/** 一款粮只写一次；note 用「 · 」连起来。 */
export interface GuideProduct { name: string; note: string[]; photo: CanvasImageSource | null }
/** kind：有几款时写明是哪一款，只有一款时为空。product：上门吃好几款时，照片和名字跟着份量写在同一行。 */
export interface GuidePortion { amount: string; unit: string; kind: string; product: GuideProduct | null }
/** icon：24×24 的线条图标。 */
export interface GuideMeal { slot: GuideSlot; label: string; icon: Path2D | null; portions: GuidePortion[] }
export interface GuideSnack extends GuideProduct { amount: string; unit: string }
export type GuideSlot = 'breakfast' | 'lunch' | 'afternoon' | 'dinner' | 'late_night';
export interface GuidePicture {
  name: string;
  photo: CanvasImageSource | null;
  dates: string;
  days: number;
  /** 「每天吃这些」「每天来两次，喂这些」。 */
  title: string;
  products: GuideProduct[];
  meals: GuideMeal[];
  snacks: GuideSnack[];
  todo: { date: string; text: string }[];
  notes: string[];
}

export const guideWidth = 375;
const ink = '#5A3319', soft = '#8A6D58', accent = '#C2622B', side = 16, inner = 14;
/** check：格子边从浅到深三种颜色；inside：格子边里面的底色。 */
const slots: Record<GuideSlot, { paper: string; ink: string; head: string; check: [string, string, string]; inside: string }> = {
  breakfast: { paper: '#FFF1C2', ink: '#9A7412', head: '#F2C14E', check: ['#FFF3CB', '#FBE6A6', '#F5D77F'], inside: '#FFFBEE' },
  lunch: { paper: '#FFE3CF', ink: '#B5602A', head: '#EE9A5A', check: ['#FFEDE0', '#FBD9C2', '#F5C5A5'], inside: '#FFF8F2' },
  afternoon: { paper: '#E8F2DC', ink: '#5E7F3E', head: '#97BE76', check: ['#EEF6E5', '#D9EAC8', '#C4DDAD'], inside: '#F9FCF5' },
  dinner: { paper: '#DCEBFA', ink: '#3F6FA8', head: '#7FA8DA', check: ['#E6F0FB', '#CFE1F5', '#B4CFEC'], inside: '#F6FAFE' },
  late_night: { paper: '#F2E7EB', ink: '#8E6379', head: '#BE9CB0', check: ['#F6EDF1', '#E9D7E0', '#DBC1CE'], inside: '#FCF8FA' }
};
const heartPath = 'M12 21C3 14.5 1 10.5 1 7a6 6 0 0 1 11-3.3A6 6 0 0 1 23 7c0 3.5-2 7.5-11 14z', mealPath = 'M4 3v6a3 3 0 0 0 6 0V3M7 3v18M19 21V3c-3 1-4.5 4.5-4.5 9H19';
const pawPath = 'M5.5 7.5a2.3 3 0 1 0 .01 0zM18.5 7.5a2.3 3 0 1 0 .01 0zM9.5 2.7a2.3 3.1 0 1 0 .01 0zM14.5 2.7a2.3 3.1 0 1 0 .01 0zM12 11c3.3 0 6.3 3.5 6.3 6.6 0 2.2-1.6 3.2-3.3 3.2-1.2 0-1.9-.6-3-.6s-1.8.6-3 .6c-1.7 0-3.3-1-3.3-3.2C5.7 14.5 8.7 11 12 11z';
const headPath = 'M3 1l7 4.5h10L27 1l2 13.5c.5 5-5 8.5-14 8.5S.5 19.5 1 14.5z';

/** 照片的原始宽高。 */
const sizeOf = (image: CanvasImageSource) => {
  const { naturalWidth, naturalHeight, width, height } = image as HTMLImageElement;
  return { width: naturalWidth || Number(width) || 1, height: naturalHeight || Number(height) || 1 };
};
/** 中文按字断行，英文单词和数字不拆开；一个词比整行还长才拆。 */
export function wrapText(text: string, width: number, measure: (text: string) => number): string[] {
  const lines: string[] = [];
  let line = '';
  const push = (part: string) => {
    if (!line || measure(line + part) <= width) { line += part; return; }
    lines.push(line.trimEnd());
    line = part.trimStart();
  };
  for (const word of text.match(/[\w'’.&-]+|\s+|[^\w\s]/gu) ?? []) {
    if (measure(word) <= width) push(word);
    else for (const letter of word) push(letter);
  }
  if (line.trim()) lines.push(line.trimEnd());
  return lines;
}

class Pen {
  constructor(readonly ctx: CanvasRenderingContext2D, readonly family: string) {}
  font(size: number, weight: number): this { this.ctx.font = `${weight} ${size}px ${this.family}`; return this; }
  width(text: string): number { return this.ctx.measureText(text).width; }
  wrap(text: string, width: number): string[] { return wrapText(text, width, part => this.width(part)); }
  /** 每行画在 lineHeight 正中，返回占的高度。 */
  text(lines: string[], x: number, y: number, lineHeight: number, color: string, align: CanvasTextAlign = 'left'): number {
    const { ctx } = this;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    lines.forEach((line, index) => ctx.fillText(line, x, y + lineHeight * (index + 0.5)));
    return lines.length * lineHeight;
  }
  box(x: number, y: number, width: number, height: number, radius: number | number[], fill: string | CanvasPattern, shadow = 0): void {
    const { ctx } = this;
    ctx.save();
    if (shadow) Object.assign(ctx, { shadowColor: 'rgba(120, 80, 40, .16)', shadowBlur: shadow * 3, shadowOffsetY: shadow * ctx.getTransform().d });
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, radius);
    ctx.fill();
    ctx.restore();
  }
  line(x: number, y: number, width: number, height: number, radius: number, color: string, dash: number[] = []): void {
    const { ctx } = this;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = dash.length ? 1.5 : 1;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, radius);
    ctx.stroke();
    ctx.restore();
  }
  rule(x: number, y: number, width: number, color = '#F2E2CF'): void {
    const { ctx } = this;
    ctx.save();
    Object.assign(ctx, { strokeStyle: color, lineWidth: 1.5 });
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + width, y);
    ctx.stroke();
    ctx.restore();
  }
  icon(path: Path2D, x: number, y: number, size: number, color: string): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size / 24, size / 24);
    Object.assign(ctx, { strokeStyle: color, lineWidth: 2, lineCap: 'round', lineJoin: 'round' });
    ctx.stroke(path);
    ctx.restore();
  }
  /** 绕中心歪一点。 */
  tilt(x: number, y: number, width: number, height: number, degrees: number, draw: () => void): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x + width / 2, y + height / 2);
    ctx.rotate(degrees * Math.PI / 180);
    ctx.translate(-x - width / 2, -y - height / 2);
    draw();
    ctx.restore();
  }
  /** 居中裁剪，铺满。没有照片时留米色底。 */
  photo(image: CanvasImageSource | null, x: number, y: number, width: number, height: number, radius: number): void {
    this.box(x, y, width, height, radius, '#F3E6D6');
    if (!image) return;
    const { ctx } = this, source = sizeOf(image), scale = Math.max(width / source.width, height / source.height), w = width / scale, h = height / scale;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, radius);
    ctx.clip();
    ctx.drawImage(image, (source.width - w) / 2, (source.height - h) / 2, w, h, x, y, width, height);
    ctx.restore();
  }
  shape(path: string, x: number, y: number, scale: number, color: string): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.fillStyle = color;
    ctx.fill(new Path2D(path));
    ctx.restore();
  }
  paw(x: number, y: number, size: number, color: string): void { this.shape(pawPath, x, y, size / 24, color); }
  magnet(x: number, y: number, color: string): void {
    const { ctx } = this;
    ctx.save();
    Object.assign(ctx, { shadowColor: 'rgba(90, 50, 20, .28)', shadowBlur: 6, shadowOffsetY: 2 * ctx.getTransform().d });
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = 'rgba(255, 255, 255, .5)';
    ctx.beginPath();
    ctx.arc(x - 2, y - 2.2, 2, 0, Math.PI * 2);
    ctx.fill();
  }
  /** 零食的爱心磁铁，和今日餐单一样。 */
  heart(x: number, y: number): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x - 8.5, y - 8);
    ctx.scale(17 / 24, 17 / 24);
    ctx.save();
    Object.assign(ctx, { shadowColor: 'rgba(90, 50, 20, .28)', shadowBlur: 6, shadowOffsetY: 2 * ctx.getTransform().d });
    ctx.fillStyle = '#E79AAA';
    ctx.fill(new Path2D(heartPath));
    ctx.restore();
    Object.assign(ctx, { strokeStyle: 'rgba(255, 255, 255, .6)', lineWidth: 2, lineCap: 'round' });
    ctx.stroke(new Path2D('M5 6q1.5-2 3.5-1.5'));
    ctx.restore();
  }
  catMagnet(x: number, y: number, color: string): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x - 14, y - 11);
    ctx.scale(28 / 30, 28 / 30);
    ctx.save();
    Object.assign(ctx, { shadowColor: 'rgba(90, 50, 20, .25)', shadowBlur: 6, shadowOffsetY: 2 * ctx.getTransform().d });
    ctx.fillStyle = color;
    ctx.fill(new Path2D(headPath));
    ctx.restore();
    ctx.fillStyle = 'rgba(255, 255, 255, .6)';
    ctx.beginPath();
    ctx.ellipse(8, 9, 3.4, 2.2, -0.49, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = ctx.strokeStyle = ink;
    for (const eye of [10.5, 19.5]) { ctx.beginPath(); ctx.arc(eye, 14, 1.4, 0, Math.PI * 2); ctx.fill(); }
    ctx.lineWidth = 1.2;
    ctx.lineCap = 'round';
    ctx.stroke(new Path2D('M13.4 17.4q1.6 1.5 3.2 0'));
    ctx.restore();
  }
  tape(x: number, y: number, degrees: number, light: string, dark: string): void {
    const { ctx } = this;
    this.tilt(x, y, 54, 17, degrees, () => {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, 54, 17);
      ctx.clip();
      ctx.fillStyle = light;
      ctx.fillRect(x, y, 54, 17);
      ctx.fillStyle = dark;
      for (let at = x - 20; at < x + 60; at += 15) { ctx.beginPath(); ctx.moveTo(at, y); ctx.lineTo(at + 7.5, y); ctx.lineTo(at + 17.5, y + 17); ctx.lineTo(at + 10, y + 17); ctx.fill(); }
      ctx.restore();
    });
  }
  /** 便签：右下角折一下。 */
  paper(x: number, y: number, width: number, height: number, color: string): void {
    this.box(x, y, width, height, [3, 3, 14, 3], color, 3);
    this.box(x + width - 15, y + height - 15, 15, 15, [12, 0, 14, 0], 'rgba(120, 80, 40, .1)');
  }
  /** 小食堂：白卡片，上边一排遮阳篷。 */
  canteen(y: number, height: number): void {
    const { ctx } = this, width = guideWidth - side * 2, count = 14, wide = width / count;
    this.box(side, y, width, height, 22, '#fff', 2);
    this.line(side, y, width, height, 22, '#F0E2D0');
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(side, y, width, 60, [22, 22, 0, 0]);
    ctx.clip();
    for (let index = 0; index < count; index++) {
      const x = side + index * wide, round = [0, 0, wide / 2, wide / 2];
      this.box(x, y, wide, 25, round, 'rgba(170, 95, 45, .22)');
      this.box(x, y, wide, 24, round, index % 2 ? '#FFF4E6' : '#F7B283');
    }
    ctx.restore();
  }
  /** 一圈 8px 的格子边，里面浅底。 */
  check(x: number, y: number, width: number, height: number, [light, middle, dark]: [string, string, string], inside: string): void {
    const { ctx } = this, size = 8;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, 18);
    ctx.clip();
    ctx.fillStyle = light;
    ctx.fillRect(x, y, width, height);
    for (let row = 0; row * size < height; row++) for (let column = 0; column * size < width; column++) {
      const deep = row % 2 + column % 2;
      if (!deep) continue;
      ctx.fillStyle = deep === 2 ? dark : middle;
      ctx.fillRect(x + column * size, y + row * size, size, size);
    }
    ctx.restore();
    this.box(x + size, y + size, width - size * 2, height - size * 2, 12, inside);
  }
  /** 奶油点点的大卡片，里面一圈缝线。 */
  panel(y: number, height: number): void {
    const { ctx } = this, width = guideWidth - side * 2;
    this.box(side, y, width, height, 22, '#FEF3E8');
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(side, y, width, height, 22);
    ctx.clip();
    ctx.fillStyle = '#F8DEC6';
    for (let dotY = y + 8; dotY < y + height; dotY += 16) for (let dotX = side + 8; dotX < side + width; dotX += 16) { ctx.beginPath(); ctx.arc(dotX, dotY, 1.5, 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
    this.line(side, y, width, height, 22, '#F4DFC9');
    this.line(side + 6, y + 6, width - 12, height - 12, 17, '#F0D3B4', [4, 3]);
  }
  /** 数字大、单位小，写在一起；返回总宽。 */
  amount({ amount, unit }: { amount: string; unit: string }, size: number): { width: number; draw(x: number, y: number, lineHeight: number): void } {
    const small = Math.max(12, Math.round(size * 0.44)), wide = this.font(size, 800).width(amount), width = wide + 2 + this.font(small, 800).width(unit);
    return {
      width,
      draw: (x, y, lineHeight) => {
        const { ctx } = this;
        Object.assign(ctx, { fillStyle: ink, textAlign: 'left', textBaseline: 'alphabetic' });
        this.font(size, 800);
        ctx.fillText(amount, x, y + lineHeight * 0.82);
        this.font(small, 800);
        ctx.fillText(unit, x + wide + 2, y + lineHeight * 0.82);
      }
    };
  }
}

/** 一块内容：先算高，再画。 */
interface Block { height: number; draw(y: number): void }

function header(pen: Pen, { name, photo, dates, days }: GuidePicture): Block {
  let size = 19;
  while (size > 13 && pen.font(size, 800).width(name) > 96) size--;
  const names = pen.font(size, 800).wrap(name, 128), nameHeight = Math.max(36, names.length * (size + 5) + 10);
  const card = { x: side + inner, width: 140, height: 132 + nameHeight }, x = card.x + card.width + 16, width = guideWidth - side - inner - x;
  const pawRows = days <= 14 ? Math.ceil(days / 7) : 0, calendar = 24 + 36 + (pawRows ? 2 + pawRows * 16 : 0) + 6;
  const height = 18 + Math.max(card.height, 76 + 10 + calendar) + 15;
  return {
    height,
    draw(y) {
      const top = y + 18;
      pen.panel(y, height);
      pen.tilt(card.x, top, card.width, card.height, -3, () => {
        pen.box(card.x, top, card.width, card.height, 7, '#fff', 5);
        pen.photo(photo, card.x + 8, top + 8, 124, 124, 4);
        const wide = pen.font(size, 800).width(names[0] ?? ''), middle = card.x + card.width / 2 + (names.length === 1 ? 11 : 0), start = top + 132 + (nameHeight - names.length * (size + 5)) / 2;
        if (names.length === 1) pen.paw(middle - wide / 2 - 23, start + (size + 5) / 2 - 9, 17, '#EE9A5A');
        pen.font(size, 800).text(names, middle, start, size + 5, ink, 'center');
      });
      pen.tape(card.x + 18, top - 13, -4, '#FAEDC5', '#F3DD9B');
      pen.tape(card.x + 88, top - 14, 9, '#DDEBF7', '#BCD7EE');
      pen.tilt(x, top + 2, width, 72, 2, () => {
        pen.paper(x, top + 2, width, 72, '#FCEFB4');
        pen.font(14.5, 800).text(['这几天拜托你啦'], x + 12, top + 17, 21, ink);
        pen.font(11, 500).text(['照着喂就可以'], x + 12, top + 43, 16, '#7A6352');
        pen.magnet(x + width / 2, top + 3, '#E8804A');
      });
      const page = top + 84;
      pen.tilt(x, page, width, calendar, -1.5, () => {
        pen.box(x, page, width, calendar, 10, '#fff', 3);
        pen.box(x, page, width, 24, [10, 10, 0, 0], '#F9DDE3');
        let dateSize = 11.5;
        while (dateSize > 9 && pen.font(dateSize, 700).width(dates) > width - 10) dateSize -= 0.5;
        pen.font(dateSize, 700).text([dates], x + width / 2, page, 24, '#A0596B', 'center');
        const total = pen.amount({ amount: String(days), unit: '天' }, 27);
        total.draw(x + (width - total.width) / 2, page + 26, 33);
        for (let index = 0; pawRows && index < days; index++) {
          const row = Math.floor(index / 7), count = Math.min(7, days - row * 7);
          pen.paw(x + width / 2 - count * 8.5 + (index % 7) * 17 + 2, page + 63 + row * 16, 13, '#E79AAA');
        }
      });
    }
  };
}

/** 格子边餐卡：每款粮的照片、名字和说明。 */
function productCard(pen: Pen, products: GuideProduct[], width: number): Block {
  const { check, inside } = slots.lunch, size = products.length === 1 ? 56 : 42, x = side + inner, start = x + 20 + size + 11, room = x + width - 20 - start;
  const rows = products.map(product => {
    const names = pen.font(15, 800).wrap(product.name, room), notes = pen.font(12, 400).wrap(product.note.join(' · '), room), text = names.length * 20 + (notes.length ? 2 + notes.length * 17 : 0);
    return { product, names, notes, text, height: Math.max(size, text) };
  });
  const height = 20 + rows.reduce((sum, row) => sum + row.height, 0) + (rows.length - 1) * 13 + 17;
  return {
    height,
    draw(y) {
      pen.check(x, y, width, height, check, inside);
      let at = y + 20;
      rows.forEach(({ product, names, notes, text, height: tall }, index) => {
        if (index) pen.rule(x + 20, at - 6.5, width - 40);
        const top = at + (tall - size) / 2, first = at + (tall - text) / 2;
        pen.box(x + 20, top, size, size, 9, '#fff', 2.5);
        pen.photo(product.photo, x + 23, top + 3, size - 6, size - 6, 7);
        const named = pen.font(15, 800).text(names, start, first, 20, ink);
        pen.font(12, 400).text(notes, start, first + named + 2, 17, soft);
        at += tall + 13;
      });
      pen.catMagnet(x + width / 2, y, slots.lunch.head);
    }
  };
}

/** 每顿一张小便签，只写份量。 */
function mealNote(pen: Pen, { slot, label, icon, portions }: GuideMeal, width: number): { height: number; draw(x: number, y: number, height: number, tilt: number): void } {
  const color = slots[slot], rows = portions.map(portion => ({ portion, kinds: portion.kind ? pen.font(11, 500).wrap(portion.kind, width - 8) : [] }));
  return {
    height: 13 + 17 + rows.reduce((sum, row) => sum + 31 + row.kinds.length * 15, 0) + (rows.length - 1) * 5 + 9,
    draw(x, y, height, tilt) {
      pen.tilt(x, y, width, height, tilt, () => {
        const middle = x + width / 2, wide = pen.font(12, 800).width(label), shown = icon && wide + 17 <= width - 8;
        pen.paper(x, y, width, height, color.paper);
        if (shown) pen.icon(icon, middle - (wide + 17) / 2, y + 14.5, 14, color.ink);
        pen.font(12, 800).text([label], middle + (shown ? 8.5 : 0), y + 13, 17, color.ink, 'center');
        let at = y + 30;
        for (const { portion, kinds } of rows) {
          let size = 25;
          while (size > 15 && pen.amount(portion, size).width > width - 8) size--;
          const amount = pen.amount(portion, size);
          amount.draw(middle - amount.width / 2, at + 1, 30);
          at += 31 + pen.font(11, 500).text(kinds, middle, at + 31, 15, '#7A6352', 'center') + 5;
        }
        pen.magnet(middle, y, color.head);
      });
    }
  };
}

/** 上门吃好几款时，每次来一张格子边餐卡：一款一行，照片、名字、份量。 */
function visitCard(pen: Pen, { slot, label, icon, portions }: GuideMeal, x: number, width: number): Block {
  const color = slots[slot], size = 42, start = x + 20 + size + 11;
  const rows = portions.flatMap(({ product, ...portion }) => {
    if (!product) return [];
    const amount = pen.amount(portion, 27), room = x + width - 20 - amount.width - 10 - start;
    const names = pen.font(14, 800).wrap(product.name, room), notes = pen.font(12, 400).wrap(product.note.join(' · '), room), text = names.length * 19 + (notes.length ? 2 + notes.length * 17 : 0);
    return [{ product, amount, names, notes, text, height: Math.max(size, text) }];
  });
  const height = 42 + rows.reduce((sum, row) => sum + row.height, 0) + (rows.length - 1) * 13 + 17;
  return {
    height,
    draw(y) {
      pen.check(x, y, width, height, color.check, color.inside);
      if (icon) pen.icon(icon, x + 20, y + 17, 16, color.ink);
      pen.font(14, 800).text([label], x + (icon ? 40 : 20), y + 15, 20, color.ink);
      let at = y + 42;
      rows.forEach(({ product, amount, names, notes, text, height: tall }, index) => {
        if (index) pen.rule(x + 20, at - 6.5, width - 40, 'rgba(120, 80, 40, .16)');
        const top = at + (tall - size) / 2, first = at + (tall - text) / 2;
        pen.box(x + 20, top, size, size, 9, '#fff', 2.5);
        pen.photo(product.photo, x + 23, top + 3, size - 6, size - 6, 7);
        const named = pen.font(14, 800).text(names, start, first, 19, ink);
        pen.font(12, 400).text(notes, start, first + named + 2, 17, '#7A6352');
        amount.draw(x + width - 20 - amount.width, at + tall / 2 - 16, 32);
        at += tall + 13;
      });
      pen.catMagnet(x + width / 2, y, color.head);
    }
  };
}

function food(pen: Pen, { title, products, meals, snacks }: GuidePicture): Block | null {
  if (!meals.length && !snacks.length) return null;
  const left = side + inner, room = guideWidth - left * 2, gap = 8, width = Math.min(160, (room - gap * (meals.length - 1)) / meals.length);
  const big = products.length ? productCard(pen, products, room) : null, visits = big ? [] : meals.map(meal => visitCard(pen, meal, left, room));
  const notes = big ? meals.map(meal => mealNote(pen, meal, width)) : [], tallest = Math.max(0, ...notes.map(note => note.height));
  const strips = snacks.map(snack => {
    const amount = pen.amount(snack, 21), names = pen.font(12, 700).wrap('零食 · ' + snack.name, room - 84 - amount.width), lines = pen.font(11, 400).wrap(snack.note.join(' · '), room - 84 - amount.width);
    return { snack, amount, names, lines, height: Math.max(48, 14 + names.length * 16 + lines.length * 15) };
  });
  const height = 62 + (big ? 18 + big.height : 0) + visits.reduce((sum, note) => sum + 18 + note.height, 0) + (notes.length ? 16 + tallest : 0) + strips.reduce((sum, strip) => sum + 15 + strip.height, 0) + 14;
  return {
    height,
    draw(y) {
      pen.canteen(y, height);
      pen.box(left, y + 34, 28, 28, 8, '#FFE3CC');
      pen.icon(new Path2D(mealPath), left + 6, y + 40, 16, accent);
      pen.font(16, 800).text([title], left + 38, y + 32, 32, ink);
      let at = y + 62;
      if (big) {
        big.draw(at + 18);
        at += 18 + big.height;
      }
      for (const visit of visits) {
        visit.draw(at + 18);
        at += 18 + visit.height;
      }
      if (notes.length) {
        const start = left + (room - notes.length * width - (notes.length - 1) * gap) / 2;
        // 差不多高的对齐；吃好几样的那顿自己高，旁边的不跟着拉长
        notes.forEach((note, index) => note.draw(start + index * (width + gap), at + 16, tallest - note.height > 20 ? note.height : tallest, [-1.5, 1, -1, 1.2, -1.2][index % 5]!));
        at += 16 + tallest;
      }
      for (const { snack, amount, names, lines, height: tall } of strips) {
        const top = at + 15;
        pen.tilt(left, top, room, tall, 0.6, () => {
          pen.paper(left, top, room, tall, '#FBE3E8');
          pen.box(left + 12, top + tall / 2 - 18, 36, 36, 6, '#fff', 2);
          pen.photo(snack.photo, left + 14, top + tall / 2 - 16, 32, 32, 5);
          const text = top + (tall - names.length * 16 - lines.length * 15) / 2;
          pen.font(12, 700).text(names, left + 58, text, 16, ink);
          pen.font(12, 700).text(['零食'], left + 58, text, 16, '#B0566C');
          pen.font(11, 400).text(lines, left + 58, text + names.length * 16, 15, soft);
          amount.draw(left + room - 18 - amount.width, top + tall / 2 - 14, 28);
          pen.heart(left + room / 2, top);
        });
        at = top + tall;
      }
    }
  };
}

function reminders(pen: Pen, { todo, notes }: GuidePicture): Block | null {
  const cards = [
    { title: '这几天要做', paper: '#E8F2DC', pin: '#97BE76', rows: todo.map(({ date, text }) => ({ mark: date, text })) },
    { title: '请注意', paper: '#EDE8FA', pin: '#A99AD6', rows: notes.map(text => ({ mark: '·', text })) }
  ].filter(card => card.rows.length);
  if (!cards.length) return null;
  const gap = 12, width = (guideWidth - side * 2 - gap * (cards.length - 1)) / cards.length;
  const laid = cards.map(card => {
    const rows = card.rows.map(({ mark, text }) => {
      const indent = pen.font(12, 800).width(mark) + 6;
      return { mark, indent, lines: pen.font(12, 500).wrap(text, width - 24 - indent) };
    });
    return { ...card, rows, height: 16 + 24 + rows.reduce((sum, row) => sum + row.lines.length * 17 + 3, 0) + 12 };
  });
  const height = Math.max(...laid.map(card => card.height));
  return {
    height,
    draw(y) {
      laid.forEach(({ title, paper, pin, rows }, index) => {
        const x = side + index * (width + gap);
        pen.tilt(x, y, width, height, cards.length === 1 ? -0.4 : index ? 1 : -1, () => {
          pen.paper(x, y, width, height, paper);
          pen.font(13.5, 800).text([title], x + 12, y + 15, 20, ink);
          let at = y + 40;
          for (const { mark, indent, lines } of rows) {
            pen.font(12, 800).text([mark], x + 12, at, 17, accent);
            at += pen.font(12, 500).text(lines, x + 12 + indent, at, 17, ink) + 3;
          }
          pen.magnet(x + width / 2, y, pin);
        });
      });
    }
  };
}

export function drawGuide(picture: GuidePicture, family: string, scale = 3): HTMLCanvasElement {
  const canvas = document.createElement('canvas'), pen = new Pen(canvas.getContext('2d')!, family);
  const blocks = [header(pen, picture), food(pen, picture), reminders(pen, picture)].filter(block => block !== null);
  const height = Math.ceil(16 + blocks.reduce((sum, block) => sum + block.height + 14, 0) + 18);
  canvas.width = guideWidth * scale;
  canvas.height = height * scale;
  pen.ctx.scale(scale, scale);
  pen.ctx.fillStyle = '#FBF6EF';
  pen.ctx.fillRect(0, 0, guideWidth, height);
  let y = 16;
  for (const block of blocks) {
    block.draw(y);
    y += block.height + 14;
  }
  pen.font(10, 500).text(['喵喵粮仓'], guideWidth / 2, y - 3, 14, '#BFA48E', 'center');
  return canvas;
}
