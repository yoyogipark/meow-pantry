// 护照印章的图案（SVG）。整段画好再放进页面，翻页时同一枚印章会同时出现在几层纸上。

import { displayDate } from '../../core/dates';
import { escapeHtml } from '../escapeHtml';
import type { PassportStamp } from './types';

export function stampTextureFilter(filterId: string): string {
  return `<filter id="${filterId}" x="-10%" y="-10%" width="120%" height="120%" ` +
    `color-interpolation-filters="sRGB">` +
    `<feTurbulence type="fractalNoise" baseFrequency=".68" numOctaves="3" seed="24" result="grain"/>` +
    `<feColorMatrix in="grain" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1.65 -.05" result="grain-mask"/>` +
    `<feComposite in="SourceGraphic" in2="grain-mask" operator="in"/>` +
    `</filter>`;
}

export function safeId(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, '-');
}

function stampText(value: string, x: number, y: number, size: number, className: string, extra = ''): string {
  return `<text class="${className}" x="${x}" y="${y}" font-size="${size}" text-anchor="middle"${extra ? ` ${extra}` : ''  }>${escapeHtml(value)}</text>`;
}

function stampCatFace(): string {
  return '<g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">' +
    '<path d="M-16 0L-18 -17L-8 -10Q0 -13 8 -10L18 -17L16 0Q14 13 0 13Q-14 13 -16 0Z"/>' +
    '<path d="M-10 -2Q-7 2 -4 -2M4 -2Q7 2 10 -2M-3 5Q0 8 3 5M-21 3L-13 5M21 3L13 5M-21 9L-13 8M21 9L13 8"/>' +
    '</g>';
}

function birthdayOrdinal(age: number): string {
  const suffix = age % 100 >= 11 && age % 100 <= 13 ? 'th' :
    age % 10 === 1 ? 'st' : age % 10 === 2 ? 'nd' : age % 10 === 3 ? 'rd' : 'th';
  return age + suffix;
}

function birthdayDrawing(stamp: PassportStamp, fadeId: string, textureId: string): string {
  const age = stamp.age || 1;
  const fadedOutline = `url(#${fadeId})`;
  const texture = `url(#${textureId})`;
  if (age === 1) {
    return `<g class="passport-stamp-ink" filter="${texture}">` +
      `<path d="M-36 15C-48 1-44-22-25-34-11-44 11-44 25-34 44-22 48 1 36 15M-32 12C-41 0-38-18-22-28-10-37 10-37 22-28 38-18 41 0 32 12" fill="none" stroke="${fadedOutline}" stroke-width="2.1" stroke-linecap="round"/>` +
      `<g transform="translate(0 -12) scale(.92)"><path d="M-12-22h24v8h-24zM-15-14h30v3h-30zM-8-22v-7m8 7v-7m8 7v-7m-8-1c-2-3 2-4 0-7m-8 7c-2-3 2-4 0-7m16 7c-2-3 2-4 0-7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></g>` +
      `<path d="M-30-2l2 4 4 2-4 2-2 4-2-4-4-2 4-2zM30-2l2 4 4 2-4 2-2 4-2-4-4-2 4-2z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>` +
      `</g>${stampText('1st', 0, 7, 28, 'passport-stamp-number', `font-style="italic" filter="${texture}"`)}${stampText('BIRTHDAY', 0, 29, 8.5, 'passport-stamp-copy passport-stamp-copy--spaced')}${stampText(displayDate(stamp.date), 0, 46, 9.5, 'passport-stamp-date')}`;
  }
  if (age === 2) {
    return `<g class="passport-stamp-ink" filter="${texture}">` +
      `<path d="M-18-27l-5-9 11 4 12-8 12 8 11-4-5 9zM-16-27h32" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>` +
      `<path d="M-49-6v-10q0-8 8-8h82q8 0 8 8v10M49 7v9q0 8-8 8h-82q-8 0-8-8V7M-49-6v-3M49 7v3" fill="none" stroke="${fadedOutline}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path d="M-42 0l2 4 4 2-4 2-2 4-2-4-4-2 4-2zM42 0l2 4 4 2-4 2-2 4-2-4-4-2 4-2z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>` +
      `</g>${stampText('HAPPY BIRTHDAY', 0, -17, 6.3, 'passport-stamp-copy passport-stamp-copy--spaced', 'letter-spacing=".3"')}${stampText('2nd', 0, 15, 28, 'passport-stamp-number', `font-style="italic" filter="${texture}"`)}${stampText(displayDate(stamp.date), 0, 45, 10, 'passport-stamp-date')}`;
  }
  const cycle = (age - 3) % 6;
  const shape = [
    `<circle cx="0" cy="0" r="36" fill="none" stroke="${fadedOutline}" stroke-width="2"/><path transform="translate(0 -22) scale(.38)" d="m0-27 6 12 13 2-9 9 2 13-12-6-12 6 2-13-9-9 13-2z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>`,
    `<rect x="-39" y="-30" width="78" height="62" rx="4" fill="none" stroke="${fadedOutline}" stroke-width="2"/><path transform="translate(0 -22) scale(.42)" d="M-18-20h36v34h-36zM0-20v34m-18-22h36m-18-12c-14-14-20 1 0 12 20-11 14-26 0-12Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>`,
    `<path d="M0-39c8 10 15 13 27 14-3 12-10 23-27 34-17-11-24-22-27-34 12-1 19-4 27-14Z" fill="none" stroke="${fadedOutline}" stroke-width="2"/><path transform="translate(0 -22) scale(.42)" d="M0-20c-4-8-14-4-12 3 1 5 12 13 12 13S11-12 12-17c2-7-8-11-12-3Z" fill="none" stroke="currentColor" stroke-width="1.7"/>`,
    `<ellipse rx="40" ry="35" fill="none" stroke="${fadedOutline}" stroke-width="2"/><path transform="translate(0 -23) scale(.42)" d="M-8-31h16l-2 9c10 6 13 16 11 25-2 10-10 15-17 18-7-3-15-8-17-18-2-9 1-19 11-25zM0 21v11m-5 0h10" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>`,
    `<path d="M-40 28Q-43-24 0-35 43-24 40 28M-34 22Q-36-17 0-27 36-17 34 22" fill="none" stroke="${fadedOutline}" stroke-width="1.8"/><path transform="translate(0 -22) scale(.42)" d="M-21-5c0-7 10-10 14-3 4-7 14-4 14 3 0 8-14 18-14 18S-21 3-21-5Zm-15-11-2 4-5 1 4 3-1 5 4-3 4 3-1-5 4-3-5-1zM40-16l-2 4-5 1 4 3-1 5 4-3 4 3-1-5 4-3-5-1z" fill="none" stroke="currentColor" stroke-width="1.6"/>`,
    `<path d="m0-37 34 13v25Q31 24 0 38-31 24-34 1v-25Z" fill="none" stroke="${fadedOutline}" stroke-width="2"/><path transform="translate(0 -22) scale(.42)" d="M-16-5 0-20 16-5M-12-7v20h24V-7M-3 13V2h6v11" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>`
  ][cycle];
  const number = birthdayOrdinal(age);
  return `<g class="passport-stamp-ink" filter="${texture}">${shape}</g>${stampText(number, 0, 5, 23, 'passport-stamp-number', `font-style="italic" filter="${texture}"`)}${stampText('BIRTHDAY', 0, 24, 9, 'passport-stamp-copy passport-stamp-copy--spaced')}${stampText(displayDate(stamp.date), 0, 40, 13, 'passport-stamp-date')}`;
}

function sterilizationDrawing(stamp: PassportStamp, instanceId: string): string {
  const fadeId = `neutering-fade-${instanceId}`;
  const fadeMaskId = `neutering-fade-mask-${instanceId}`;
  const textureId = `neutering-ink-texture-${instanceId}`;
  const ribbonMaskId = `neutering-ribbon-cutout-${instanceId}`;
  return `<defs>` +
    `<linearGradient id="${fadeId}" x1="0%" y1="0%" x2="100%" y2="0%">` +
    `<stop offset="0%" stop-color="white" stop-opacity="0.62"/>` +
    `<stop offset="10%" stop-color="white" stop-opacity="1"/>` +
    `<stop offset="100%" stop-color="white" stop-opacity="1"/>` +
    `</linearGradient>` +
    `<mask id="${fadeMaskId}" maskUnits="objectBoundingBox" maskContentUnits="objectBoundingBox">` +
    `<rect x="0" y="0" width="1" height="1" fill="url(#${fadeId})"/>` +
    `</mask>` +
    `<filter id="${textureId}" x="-10%" y="-10%" width="120%" height="120%">` +
    `<feTurbulence type="fractalNoise" baseFrequency="0.68" numOctaves="3" seed="24" result="noise"/>` +
    `<feColorMatrix in="noise" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1.65 -0.05" result="alpha"/>` +
    `<feComposite in="SourceGraphic" in2="alpha" operator="in"/>` +
    `</filter>` +
    `<mask id="${ribbonMaskId}" maskUnits="userSpaceOnUse" x="-25" y="-60" width="50" height="45">` +
    `<rect x="-25" y="-60" width="50" height="45" fill="white"/>` +
    `<path d="M-13 -54V-35L-9 -32V-54Z M9 -54V-32L13 -35V-54Z" fill="black"/>` +
    `</mask></defs>` +
    `<g color="#A17A32" filter="url(#${textureId})">` +
    `<g mask="url(#${fadeMaskId})">` +
    `<rect x="-22" y="-65" width="44" height="8" rx="1" fill="currentColor"/>` +
    `<path d="M-19 -54H19V-35 L0 -24L-19 -35Z" fill="currentColor" mask="url(#${ribbonMaskId})"/>` +
    `<circle cx="0" cy="-23" r="4" fill="none" stroke="currentColor" stroke-width="1.9"/>` +
    `<circle cx="0" cy="10" r="30" fill="none" stroke="currentColor" stroke-width="2.7"/>` +
    `<circle cx="0" cy="10" r="26" fill="none" stroke="currentColor" stroke-width="1"/>` +
    `</g>` +
    `<g transform="translate(0 4) scale(.72)" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="M-16 0 L-18 -17 L-8 -10 Q0 -13 8 -10 L18 -17 L16 0 Q14 13 0 13 Q-14 13 -16 0Z"/>` +
    `<path d="M-10 -2Q-7 2 -4 -2 M4 -2Q7 2 10 -2 M-3 5Q0 8 3 5 M-21 3L-13 5 M21 3L13 5 M-21 9L-13 8 M21 9L13 8"/>` +
    `</g>` +
    `<g fill="currentColor">` +
    `<path d="M-22 3 Q-28 19 -12 27 Q-23 14 -22 3 M22 3 Q28 19 12 27 Q23 14 22 3"/>` +
    `<ellipse cx="-24" cy="9" rx="2.4" ry="4" transform="rotate(-30 -24 9)"/>` +
    `<ellipse cx="24" cy="9" rx="2.4" ry="4" transform="rotate(30 24 9)"/>` +
    `</g></g>` +
    `<g fill="currentColor" text-anchor="middle">` +
    `<text x="0" y="25" font-family="Georgia, serif" font-size="7.5" letter-spacing=".8">BRAVE KITTY</text>` +
    `<text x="0" y="53" font-family="system-ui, sans-serif" font-size="13" font-weight="650" letter-spacing="1">绝育纪念</text>` +
    `<text class="passport-stamp-date" x="0" y="66" font-family="Georgia, serif" font-size="10">${escapeHtml(displayDate(stamp.date))}</text>` +
    `</g>`;
}

/** 一枚印章的图案；fadeId 等是图案里渐变和滤镜用的编号，同一页不能重复。 */
export function stampArtwork(stamp: PassportStamp, fadeId: string, textureId: string, instanceId: string): string {
  const date = displayDate(stamp.date);
  const texture = `url(#${textureId})`;
  const outer = `<defs><linearGradient id="${fadeId}" x1="0%" y1="0%" x2="100%" y2="0%">` +
    `<stop offset="0%" stop-color="var(--passport-stamp-ink)" stop-opacity=".62"/>` +
    `<stop offset="10%" stop-color="var(--passport-stamp-ink)"/>` +
    `<stop offset="100%" stop-color="var(--passport-stamp-ink)"/>` +
    `</linearGradient></defs>`;
  let drawing: string;
  if (stamp.type === 'birth') {
    drawing = `<g class="passport-stamp-ink" filter="${texture}">` +
      `<circle r="36" fill="none" stroke="url(#${fadeId})" stroke-width="2.2"/>` +
      `<circle r="32" fill="none" stroke="currentColor" stroke-width=".9"/>` +
      `<path d="M36-20Q49-16 51-7M38-5Q51-1 52 7M36 9Q48 13 50 21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>` +
      `<path d="M-23 19A30 30 0 1 1 23 19" fill="none" stroke="currentColor" stroke-width=".9"/>` +
      `<g transform="translate(0 -3) scale(.5)">${stampCatFace()}</g></g>${stampText('HELLO WORLD', 0, -20, 5.8, 'passport-stamp-copy', 'letter-spacing=".35"')}${stampText('出生纪念', 0, 13, 8, 'passport-stamp-event-name')}${stampText(date, 0, 28, 6.4, 'passport-stamp-date')}`;
  } else if (stamp.type === 'arrival') {
    drawing = `<g class="passport-stamp-ink" filter="${texture}"><g transform="translate(0 -8)">` +
      `<path d="M-42 32V-8Q-42-42 0-42Q42-42 42-8V32H-42Z" fill="none" stroke="url(#${fadeId})" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path d="M-18 1 0-16 18 1M-14-2v12h28V-2M-4 10V5H4v5M-9 4h.2M9 4h.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>` +
      `</g></g>${stampText('WELCOME HOME', 0, -27, 5.8, 'passport-stamp-copy', 'letter-spacing=".25"')}${stampText('到家纪念', 0, 18, 8.5, 'passport-stamp-event-name')}${stampText(date, 0, 37, 8.5, 'passport-stamp-date')}`;
  } else if (stamp.type === 'sterilization') {
    return sterilizationDrawing(stamp, instanceId);
  } else {
    drawing = birthdayDrawing(stamp, fadeId, textureId);
  }
  return outer + drawing;
}
