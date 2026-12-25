// 喂养说明图：用画布画成一张图片，样子照猫咪档案首页（拍立得、便签、撕页日历、磁铁）。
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
  phone: string;
}

export const guideWidth = 375;
const ink = '#5A3319', soft = '#8A6D58', accent = '#C2622B', side = 16, inner = 14;
const slots: Record<GuideSlot, { paper: string; ink: string; head: string }> = {
  breakfast: { paper: '#FFF1C2', ink: '#9A7412', head: '#F2C14E' }, lunch: { paper: '#FFE3CF', ink: '#B5602A', head: '#EE9A5A' },
  afternoon: { paper: '#E8F2DC', ink: '#5E7F3E', head: '#97BE76' }, dinner: { paper: '#DCEBFA', ink: '#3F6FA8', head: '#7FA8DA' },
  late_night: { paper: '#F2E7EB', ink: '#8E6379', head: '#BE9CB0' }
};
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
  while (size > 13 && pen.font(size, 800).width(name) > 116) size--;
  const names = pen.font(size, 800).wrap(name, 122), nameHeight = Math.max(42, names.length * (size + 5) + 14);
  const card = { x: side + inner, width: 166, height: 158 + nameHeight }, x = card.x + card.width + 16, width = guideWidth - side - inner - x;
  const pawRows = days <= 14 ? Math.ceil(days / 7) : 0, calendar = 27 + 40 + (pawRows ? 8 + pawRows * 16 : 0) + 8;
  const height = 20 + Math.max(card.height, 90 + 16 + calendar) + 18;
  return {
    height,
    draw(y) {
      const top = y + 20;
      pen.panel(y, height);
      pen.tilt(card.x, top, card.width, card.height, -3, () => {
        pen.box(card.x, top, card.width, card.height, 7, '#fff', 5);
        pen.photo(photo, card.x + 8, top + 8, 150, 150, 4);
        const wide = pen.font(size, 800).width(names[0] ?? ''), middle = card.x + card.width / 2 + (names.length === 1 ? 11 : 0), start = top + 158 + (nameHeight - names.length * (size + 5)) / 2;
        if (names.length === 1) pen.paw(middle - wide / 2 - 23, start + (size + 5) / 2 - 9, 17, '#EE9A5A');
        pen.font(size, 800).text(names, middle, start, size + 5, ink, 'center');
      });
      pen.tape(card.x + 18, top - 13, -4, '#FAEDC5', '#F3DD9B');
      pen.tape(card.x + 112, top - 15, 9, '#DDEBF7', '#BCD7EE');
      pen.tilt(x, top + 4, width, 86, 2, () => {
        pen.paper(x, top + 4, width, 86, '#FCEFB4');
        pen.font(14.5, 800).text(['这几天', '拜托你啦'], x + 12, top + 17, 21, ink);
        pen.font(11, 500).text(['照着喂就可以'], x + 12, top + 62, 16, '#7A6352');
        pen.magnet(x + width / 2, top + 5, '#E8804A');
      });
      const page = top + 106;
      pen.tilt(x, page, width, calendar, -1.5, () => {
        pen.box(x, page, width, calendar, 10, '#fff', 3);
        pen.box(x, page, width, 27, [10, 10, 0, 0], '#F9DDE3');
        let dateSize = 11.5;
        while (dateSize > 9 && pen.font(dateSize, 700).width(dates) > width - 10) dateSize -= 0.5;
        pen.font(dateSize, 700).text([dates], x + width / 2, page, 27, '#A0596B', 'center');
        const total = pen.amount({ amount: String(days), unit: '天' }, 29);
        total.draw(x + (width - total.width) / 2, page + 31, 36);
        for (let index = 0; pawRows && index < days; index++) {
          const row = Math.floor(index / 7), count = Math.min(7, days - row * 7);
          pen.paw(x + width / 2 - count * 8.5 + (index % 7) * 17 + 2, page + 73 + row * 16, 13, '#E79AAA');
        }
      });
    }
  };
}

/** 白色大便签：每款粮的照片、名字和说明。 */
function productNote(pen: Pen, products: GuideProduct[], width: number): Block & { x: number } {
  const single = products.length === 1, size = single ? 62 : 48, x = side + inner, room = width - 28 - size - 12;
  const rows = products.map(product => {
    const names = pen.font(16, 800).wrap(product.name, room), notes = pen.font(12, 400).wrap(product.note.join(' · '), room);
    return { product, names, notes, text: names.length * 21 + (notes.length ? 2 + notes.length * 17 : 0) };
  }).map(row => ({ ...row, height: Math.max(size, row.text) }));
  const height = 18 + rows.reduce((sum, row) => sum + row.height, 0) + (rows.length - 1) * 19 + 14;
  return {
    x, height,
    draw(y) {
      pen.tilt(x, y, width, height, -0.6, () => {
        pen.paper(x, y, width, height, '#fff');
        let at = y + 18;
        rows.forEach(({ product, names, notes, text, height: tall }, index) => {
          if (index) pen.rule(x + 14, at - 9.5, width - 28);
          const top = at + (tall - size) / 2;
          pen.box(x + 14, top, size, size, 9, '#fff', 2.5);
          pen.photo(product.photo, x + 17, top + 3, size - 6, size - 6, 7);
          const start = at + (tall - text) / 2, named = pen.font(16, 800).text(names, x + 26 + size, start, 21, ink);
          pen.font(12, 400).text(notes, x + 26 + size, start + named + 2, 17, soft);
          at += tall + 19;
        });
        pen.catMagnet(x + width / 2, y, '#EE9A5A');
      });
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

/** 上门吃好几款时，每次来一张横的大便签：一款一行，照片、名字、份量。 */
function visitNote(pen: Pen, { slot, label, icon, portions }: GuideMeal, x: number, width: number): { height: number; draw(y: number, tilt: number): void } {
  const color = slots[slot], size = 48, start = x + 14 + size + 11;
  const rows = portions.flatMap(({ product, ...portion }) => {
    if (!product) return [];
    const amount = pen.amount(portion, 27), room = x + width - 14 - amount.width - 10 - start;
    const names = pen.font(14, 800).wrap(product.name, room), notes = pen.font(12, 400).wrap(product.note.join(' · '), room), text = names.length * 19 + (notes.length ? 2 + notes.length * 17 : 0);
    return [{ product, amount, names, notes, text, height: Math.max(size, text) }];
  });
  const height = 47 + rows.reduce((sum, row) => sum + row.height, 0) + (rows.length - 1) * 19 + 17;
  return {
    height,
    draw(y, tilt) {
      pen.tilt(x, y, width, height, tilt, () => {
        pen.paper(x, y, width, height, color.paper);
        if (icon) pen.icon(icon, x + 14, y + 19, 16, color.ink);
        pen.font(14, 800).text([label], x + (icon ? 34 : 14), y + 17, 20, color.ink);
        let at = y + 47;
        rows.forEach(({ product, amount, names, notes, text, height: tall }, index) => {
          if (index) pen.rule(x + 14, at - 9.5, width - 28, 'rgba(120, 80, 40, .16)');
          const top = at + (tall - size) / 2, first = at + (tall - text) / 2;
          pen.box(x + 14, top, size, size, 9, '#fff', 2.5);
          pen.photo(product.photo, x + 17, top + 3, size - 6, size - 6, 7);
          const named = pen.font(14, 800).text(names, start, first, 19, ink);
          pen.font(12, 400).text(notes, start, first + named + 2, 17, '#7A6352');
          amount.draw(x + width - 14 - amount.width, at + tall / 2 - 16, 32);
          at += tall + 19;
        });
        pen.catMagnet(x + width / 2, y, color.head);
      });
    }
  };
}

function food(pen: Pen, { title, products, meals, snacks }: GuidePicture): Block | null {
  if (!meals.length && !snacks.length) return null;
  const left = side + inner, room = guideWidth - left * 2, gap = 8, width = Math.min(160, (room - gap * (meals.length - 1)) / meals.length);
  const big = products.length ? productNote(pen, products, room) : null, visits = big ? [] : meals.map(meal => visitNote(pen, meal, left, room));
  const notes = big ? meals.map(meal => mealNote(pen, meal, width)) : [], tallest = Math.max(0, ...notes.map(note => note.height));
  const strips = snacks.map(snack => {
    const amount = pen.amount(snack, 21), names = pen.font(12, 700).wrap('零食 · ' + snack.name, room - 84 - amount.width), lines = pen.font(11, 400).wrap(snack.note.join(' · '), room - 84 - amount.width);
    return { snack, amount, names, lines, height: Math.max(54, 18 + names.length * 16 + lines.length * 15) };
  });
  const height = 52 + (big ? 24 + big.height : 0) + visits.reduce((sum, note) => sum + 24 + note.height, 0) + (notes.length ? 20 + tallest : 0) + strips.reduce((sum, strip) => sum + 18 + strip.height, 0) + 20;
  return {
    height,
    draw(y) {
      pen.panel(y, height);
      pen.tape(guideWidth - side - 84, y - 8, -3, '#FBE1E7', '#F3C2CE');
      const wide = pen.font(15, 800).width(title) + 48;
      pen.tilt(left + 2, y + 20, wide, 32, -1.5, () => {
        pen.box(left + 2, y + 20, wide, 32, 7, '#FFE3CC', 1.5);
        pen.paw(left + 13, y + 28, 15, accent);
        pen.font(15, 800).text([title], left + 34, y + 20, 32, ink);
      });
      let at = y + 52;
      if (big) {
        big.draw(at + 24);
        at += 24 + big.height;
      }
      visits.forEach((note, index) => {
        note.draw(at + 24, index % 2 ? 0.5 : -0.6);
        at += 24 + note.height;
      });
      if (notes.length) {
        const start = left + (room - notes.length * width - (notes.length - 1) * gap) / 2;
        // 差不多高的对齐；吃好几样的那顿自己高，旁边的不跟着拉长
        notes.forEach((note, index) => note.draw(start + index * (width + gap), at + 20, tallest - note.height > 20 ? note.height : tallest, [-1.5, 1, -1, 1.2, -1.2][index % 5]!));
        at += 20 + tallest;
      }
      for (const { snack, amount, names, lines, height: tall } of strips) {
        const top = at + 18;
        pen.tilt(left, top, room, tall, 0.6, () => {
          pen.paper(left, top, room, tall, '#FBE3E8');
          pen.box(left + 12, top + tall / 2 - 18, 36, 36, 6, '#fff', 2);
          pen.photo(snack.photo, left + 14, top + tall / 2 - 16, 32, 32, 5);
          const text = top + (tall - names.length * 16 - lines.length * 15) / 2;
          pen.font(12, 700).text(names, left + 58, text, 16, ink);
          pen.font(12, 700).text(['零食'], left + 58, text, 16, '#B0566C');
          pen.font(11, 400).text(lines, left + 58, text + names.length * 16, 15, soft);
          amount.draw(left + room - 18 - amount.width, top + tall / 2 - 14, 28);
          pen.magnet(left + room / 2, top, '#E79AAA');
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

function contact(pen: Pen, { phone }: GuidePicture): Block | null {
  if (!phone) return null;
  const width = guideWidth - side * 2;
  return {
    height: 48,
    draw(y) {
      pen.box(side, y, width, 48, [22, 12, 12, 22], '#fff');
      pen.line(side, y, width, 48, 18, '#EBCBA8', [4, 3]);
      pen.ctx.fillStyle = '#EE9A5A';
      pen.ctx.beginPath();
      pen.ctx.arc(side + 18, y + 24, 4.5, 0, Math.PI * 2);
      pen.ctx.fill();
      pen.font(12.5, 700).text(['有事找我'], side + 34, y, 48, '#8A5A3A');
      let size = 18;
      while (size > 12 && pen.font(size, 800).width(phone) > width - 118) size--;
      pen.font(size, 800).text([phone], side + width - 18, y, 48, ink, 'right');
    }
  };
}

export function drawGuide(picture: GuidePicture, family: string, scale = 3): HTMLCanvasElement {
  const canvas = document.createElement('canvas'), pen = new Pen(canvas.getContext('2d')!, family);
  const blocks = [header(pen, picture), food(pen, picture), reminders(pen, picture), contact(pen, picture)].filter(block => block !== null);
  const height = Math.ceil(22 + blocks.reduce((sum, block) => sum + block.height + 20, 0) + 22);
  canvas.width = guideWidth * scale;
  canvas.height = height * scale;
  pen.ctx.scale(scale, scale);
  pen.ctx.fillStyle = '#FBF6EF';
  pen.ctx.fillRect(0, 0, guideWidth, height);
  let y = 22;
  for (const block of blocks) {
    block.draw(y);
    y += block.height + 20;
  }
  pen.font(10, 500).text(['喵喵粮仓'], guideWidth / 2, y - 6, 14, '#BFA48E', 'center');
  return canvas;
}
