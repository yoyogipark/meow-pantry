// 护照每一页的内容。翻页时同一页要同时出现在纸的正面、背面和底下，所以这里生成 HTML 文字，由 book.ts 放进各层。

import { displayDate, isCalendarDate } from '../../core/dates';
import { escapeHtml } from '../escapeHtml';
import { catOutline } from '../profile/catOutline';
import { safeId, stampArtwork, stampTextureFilter } from './artwork';
import { stampPlacements } from './layout';
import type { PassportStamp, PassportView } from './types';

export const stampsPerPage = 5;

export const pageCount = (view: PassportView) => 1 + Math.max(1, Math.ceil(view.stamps.length / stampsPerPage));

function paper(content: string, kind: 'identity' | 'stamps', suffix: string, filter = ''): string {
  const patternId = 'passport-wave-' + suffix;
  return `<div class="profile-passport-paper profile-passport-paper--${kind}"><svg class="profile-passport-pattern" aria-hidden="true">` +
    `<defs><pattern id="${patternId}" width="36" height="12" patternUnits="userSpaceOnUse">` +
    '<path d="M0 6C6 0 12 0 18 6S30 12 36 6" fill="none" stroke="var(--pr)" stroke-width="1"/></pattern>' + filter + '</defs>' +
    `<rect width="100%" height="100%" fill="url(#${patternId})"/></svg>${content}</div>`;
}

function photo(url: string): string {
  return url ? `<img src="${escapeHtml(url)}" alt="猫咪照片">`
    : `<span class="profile-photo-placeholder" aria-hidden="true"><svg viewBox="0 0 80 80">${catOutline.face}${catOutline.whiskers}</svg></span>`;
}

const field = (label: string, value: string) =>
  `<div class="profile-passport-field"><small>${label}</small><strong>${escapeHtml(value || '—')}</strong></div>`;

// ---- 识别码（护照底部两行） ----

const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const compactDate = (date: string) => isCalendarDate(date) ? date.replace(/-/g, '') : '00000000';

function nameCode(view: PassportView): string {
  if (view.pinyin) return view.pinyin.replace(/\s+/g, '<');
  return view.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
    .replace(/[^A-Z0-9]+/g, '<').replace(/^<+|<+$/g, '') || 'CAT' + view.ordinal;
}

function codeLine(text: string): string {
  const line = text.slice(0, 44).padEnd(44, '<');
  const characters = Array.from(line, character => `<span aria-hidden="true">${escapeHtml(character)}</span>`).join('');
  return `<span class="profile-passport-mrz-line" role="img" aria-label="${escapeHtml(line)}">${characters}</span>`;
}

function codeLines(view: PassportView): string {
  const sex = view.sex === 'female' ? 'F' : view.sex === 'male' ? 'M' : 'X';
  const today = compactDate(view.today);
  const issued = today === '00000000' ? '000000' : today.slice(6) + months[Number(today.slice(4, 6)) - 1] + today.slice(2, 4);
  return codeLine('P<MEOW<<' + nameCode(view)) +
    codeLine(`MW0001<<<1MEOW${compactDate(view.birthDate).slice(2)}9${sex}<ISSUED${issued}<<`);
}

// ---- 身份页 ----

function sterilizationSeal(view: PassportView, filterId: string): string {
  const label = view.sterilized === true ? '已绝育' : view.sterilized === false ? '未绝育' : '未记录';
  const heading = view.sterilized === true ? 'NEUTERED' : view.sterilized === false ? 'NOT NEUTERED' : 'STATUS';
  const stamp = view.stamps.find(entry => entry.type === 'sterilization');
  const date = stamp ? displayDate(stamp.date) : '';
  const curveId = filterId + '-label-curve';
  return `<span class="profile-passport-stamp" style="--profile-passport-stamp-filter:url(#${filterId})" ` +
    `aria-label="${escapeHtml(label + (date && ' ' + date))}"><svg class="profile-passport-stamp-art" viewBox="0 0 58 58" aria-hidden="true">` +
    `<defs><path id="${curveId}" d="M7 31A22 22 0 0 1 51 31"/></defs>` +
    `<g class="profile-passport-stamp-ink" filter="url(#${filterId})"><circle cx="29" cy="29" r="26"/><circle cx="29" cy="29" r="21.5"/></g>` +
    `<text class="profile-passport-stamp-arc"><textPath href="#${curveId}" startOffset="50%">${heading}</textPath></text>` +
    `<text class="profile-passport-stamp-status" x="29" y="31">${label}</text>` +
    (date && `<text class="profile-passport-stamp-date" x="29" y="43">${escapeHtml(date)}</text>`) + '</svg></span>';
}

function identityPage(view: PassportView, suffix: string): string {
  const filterId = 'passport-seal-texture-' + suffix;
  const sex = view.sex === 'female' ? '母猫' : view.sex === 'male' ? '公猫' : '';
  return paper('<div class="profile-passport-identity"><div class="profile-passport-photo-column">' +
    `<div class="profile-passport-photo"><div class="profile-passport-photo-image">${photo(view.photoUrl)}</div></div>` +
    '<small class="profile-passport-photo-label">IDENTITY PHOTO</small></div><div class="profile-passport-info">' +
    '<div class="profile-passport-name"><small>姓名 / NAME</small><div class="profile-passport-name-line">' +
    `<strong>${escapeHtml(view.name)}</strong>${view.pinyin && `<span>${escapeHtml(view.pinyin)}</span>`}</div></div>` +
    `<div class="profile-passport-row">${field('性别 / SEX', sex)}${field('出生 / BORN', displayDate(view.birthDate))}</div>` +
    `<div class="profile-passport-row">${field('品种 / BREED', view.breed)}${field('毛色 / COLOR', view.coatColor)}</div>` +
    `</div></div><div class="profile-passport-mrz" aria-label="护照识别码">${codeLines(view)}</div>` +
    sterilizationSeal(view, filterId), 'identity', suffix, stampTextureFilter(filterId));
}

// ---- 成长印记页 ----

function stampMarkup(stamp: PassportStamp, position: number, layout: ReturnType<typeof stampPlacements>[number], filterId: string, suffix: string): string {
  const uniqueId = safeId(stamp.id + '-' + suffix + '-' + position);
  const label = escapeHtml(stamp.label + (stamp.age ? '，' + stamp.age + '岁' : '') + '，' + displayDate(stamp.date));
  return `<g class="passport-event-stamp passport-event-stamp--${stamp.type}` +
    `${stamp.age ? ' passport-event-stamp--birthday-age-' + ((stamp.age - 1) % 6 + 1) : ''}" ` +
    `data-stamp-id="${escapeHtml(stamp.id)}" data-stamp-type="${stamp.type}"${stamp.age ? ` data-age="${stamp.age}"` : ''} ` +
    `data-layout-x="${layout.x}" data-layout-y="${layout.y}" data-layout-rotation="${layout.rotation}" data-layout-scale="${layout.scale}" ` +
    `transform="translate(${layout.x} ${layout.y}) rotate(${layout.rotation}) scale(${layout.scale})" role="listitem" aria-label="${label}">` +
    `<title>${label}</title>${stampArtwork(stamp, 'passport-stamp-fade-' + uniqueId, filterId, uniqueId)}</g>`;
}

function stampsPage(view: PassportView, page: number, suffix: string): string {
  const stamps = view.stamps.slice((page - 1) * stampsPerPage, page * stampsPerPage);
  const placements = stampPlacements(stamps);
  const filterId = 'passport-ink-texture-' + suffix;
  const leapBirthday = page === 1 && view.birthDate.slice(5) === '02-29';
  return paper('<div class="passport-stamp-heading"><span class="growth-passport-section-label">MILESTONE COLLECTION</span><h3>成长印记</h3></div>' +
    (stamps.length ? '<svg class="passport-stamp-canvas" viewBox="0 0 340 220" role="list" ' +
      `aria-label="成长印记，第 ${page} 页，共 ${stamps.length} 枚"><defs>${stampTextureFilter(filterId)}</defs>` +
      stamps.map((stamp, index) => stampMarkup(stamp, index, placements[index]!, filterId, suffix)).join('') + '</svg>'
      : '<p class="passport-empty">补充有效出生日期、到家或绝育日期后，成长印记会自动出现在这里。</p>') +
    '<p class="passport-stamp-caption">每一次成长，都值得盖上一枚印章。</p>' +
    (leapBirthday ? '<p class="passport-date-rule">2 月 29 日生日在非闰年按 2 月 28 日作为展示纪念日；真实出生日期不会更改。</p>' : ''),
    'stamps', suffix);
}

/** suffix 让同时出现的几份同一页各用各的图案编号。 */
export function pageContent(view: PassportView, page: number, suffix: string): string {
  return page === 0 ? identityPage(view, suffix) : stampsPage(view, page, suffix);
}

export function band(view: PassportView): string {
  return '<header class="profile-passport-band"><div class="profile-passport-brand"><strong>MEOW PASSPORT</strong></div>' +
    `<span data-passport-page-number>CAT · ${view.ordinal}</span></header>`;
}

/** 翻动中的一面：身份页连同顶部横条一起翻。 */
export function turningPage(view: PassportView, page: number, suffix: string): string {
  return `<div class="growth-passport-flip-page growth-passport-flip-page--${page === 0 ? 'identity' : 'stamps'}" data-page-index="${page}">` +
    (page === 0 ? band(view) : '') + pageContent(view, page, suffix) + '</div>';
}
