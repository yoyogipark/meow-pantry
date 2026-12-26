// 喂养说明图：收集这趟要写的内容，画成图片，交给系统分享。图片只在本机生成，不上传。

import { addUp, byVisit, kindNames, mealSlots, planOn, type PlanBook, type PlanFood, type Trip } from '../core/meal-plan';
import type { Cover } from '../ui/components/Photo';
import { GuideSheet, type GuideActions } from '../ui/guide/GuideSheet';
import { drawGuide, type GuidePicture, type GuideProduct, type GuideSnack } from '../ui/guide/draw';
import { pageMounter } from '../ui/mountPage';
import { dueReminders } from './daily-reminders';
import type { LegacyApp } from './globals';
import { correctedAmount } from './feeding-amount';
import { amountText, bookOf, choiceName, choicesFor, keepBook, slotNames } from './meal-plan';
import { foodCover, slotIcon, splitAmount } from './meal-plan-view';
import { countText, shortDate, supplyOf, tripDays } from './trip';

function loadUrl(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = url;
  return image.decode().then(() => image);
}
async function loadBlob(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  try { return await loadUrl(url); } finally { URL.revokeObjectURL(url); }
}
/** 照片读不出来时照样画，只是那里留空。 */
const quiet = (photo: Promise<HTMLImageElement>) => photo.catch(() => null);

export function installGuide(app: LegacyApp) {
  const mount = pageMounter('guideBackdrop'), { Utils } = app;
  let key = 0, opened = false, trip: Trip | null = null, places = true, care = true, visits: 1 | 2 = 2, phone = '', notes = '', saved = '';
  let picture = '', file: File | null = null, failed = false, large = false, timer = 0, drawing = 0, listening = false;

  const photoOf = (cover: Cover) => quiet(cover.photoId ? app.Storage.readPhoto(cover.photoId).then(loadBlob) : loadUrl(cover.src));
  const catPhoto = () => {
    const id = app.state.cats.find(cat => cat.photoAttachmentId)?.photoAttachmentId;
    return quiet(id ? app.Storage.attachments.read(id).then(({ blob }) => loadBlob(blob)) : loadUrl(app.getDefaultCoverSrc({ category: 'supp' })));
  };

  /** 图标在 index.html 的 #ui-… 里，取出线条来画。 */
  function iconPath(name: string): Path2D | null {
    const symbol = document.getElementById('ui-' + name);
    if (!symbol) return null;
    const path = new Path2D();
    for (const part of symbol.querySelectorAll('path, circle, line')) {
      const at = (key: string) => Number(part.getAttribute(key)) || 0;
      if (part.tagName === 'path') path.addPath(new Path2D(part.getAttribute('d') ?? ''));
      else if (part.tagName === 'circle') { path.moveTo(at('cx') + at('r'), at('cy')); path.arc(at('cx'), at('cy'), at('r'), 0, Math.PI * 2); }
      else { path.moveTo(at('x1'), at('y1')); path.lineTo(at('x2'), at('y2')); }
    }
    return path;
  }
  const keyOf = (food: PlanFood) => JSON.stringify([food.category, food.brand, food.name]);
  const portionOf = (food: PlanFood) => { const { number, unit } = splitAmount(amountText(app, food, choicesFor(app, food)[0]?.item.unit)); return { amount: number, unit }; };
  /** total：寄养时写一共带多少；位置只在自己家才有用。 */
  async function productOf(food: PlanFood, total: string, atHome: boolean): Promise<GuideProduct> {
    const choices = choicesFor(app, food), [first] = choices, any = food.category === 'can' && !food.name && new Set(choices.map(choice => choice.item.name)).size > 1;
    const place = atHome && places && String(first?.item.location ?? '').trim();
    return {
      name: any ? '罐头，哪款都行' : food.name || (first ? choiceName(first) : app.CATEGORIES[food.category].label),
      note: [food.soaked && '加温水喂', food.unit === 'scoop' && `1 勺约 ${Utils.formatNumber(food.scoopGrams, 0)}g`, any && '开着的先喂', place && '在' + place, total].filter((text): text is string => Boolean(text)),
      photo: await photoOf(foodCover(app, food, first?.item))
    };
  }
  async function snackOf(food: PlanFood, atHome: boolean): Promise<GuideSnack> {
    const product = await productOf(food, '', atHome);
    return { ...product, ...portionOf(food), note: product.note.length ? product.note : ['想奖励它的时候给'] };
  }
  /** 出门这几天到期的护理和用药；已经过期的也写，算在出发那天。 */
  function todo({ from, to }: Trip): GuidePicture['todo'] {
    const today = Utils.getTodayStr(), within = Math.max(0, Utils.diffDaysBetween(today, to) ?? 0);
    return dueReminders(app, within).map(({ log, product, days }) => {
      const due = Utils.shiftDaysFromDate(today, days), date = due < from ? from : due;
      return { date: `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`, at: date, text: [product.name, app.Domain.getCareType(log) === 'nursing' ? '' : correctedAmount(app, log)].filter(Boolean).join(' ') };
    }).sort((a, b) => a.at.localeCompare(b.at));
  }

  async function collect(current: Trip): Promise<GuidePicture> {
    const book = bookOf(app), plan = current.place === 'host' ? null : book.plans.find(known => known.id === current.planId) ?? planOn(book, current.from);
    const meals = (plan?.meals ?? []).slice().sort((a, b) => mealSlots.indexOf(a.slot) - mealSlots.indexOf(b.slot)), home = current.place === 'home', visited = home ? byVisit(meals, visits) : meals;
    const labelOf = (slot: typeof meals[number]['slot']) => !home ? slotNames[slot] : visited.length === 1 ? '每次来' : slot === 'breakfast' ? '早上来' : '晚上来';
    const iconOf = (slot: typeof meals[number]['slot']) => !home ? slotIcon(app, slot) : visited.length === 1 ? '' : slot === 'breakfast' ? 'sunrise' : 'moon';
    // 同一款粮只写一次；有几款时，小便签上写明是哪一款。上门吃好几款的，每次来喂的写在一起，不用上下对着看
    const days = tripDays(app, current), foods = new Map(meals.flatMap(meal => meal.foods).map(food => [keyOf(food), food])), totals = addUp(meals);
    const kindOf = (food: PlanFood) => foods.size < 2 ? '' : food.name && Array.from(foods.values()).filter(other => other.category === food.category).length > 1 ? food.name : kindNames[food.category as keyof typeof kindNames] ?? '';
    const totalOf = (food: PlanFood) => totals.filter(total => keyOf(total) === keyOf(food)).map(total => countText(app, total.amount * days, supplyOf(app, total).unit)).join(' + ');
    const together = home && foods.size > 1;
    const names = app.state.cats.map(cat => cat.name.trim()).filter(Boolean), last = current.from.slice(0, 7) === current.to.slice(0, 7) ? Number(current.to.slice(8, 10)) + '日' : shortDate(app, current.to);
    return {
      name: names.join('、') || '小猫', photo: await catPhoto(), dates: `${shortDate(app, current.from)} – ${last}`, days,
      title: !home ? '每天吃这些' : visited.length === 1 ? '每天来一次，喂这些' : '每天来两次，喂这些',
      products: together ? [] : await Promise.all(Array.from(foods.values(), food => productOf(food, home ? '' : `${foods.size > 1 ? '' : days + ' 天'}一共约 ${totalOf(food)}`, home))),
      meals: await Promise.all(visited.map(async ({ slot, foods: portions }) => ({
        slot, label: labelOf(slot), icon: iconPath(iconOf(slot)),
        portions: await Promise.all(portions.map(async food => ({ ...portionOf(food), kind: kindOf(food), product: together ? await productOf(food, '', home) : null })))
      }))),
      snacks: plan ? await Promise.all(book.snacks.map(food => snackOf(food, home))) : [],
      todo: care ? todo(current) : [], notes: notes.split('\n').map(line => line.trim()).filter(Boolean), phone: phone.trim()
    };
  }
  async function draw(): Promise<void> {
    const turn = ++drawing;
    try {
      const canvas = drawGuide(await collect(trip!), getComputedStyle(document.body).fontFamily);
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
      if (turn !== drawing || !opened) return;
      if (!blob) throw new Error('图片没有生成');
      if (picture) URL.revokeObjectURL(picture);
      picture = URL.createObjectURL(blob);
      file = new File([blob], '喂养说明.png', { type: 'image/png' });
      failed = false;
    } catch (error) {
      if (turn !== drawing || !opened) return;
      console.error('[Meow Pantry] 喂养说明图没画出来', error);
      failed = true;
    }
    show();
  }
  /** 打字时停一下再画。 */
  function redraw(wait = 0): void {
    clearTimeout(timer);
    timer = window.setTimeout(() => { void draw(); }, wait);
  }

  function way(): 'share' | 'download' | 'press' {
    // 只有 https 才有系统分享；手机上没有时，长按图片保存
    if (file && navigator.canShare?.({ files: [file] })) return 'share';
    return window.matchMedia?.('(pointer: fine)').matches ? 'download' : 'press';
  }
  function show(): void {
    if (!opened || !trip) return;
    const due = todo(trip).length;
    mount(<GuideSheet key={key} actions={actions} view={{ picture, failed, places: trip.place === 'home' ? places : null, care, visits: trip.place === 'home' ? visits : null, careHint: due ? `这几天到期的 ${due} 项` : '', phone, notes, way: way(), large }} />);
  }
  /** 电话和注意事项记住，下次不用重填。 */
  function remember(): void {
    const now = JSON.stringify([phone, notes, places, care, visits]);
    if (now === saved || !app.Storage.canMutate()) return;
    saved = now;
    const book = bookOf(app);
    book.guide = { phone: phone.trim(), notes: notes.trim(), places, care, visits };
    keepBook(app, book);
    app.Storage.saveToStorage(true);
  }
  function close(): void {
    if (!opened) return;
    remember();
    opened = false;
    clearTimeout(timer);
    app.UI.hideModal('guideBackdrop');
    if (picture) URL.revokeObjectURL(picture);
    picture = '';
    file = null;
  }

  const actions: GuideActions = {
    toggle(which, on) {
      if (which === 'places') places = on; else care = on;
      show();
      redraw();
    },
    setVisits(count) {
      visits = count;
      show();
      redraw();
    },
    type(which, text) {
      if (which === 'phone') phone = text; else notes = text;
      show();
      redraw(400);
    },
    send() {
      if (!file) return;
      remember();
      const how = way();
      if (how === 'share') { navigator.share({ files: [file] }).catch(error => { if (error?.name !== 'AbortError') { large = true; show(); } }); return; }
      if (how === 'press') { large = true; show(); return; }
      const link = document.createElement('a');
      link.href = picture;
      link.download = file.name;
      link.click();
    },
    back() { large = false; show(); },
    close,
    bindSwipeClose: (sheet, onClose) => app.UI.bindSheetSwipeClose(sheet, onClose)
  };

  app.UI.closeGuide = close;
  return (book: PlanBook): void => {
    if (!book.trip) return;
    const { guide } = book, allergies = app.state.cats.filter(cat => cat.allergies?.trim());
    key++;
    trip = book.trip;
    opened = true;
    large = failed = false;
    places = guide?.places ?? true;
    care = guide?.care ?? true;
    phone = guide?.phone ?? '';
    notes = guide?.notes ?? allergies.map(cat => (app.state.cats.length > 1 ? cat.name : '') + '过敏：' + cat.allergies!.trim()).join('\n');
    visits = guide?.visits ?? 2;
    saved = JSON.stringify([phone, notes, places, care, visits]);
    const element = document.getElementById('guideBackdrop')!;
    if (!listening) element.addEventListener('click', event => { if (event.target === element) close(); });
    listening = true;
    show();
    app.UI.showModal('guideBackdrop', 'closeGuideBtn');
    redraw();
  };
}
