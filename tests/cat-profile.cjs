const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

let id = 0;
// 样式已改用 --fs-* / --fw-* / --palette-* 变量；断言按原像素、数字和色值写，这里先还原再匹配
const FONT_PX = { micro: '10.5px', caption: '11px', support: '12px', body: '13px', emph: '14px', title: '16px', heading: '18px', page: '22px', display: '26px' };
const FONT_WEIGHT = { regular: '400', medium: '500', semibold: '600', bold: '700', heavy: '800' };
const denormalizeFonts = (css) => css
  .replace(/var\(--fs-(\w+)\)/g, (all, name) => FONT_PX[name] || all)
  .replace(/var\(--fw-(\w+)\)/g, (all, name) => FONT_WEIGHT[name] || all)
  .replace(/ \/\* fs:keep \*\//g, '')
  .replace(/var\(--palette-([0-9a-f]{6,8})\)/g, (all, hex) => '#' + hex.toUpperCase());
const profileStyles = denormalizeFonts(fs.readFileSync('css/profile.css', 'utf8'));
const sharedStyles = denormalizeFonts(fs.readFileSync('css/styles.css', 'utf8'));
const profileUiSource = fs.readFileSync('js/ui-profile.js', 'utf8');
const appDocument = new JSDOM(fs.readFileSync('index.html', 'utf8')).window.document;
assert.match(profileStyles, /\.profile-theme-menu\s*\{[^}]*position:\s*absolute/);
assert.match(profileStyles, /\.profile-empty-stage\s*\{[^}]*display:\s*block;[^}]*overflow:\s*visible/);
assert.match(profileStyles, /\.profile-empty-card:active\s*\{\s*transform:\s*scale\(\.99\)/);
assert.match(profileStyles, /\.profile-empty-card:focus-visible\s*\{/);
assert.match(profileStyles, /\.polaroid\s*\{[^}]*width:\s*min\(44\.6vw,\s*170px\)/);
assert.match(profileStyles, /\.profile-photo-add\s*\{[^}]*inset:\s*auto 4px 4px auto/);
assert.match(profileStyles, /\.profile-empty-copy h3\s*\{[^}]*font-size:\s*18px/);
assert.match(sharedStyles, /\.page-hero-copy \.page-title\s*\{[^}]*font-size:\s*22px;[^}]*font-weight:\s*700/);
assert.match(sharedStyles, /\.page-hero-copy \.daily-support\s*\{[^}]*font-size:\s*(?:12px|var\(--fs-support\))/);
assert.doesNotMatch(profileStyles, /#viewProfile > \.page-header \.page-title/);
assert.match(profileStyles, /\.medical-page \.subpage-header h3\s*\{\s*color:\s*#79573F; font-weight:\s*700;/);
assert.match(profileStyles, /\.profile-form-grid\s*\{[^}]*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
assert.match(profileStyles, /\.profile-field input, \.profile-field select, \.profile-field textarea\s*\{[^}]*box-sizing:\s*border-box;[^}]*width:\s*100%;[^}]*min-width:\s*0;[^}]*max-width:\s*100%/);
assert.match(profileStyles, /\.profile-field input, \.profile-field select, \.profile-field textarea\s*\{[^}]*border:\s*var\(--border-default-width\) solid var\(--control-border\)/);
assert.match(profileStyles, /\.profile-field input:not\(\[type="checkbox"\]\), \.profile-field select\s*\{[^}]*height:\s*44px; min-height:\s*44px/);
assert.match(profileStyles, /\.profile-field select\.ios-input\s*\{[^}]*-webkit-appearance:\s*none; appearance:\s*none/);
assert.match(profileStyles, /\.profile-editor-page \.profile-form-actions\s*\{\s*display:\s*block/);
assert.match(profileStyles, /\.profile-editor-page \.profile-save-button\s*\{[^}]*width:\s*100%/);
assert.match(profileStyles, /\.profile-date-control\s*\{[^}]*height:\s*44px;[^}]*overflow:\s*visible/);
assert.match(profileStyles, /\.profile-date-control input\[type="date"\]\s*\{[^}]*position:\s*absolute;[^}]*width:\s*auto !important;[^}]*min-width:\s*0;[^}]*max-width:\s*100%/);
assert.match(profileStyles, /\.profile-date-control input\[type="date"\]\s*\{[^}]*-webkit-appearance:\s*auto; appearance:\s*auto/);
assert.match(profileStyles, /\.profile-date-control \.ios-date-display\s*\{[^}]*justify-content:\s*flex-start/);
assert.doesNotMatch(profileStyles, /::-webkit-date-and-time-value|::-webkit-datetime-edit/,
  'profile date values use the shared display layer instead of WebKit pseudo-element alignment');
assert.doesNotMatch(profileStyles, /@media \(max-width:\s*400px\)[\s\S]*?\.profile-field--date\s*\{\s*grid-column:\s*1\s*\/\s*-1/,
  'date fields retain the two-column layout across common phone widths');
assert.match(profileStyles, /@media \(max-width:\s*360px\)[\s\S]*?\.profile-editor-page \.profile-form-grid\s*\{\s*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
assert.match(profileStyles, /\.profile-photo-polaroid\s*\{[^}]*width:\s*164px/);
assert.match(profileStyles, /\.profile-photo-polaroid-caption\s*\{[^}]*font-size:\s*13px/);
assert.match(profileStyles, /\.profile-photo-camera\s*\{[^}]*inset-inline-end:\s*-11px; inset-block-end:\s*-9px;[^}]*width:\s*30px/);
assert.match(profileStyles, /\.profile-editor-summary-title\s*\{[^}]*grid-template-columns:\s*24px minmax\(0,\s*1fr\);[^}]*column-gap:\s*12px/);
assert.match(profileStyles, /\.profile-editor-summary-title > svg\s*\{\s*justify-self:\s*center/);
assert.match(profileStyles, /\.profile-editor-summary-end\s*\{[^}]*align-self:\s*center/);
assert.match(profileStyles, /\.profile-photo-paw\s*\{[^}]*inset-inline-end:\s*-20px;[^}]*color:\s*var\(--accent-fill\)/);
assert.match(profileStyles, /\.profile-photo-picture > img, \.profile-fridge-photo > img\s*\{[^}]*position:\s*absolute; inset:\s*0;[^}]*object-fit:\s*cover; object-position:\s*center center/);
assert.match(profileStyles, /\.profile-photo-picture\s*\{[^}]*aspect-ratio:\s*1\s*\/\s*1/);
assert.match(profileStyles, /\.profile-fridge-photo\s*\{[^}]*position:\s*relative;[^}]*aspect-ratio:\s*1\s*\/\s*1/);
assert.match(profileStyles, /\.profile-danger-summary\s*\{[^}]*justify-content:\s*center/);
assert.doesNotMatch(profileStyles, /\.profile-danger-arrow/);
assert.match(profileStyles, /\.profile-danger-zone \.profile-delete-link\s*\{[^}]*border:\s*0;[^}]*background:\s*transparent;[^}]*appearance:\s*none/);
assert.match(profileStyles, /\.profile-editor-title-row h3\s*\{[^}]*font-size:\s*var\(--font-page-title\)/);
assert.match(profileStyles, /\.profile-editor-section h4\s*\{[^}]*font-size:\s*var\(--font-section-title\)/);
assert.match(profileStyles, /\.profile-editor-page \.profile-field\s*\{[^}]*font-size:\s*13px; font-weight:\s*500/);
assert.match(profileStyles, /\.profile-fridge-polaroid::before\s*\{[^}]*background:\s*color-mix\(in srgb, #[0-9A-F]{6} 55%, transparent\)/);
assert.match(profileStyles, /\.profile-fridge-layout\s*\{[^}]*align-items:\s*stretch/);
assert.match(profileStyles, /\.profile-chart-empty\s*\{[^}]*min-height:\s*50px/);
assert.match(profileStyles, /\.profile-editor-photo-card,\s*\.profile-editor-basic-card,\s*\.profile-editor-additional-card\s*\{/);
assert.match(profileStyles, /\.profile-editor-additional-card \.profile-editor-disclosure \+ \.profile-editor-disclosure\s*\{[^}]*border-top/);
assert.match(profileStyles, /\.cp-btn\s*\{[^}]*justify-content:\s*center/);
assert.match(profileStyles, /\.growth-passport-flip-sheet\s*\{[^}]*transform:\s*rotateX\(0deg\); transform-origin:\s*top center/);
assert.match(profileStyles, /\.growth-passport-flip-face\s*\{[^}]*backface-visibility:\s*hidden; -webkit-backface-visibility:\s*hidden/);
assert.match(profileStyles, /\.growth-passport-flip-back\s*\{\s*transform:\s*rotateX\(180deg\)/);
const effectiveFlipLayerStyle = profileStyles.slice(profileStyles.lastIndexOf('.growth-passport-flip-layer {'));
assert.match(effectiveFlipLayerStyle, /^\.growth-passport-flip-layer\s*\{[^}]*height:\s*100%;[^}]*overflow:\s*hidden;[^}]*perspective:\s*2200px/);
assert.match(profileStyles, /\.growth-passport-flip-page--identity > \.profile-passport-paper\s*\{[^}]*height:\s*calc\(100% - 44px\)/);
assert.match(profileStyles, /\.profile-passport-document\.is-turning > \.profile-passport-band\s*\{\s*visibility:\s*hidden/);
assert.match(profileStyles, /\.growth-passport-flip-page--identity > \.profile-passport-band\s*\{[^}]*visibility:\s*hidden/);
assert.match(profileStyles, /\.profile-passport-document\.is-turning-to-identity \.growth-passport-flip-back \.growth-passport-flip-page--identity > \.profile-passport-band,\s*\.profile-passport-document\.is-turning-to-identity \.growth-passport-underlay \.growth-passport-flip-page--identity > \.profile-passport-band\s*\{\s*visibility:\s*visible/);
assert.match(profileStyles, /\.profile-passport-document\.is-turning > \.growth-passport-spread\s*\{\s*overflow:\s*visible/);
const effectivePassportShadowStyle = profileStyles.slice(profileStyles.lastIndexOf('.growth-passport-shadow.is-active {'));
assert.match(effectivePassportShadowStyle, /^\.growth-passport-shadow\.is-active\s*\{[^}]*animation-duration:\s*560ms/);
assert.match(profileStyles, /@keyframes passport-turn-shadow\s*\{[\s\S]*?0%, 100% \{ opacity: 0; \}[\s\S]*?35% \{ opacity: \.18; \}/);
assert.match(profileStyles, /\.growth-passport-pagination\s*\{[^}]*justify-content:\s*center/);
const effectivePassportDocumentStyle = profileStyles.slice(profileStyles.lastIndexOf('.profile-passport-document {'));
assert.match(effectivePassportDocumentStyle, /^\.profile-passport-document\s*\{[^}]*height:\s*250px;[^}]*border-radius:\s*20px/);
assert.match(profileStyles, /\.profile-passport-document\[data-passport-page\]:not\(\[data-passport-page="0"\]\) \.profile-passport-band\s*\{\s*display:\s*none/);
assert.match(profileStyles, /\.profile-home--fridge\s*\{[^}]*--fridge-board-surface:\s*color-mix\([^;]+\);[^}]*--fridge-weight-note-surface:\s*color-mix/);
assert.doesNotMatch(profileStyles, /--fridge-board-surface:\s*var\(--status-normal-bg\)|--fridge-birthday-note-surface:\s*color-mix\([^;]*--danger-soft/,
  'fridge-paper colors use a coordinated warm palette rather than green and pink status colors');
assert.match(profileStyles, /\.profile-passport-mrz\s*\{[^}]*font-family:\s*ui-monospace/);
assert.match(profileStyles, /\.profile-passport-mrz > span\s*\{[^}]*white-space:\s*nowrap/);
assert.match(profileStyles, /\.growth-passport-spread\s*\{\s*position:\s*relative; min-height:\s*0/);
assert.match(profileStyles, /\.profile-passport-pattern\s*\{[^}]*z-index:\s*0/);
assert.match(profileStyles, /\.growth-passport-pagination button\[aria-current="page"\] > span\s*\{\s*background:\s*var\(--accent\)/);
assert.match(profileStyles, /\.passport-stamp-canvas\s*\{[^}]*flex:\s*1 1 0; width:\s*100%; height:\s*100%/);
assert.match(profileStyles, /\.passport-event-stamp--birth\s*\{\s*--passport-stamp-ink:\s*#A34C3B/);
assert.match(profileStyles, /\.passport-event-stamp--vaccination\s*\{\s*--passport-stamp-ink:\s*#426E76/);
assert.match(profileStyles, /\.passport-event-stamp--sterilization\s*\{\s*--passport-stamp-ink:\s*#A17A32/);
assert.match(profileStyles, /\.passport-event-stamp--birthday-age-1\s*\{\s*--passport-stamp-ink:\s*#A05C76/);
assert.match(profileStyles, /\.passport-event-stamp--birthday-age-2\s*\{\s*--passport-stamp-ink:\s*#A85C3E/);
assert.match(profileStyles, /\.passport-event-stamp--health-check\s*\{\s*--passport-stamp-ink:\s*#6E8052/);
assert.match(profileUiSource, /MILESTONE COLLECTION/);
assert.match(profileUiSource, /<h3>成长印记<\/h3>/);
assert.match(profileUiSource, /baseFrequency="\.68" numOctaves="3" seed="24"/);
assert.match(profileUiSource, /0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1\.65 -\.05" result="grain-mask"/);
assert.match(profileUiSource, /offset="0%" stop-color="var\(--passport-stamp-ink\)" stop-opacity="\.62"/);
assert.match(profileUiSource, /offset="10%" stop-color="var\(--passport-stamp-ink\)"/);
assert.match(profileUiSource, /passportStampTextureFilter\(passportSealFilterId\(suffix\)\)/);
assert.match(profileUiSource, /'<defs>' \+ passportStampTextureFilter\(filterId\) \+ '<\/defs>'/,
  'passport seal and milestone stamps share one texture filter generator');
assert.doesNotMatch(profileStyles, /growth-passport-curl-handle|clip-path:\s*polygon/);
assert.match(profileStyles, /\.passport-stamp-heading\s*\{[^}]*align-items:\s*center; justify-content:\s*space-between;[^}]*flex-wrap:\s*nowrap/);
assert.match(profileStyles, /\.growth-passport-section-label\s*\{[^}]*font-size:\s*9px; font-weight:\s*400;[^}]*letter-spacing:\s*2px; line-height:\s*1\.4; white-space:\s*nowrap/);
assert.match(profileStyles, /\.profile-passport-paper--stamps \.passport-stamp-heading > h3\s*\{[^}]*font-family:\s*"Songti SC", "Noto Serif CJK SC", "SimSun", serif;[^}]*font-size:\s*14px; font-weight:\s*400; letter-spacing:\s*2px/);
assert.match(profileStyles, /\.passport-stamp-caption\s*\{[^}]*position:\s*relative !important; flex:\s*0 0 auto; margin:\s*0 13px 5px !important/);
assert.match(profileUiSource, /PASSPORT_STAMPS_PER_PAGE = 5/);
assert.match(profileUiSource, /viewBox="0 0 340 220"/);
assert.match(profileUiSource, /Math\.sqrt\(PASSPORT_STAMP_REFERENCE_AREA \/ visibleArea\)/);
assert.match(profileUiSource, /var viewWidth = Math\.ceil\(svgRect\.width \/ svgRect\.height \* viewHeight\)/);
assert.match(profileUiSource, /function placeNext\(index\)/);
assert.doesNotMatch(profileUiSource, /growth-passport-curl-handle|passportHandles/);
assert.match(profileUiSource, /aria-keyshortcuts="Enter Space"/);
assert.match(profileUiSource, /function advancePassportPage\(\)/);
assert.doesNotMatch(profileStyles, /\.profile-growth-passport-link/);
assert.match(profileUiSource, /var angle = -180 \* state\.progress/);
assert.match(profileUiSource, /animatePassportTurn\(1, 560\)/);
assert.match(profileUiSource, /function passportTurnPageContent\(/);
assert.match(profileUiSource, /underlay\.style\.height = flipHeight \+ 'px'/);
assert.doesNotMatch(profileStyles, /\.profile-home-shortcuts/);
assert.match(profileStyles, /--bg:\s*#FBF7F2;[\s\S]*?--hero:\s*linear-gradient\(135deg,\s*#FFF6EC,\s*#FFFFFF\)/);
assert.match(profileStyles, /--bg:\s*#1E1A17;[\s\S]*?--hero:\s*linear-gradient\(135deg,\s*#33281F,\s*#2A2521\)/);
assert.match(profileStyles, /\.profile-fridge-photo\s*\{[^}]*height:\s*150px/);
const effectivePassportPhotoStyle = profileStyles.slice(profileStyles.lastIndexOf('.profile-passport-photo {'));
assert.match(effectivePassportPhotoStyle, /^\.profile-passport-photo\s*\{[^}]*width:\s*96px;[^}]*height:\s*112px/);
assert.match(profileStyles, /\.profile-passport-photo-label\s*\{[^}]*font-size:\s*9px;[^}]*letter-spacing:\s*1px/);
assert.match(profileStyles, /\.profile-passport-name \{ padding-right:\s*0; \}/);
const sealArtworkStart = profileStyles.lastIndexOf('\n.profile-passport-stamp-art {');
const sealStyleStart = profileStyles.lastIndexOf('\n.profile-passport-stamp {', sealArtworkStart) + 1;
const sealStyleEnd = profileStyles.indexOf('\n}', sealStyleStart) + 2;
const effectivePassportSealStyle = profileStyles.slice(sealStyleStart, sealStyleEnd);
assert.match(effectivePassportSealStyle, /^\.profile-passport-stamp\s*\{[^}]*position:\s*absolute;[^}]*right:\s*12px;[^}]*bottom:\s*6px;[^}]*width:\s*58px;[^}]*height:\s*58px/);
assert.match(effectivePassportSealStyle, /mix-blend-mode:\s*multiply;[^}]*opacity:\s*\.9/);
assert.match(profileStyles, /\.profile-passport-stamp-ink\s*\{[^}]*stroke-width:\s*2\.2;[^}]*filter:\s*var\(--profile-passport-stamp-filter\)/);
assert.match(profileStyles, /\.profile-passport-stamp-ink > circle \+ circle \{\s*stroke-width:\s*\.9/);
assert.match(profileStyles, /\.profile-passport-stamp-arc\s*\{[^}]*letter-spacing:\s*\.75px/);
assert.match(profileStyles, /\.profile-passport-stamp-status \{ font-size:\s*10px; font-weight:\s*700; \}/);
assert.match(profileStyles, /\.profile-passport-stamp \{ mix-blend-mode: normal; opacity: \.92; \}/);
assert.match(profileStyles, /--st:\s*#3F68A0;[\s\S]*?--st:\s*#8FB5E6;/);
assert.match(profileStyles, /--ts:\s*#5F4F44;[\s\S]*?--ts:\s*#E4D8CC;/);
assert.match(profileStyles, /--s2d:\s*#F4B5C0;[\s\S]*?--s2d:\s*#6B3F4B;/);
assert.match(profileStyles, /--s2t:\s*#6A2F3F;[\s\S]*?--s2t:\s*#F2C6D0;/);
assert.match(profileStyles, /\.profile-passport-mrz\s*\{[^}]*font-size:\s*clamp\(8px,\s*2\.4vw,\s*10\.5px\)/);
assert.match(profileStyles, /\.profile-passport-mrz\s*\{[^}]*margin-top:\s*14px/);
assert.match(profileStyles, /\.profile-passport-mrz > span\s*\{[^}]*display:\s*flex;[^}]*justify-content:\s*space-between/);
assert.match(profileStyles, /\.profile-passport-pattern \{ opacity:\s*\.16; \}/);
assert.match(profileStyles, /\.profile-sticky-stack \{ gap:\s*12px; \}/);
assert.match(profileStyles, /\.profile-sticky\s*\{[^}]*height:\s*100px;[^}]*min-height:\s*100px;[^}]*flex:\s*0 0 100px/);
assert.match(profileStyles, /\.profile-sticky--age\s*\{[^}]*transform:\s*rotate\(1\.5deg\)/);
assert.match(profileStyles, /\.profile-sticky--birthday\s*\{[^}]*transform:\s*rotate\(-1\.5deg\)/);
assert.match(profileStyles, /\.profile-sticky\s*\{[^}]*box-shadow:\s*0 4px 10px color-mix\(in srgb, #5A3C1E 14%, transparent\)/);
assert.match(profileStyles, /\.profile-magnet--age\s*\{[^}]*width:\s*12px;[^}]*background:\s*radial-gradient/);
assert.match(profileStyles, /@media \(max-width: 380px\) \{[\s\S]*?\.profile-passport-stamp \{ right:\s*12px; bottom:\s*6px; width:\s*52px; height:\s*52px; \}/);
assert.match(profileStyles, /@media \(max-width: 380px\) \{[\s\S]*?\.profile-passport-mrz-line \{ padding-right:\s*8px; \}/);
assert.match(profileUiSource, /padEnd\(44, '<'\)/);
assert.match(profileUiSource, /<path d="M0 6C6 0 12 0 18 6S30 12 36 6"/,
  'passport wave pattern starts and ends at the same height within one full tile');
assert.match(profileStyles, /\.profile-home-heading-title\s*\{\s*min-width:\s*0;\s*margin-left:\s*5px;[^}]*transform:\s*translateY\(1px\);/);
assert.match(profileStyles, /@media \(max-width: 380px\) \{\s*\.profile-home-heading-title \{ margin-left: 9px; \}/);
assert.match(profileStyles, /\.cp-range\s*\{[^}]*border-radius:\s*999px/);
assert.match(profileStyles, /\.cp-range button\s*\{[^}]*font-size:\s*13px/);
assert.match(profileStyles, /\.profile-edit-backdrop\s*\{[^}]*position:\s*fixed/);
assert.match(profileStyles, /\.profile-edit-sheet \.profile-form-actions\s*\{[^}]*position:\s*sticky/);
assert.doesNotMatch(profileUiSource, /profile-edit-sheet" role="dialog"/, 'edit shares the create page, not a sheet');
assert.match(profileUiSource, /name="pinyin"[^>]+readonly/);
assert.match(profileStyles, /--cp-chart-line:\s*#F0A878/);
assert.match(profileStyles, /\.cp-card--passport \.profile-chart-line\s*\{\s*stroke:\s*var\(--cp-chart-line\);\s*stroke-width:\s*4px/);
assert.doesNotMatch(profileStyles, /\.profile-chart-area\s*\{[^}]*fill:/);
assert.doesNotMatch(profileStyles, /data-profile-mode="home"[^{]*\.(bottom-nav|nav-tab)/); // 底部导航用共通样式，档案页不单独换色
assert.match(profileStyles, /#viewProfile\[data-profile-mode="home"\]\[data-has-cat="true"\] > \.page-header\s*\{\s*display:\s*none/);
assert.doesNotMatch(profileStyles, /body:has\(#viewProfile\[data-profile-mode="home"\]\[data-has-cat="true":not\(\.hidden-view\)\)\) \.app-header\s*\{\s*display:\s*none/);
assert.match(profileStyles, /@media \(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.profile-empty-card:active\s*\{\s*transform:\s*none/);
// 所有 max-width: 380px 区块合在一起检查（重复规则去重后，部分声明只留在后面的区块）
const narrowProfileStyles = profileStyles.split('@media (max-width: 380px)').slice(1)
  .map((part) => part.slice(0, part.indexOf('\n}'))).join('\n');
assert.match(narrowProfileStyles, /\.profile-editor-page \.profile-editor-card\s*\{\s*padding:\s*0/);
assert.match(narrowProfileStyles, /\.profile-passport-info\s*\{\s*gap:\s*5px;\s*\}/);
assert.doesNotMatch(narrowProfileStyles, /\.profile-photo-polaroid\s*\{/,
  'the editor portrait keeps its requested size at narrow widths');
assert.match(appDocument.querySelector('.settings-backup-help').textContent,
  /数据仅保存在本机，请定期备份到电脑或云盘/,
  'photo persistence and backup guidance remains available in settings');
const navIcons = [...appDocument.querySelectorAll('.bottom-nav .nav-icon')];
assert.equal(navIcons.length, 4);
for (const icon of navIcons) {
  assert.equal(icon.getAttribute('viewBox'), '0 0 24 24');
  assert.equal(icon.getAttribute('width'), '24');
  assert.equal(icon.getAttribute('height'), '24');
  assert.equal(icon.getAttribute('stroke-width'), '1.75');
}
assert.match(appDocument.querySelector('#navBtnProfile .nav-icon').innerHTML, /M12 5c/);
assert.doesNotMatch(appDocument.querySelector('#navBtnProfile .nav-icon').innerHTML, /heart|❤/i);
const context = {
  structuredClone,
  Date,
  Number,
  String,
  Array,
  Set,
  Math,
  RegExp,
  Error,
  Object,
  console,
  MeowPantry: {
    Utils: { getLocalTodayStr: () => '2024-02-28' },
    state: {
      cats: [],
      weightRecords: [],
      settings: {}
    },
    Storage: {
      canMutate: () => true,
      attachments: { createId: () => 'test:' + (++id) },
      saveToStorage(_silent, callback) { callback(true); }
    }
  }
};
context.globalThis = context;
vm.runInNewContext(fs.readFileSync('js/cat-profile.js', 'utf8'), context, { filename: 'js/cat-profile.js' });

const profile = context.MeowPantry.CatProfile;
const state = context.MeowPantry.state;
const validCat = { name: '虚构猫咪', birthDate: '2020-02-29', arrivalDate: '2021-01-01' };

assert.deepEqual(JSON.parse(JSON.stringify(profile.ageAt('2020-02-29', '2024-02-28'))), { years: 3, months: 11 });
assert.deepEqual(JSON.parse(JSON.stringify(profile.birthdayCountdown('2020-02-29', '2023-02-27'))),
  { date: '2023-02-28', days: 1 });
assert.equal(profile.birthdayCountdown('2020-02-29', '2023-02-28').days, 0);
assert.equal(JSON.stringify(profile.birthdayStamps('2020-02-29', '2023-02-28').map(stamp => [stamp.age, stamp.date])),
  JSON.stringify([[1, '2021-02-28'], [2, '2022-02-28'], [3, '2023-02-28']]));
assert.equal(profile.daysSince('2024-02-27', '2024-02-28'), 1);
assert.match(profile.validateProfile({ name: '测试', birthDate: '2023-02-29' }), /日期无效/);
assert.match(profile.validateProfile({ name: '测试', birthDate: '2024-02-27', arrivalDate: '2024-02-26' }), /到家日期/);
assert.equal(profile.validateProfile(validCat), '');
assert.match(profile.validateProfile({ name: '测试', insuranceStartDate: '2026-05-01', insuranceEndDate: '2026-04-30' }), /保险结束日/);
assert.match(profile.validateProfile({ name: '测试', insuranceStartDate: '2026-13-01' }), /保险日期无效/);
assert.equal(profile.validateProfile({ name: '测试', insuranceStartDate: '2026-05-01', insuranceEndDate: '2027-04-30' }), '',
  'insurance dates may lie in the future');

for (const value of ['', NaN, Infinity, 0, 30.01, 4.123]) {
  assert.ok(profile.validateWeight({ date: '2024-02-28', weightKg: value }), 'reject invalid weight ' + value);
}
assert.match(profile.validateWeight({ date: '2024-02-29', weightKg: 4.2 }), /晚于今天/);
assert.equal(profile.validateWeight({ date: '2024-02-28', weightKg: 4.25 }), '');

let saved;
profile.saveProfile(validCat, (ok, error, result) => { saved = { ok, error, result }; });
assert.equal(saved.ok, true);
assert.equal(state.cats.length, 1);
const catId = state.cats[0].id;

profile.saveWeight({ catId, date: '2024-02-27', weightKg: 4.1 }, (ok) => { assert.equal(ok, true); });
profile.saveWeight({ catId, date: '2024-02-28', weightKg: 4.2 }, (ok) => { assert.equal(ok, true); });
profile.saveWeight({ catId, date: '2024-02-28', weightKg: 4.3 }, (ok) => { assert.equal(ok, true); });
assert.equal(profile.latestWeight(state.weightRecords, catId).weightKg, 4.3);
const latestRecord = state.weightRecords.find(row => row.date === '2024-02-28' && row.weightKg === 4.3);
const recordedAt = latestRecord.recordedAt;
profile.saveWeight({...latestRecord, weightKg: 4.35}, ok => { assert.equal(ok, true); });
assert.equal(state.weightRecords.find(row => row.id === latestRecord.id).recordedAt, recordedAt,
  'editing a measurement preserves its stable entry order');
assert.equal(profile.latestWeight(state.weightRecords, catId).weightKg, 4.35);
const priorCats = structuredClone(state.cats);
const priorWeights = structuredClone(state.weightRecords);
context.MeowPantry.Storage.saveToStorage = (_silent, callback) => callback(false);
profile.saveProfile({ id: catId, name: '不应提交' }, (ok) => { assert.equal(ok, false); });
assert.deepEqual(JSON.parse(JSON.stringify(state.cats)), JSON.parse(JSON.stringify(priorCats)));
profile.deleteProfile(catId, (ok) => { assert.equal(ok, false); });
assert.deepEqual(JSON.parse(JSON.stringify(state.cats)), JSON.parse(JSON.stringify(priorCats)));
assert.deepEqual(JSON.parse(JSON.stringify(state.weightRecords)), JSON.parse(JSON.stringify(priorWeights)));

const dom = new JSDOM('<section id="viewProfile"><div id="profileContent"></div></section>');
let stagedPhotoInput = null;
let photoCommit = null;
let uiId = 0;
let uiToday = '2024-02-28';
const uiContext = {
  document: dom.window.document,
  console,
  structuredClone,
  Blob: dom.window.Blob,
  FormData: dom.window.FormData,
  confirm: () => true,
  atob: dom.window.atob.bind(dom.window),
  URL: dom.window.URL,
  MeowPantry: {
    Utils: {
      escapeHtml: value => String(value).replace(/[&<>"']/g, character => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
      })[character]),
      getLocalTodayStr: () => uiToday,
      uiIcon: name => '<svg class="ui-icon"><use href="#ui-' + name + '"></use></svg>',
      compressImageFile: (_file, callback) => callback({
        dataUrl: 'data:image/jpeg;base64,ZmFrZS1waG90bw=='
      })
    },
    Storage: {
      canMutate: () => true,
      notifyWriteBlocked() {},
      saveToStorage(_silent, callback) {
        photoCommit = structuredClone(uiContext.MeowPantry.state.cats[0]);
        callback(true);
      },
      attachments: {
        createId: () => 'ui-generated-' + (++uiId),
        async stage(input) {
          stagedPhotoInput = input;
          return {id: 'ui-profile-photo'};
        },
        async read() {
          return {blob: new dom.window.Blob(['fictional image'], {type: 'image/jpeg'})};
        },
        discardStage() {}
      }
    },
    UI: {
      showToast() {},
      catStockIcon(expression) {
        return '<svg class="cat-stock-icon" viewBox="0 0 32 24"><path class="cat-stock-face"/>' +
          '<g class="cat-stock-expression" data-expression="' + expression + '"></g></svg>';
      }
    },
    state: { cats: [], weightRecords: [], settings: {} }
  }
};
uiContext.globalThis = uiContext;
uiContext.URL.createObjectURL = () => 'blob:fictional-profile-photo';
uiContext.URL.revokeObjectURL = () => {};
vm.runInNewContext(fs.readFileSync('js/cat-profile.js', 'utf8'), uiContext, { filename: 'js/cat-profile.js (UI fixture)' });
vm.runInNewContext(fs.readFileSync('js/ui-profile.js', 'utf8'), uiContext, { filename: 'js/ui-profile.js' });
uiContext.MeowPantry.CatProfileUI.bindEvents();
uiContext.MeowPantry.CatProfileUI.render();
const profileRoot = dom.window.document.querySelector('#profileContent');
function openProfileThemeChoices() {
  profileRoot.querySelector('[data-action="profile-menu"]').click();
  assert.equal(profileRoot.querySelector('[data-action="profile-theme-menu"]'), null, 'themes are picked in one tap, without a submenu');
}
function openProfileEditorFromMenu() {
  if (!profileRoot.querySelector('.profile-theme-menu')) {
    profileRoot.querySelector('[data-action="profile-menu"]').click();
  }
  profileRoot.querySelector('.profile-theme-menu [data-action="profile-edit"]').click();
}
function closeProfileEditor() {
  const cancel = profileRoot.querySelector('.form-page-bar [data-action="profile-back"]');
  assert.ok(cancel, 'the profile editor exposes a cancel action');
  cancel.click();
}
assert.match(profileRoot.textContent, /创建第一份猫咪档案/);
assert.doesNotMatch(profileRoot.textContent, /生日倒计时|岁\d+个月/);
assert.match(profileRoot.textContent, /点击拍立得开始，资料可以慢慢补充/);
const emptyCreateCard = profileRoot.querySelector('.profile-empty-card[data-action="profile-create"][role="button"]');
assert.ok(emptyCreateCard, 'the complete empty card is an accessible create action');
assert.equal(emptyCreateCard.getAttribute('tabindex'), '0');
assert.equal(emptyCreateCard.getAttribute('aria-labelledby'), 'profileEmptyTitle');
assert.equal(emptyCreateCard.getAttribute('aria-describedby'), 'profileEmptyDescription');
assert.equal(profileRoot.querySelector('.profile-empty-copy button'), null,
  'the duplicate orange create action is removed');
profileRoot.querySelector('#profileEmptyTitle').click();
assert.ok(dom.window.document.querySelector('#catProfileForm'), 'the copy area opens an empty profile editor');
let emptyEditorConfirmCount = 0;
uiContext.confirm = () => { emptyEditorConfirmCount++; return false; };
profileRoot.querySelector('.profile-back').click();
assert.equal(emptyEditorConfirmCount, 0, 'leaving an untouched new profile does not show a discard warning');
assert.equal(profileRoot.querySelector('#catProfileForm'), null);
profileRoot.querySelector('.profile-empty-card').dispatchEvent(
  new dom.window.KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
const profileForm = dom.window.document.querySelector('#catProfileForm');
assert.ok(profileForm, 'the complete empty card opens by keyboard');
assert.equal(profileRoot.querySelector('.profile-editor-page .form-hang-tag h3').textContent, '创建猫咪档案');
assert.ok(profileRoot.querySelector('.profile-editor-page .back-pill[data-action="profile-back"]'));
assert.equal(profileRoot.querySelector('.profile-editor-page .profile-save-button').textContent, '保存档案');
assert.equal(profileRoot.querySelector('.profile-editor-page .profile-save-button').disabled, true,
  'creating a profile is unavailable until a name is entered');
assert.deepEqual([...profileRoot.querySelectorAll('.profile-editor-page .profile-form-actions button')].map(button => button.textContent),
  ['保存档案'], 'the page footer holds one full-width primary action');
for (const field of ['name', 'pinyin', 'breed', 'sex', 'coatColor', 'birthDate', 'arrivalDate', 'sterilized',
  'sterilizationDate', 'chipNumber', 'allergies', 'insuranceCompany', 'insurancePercent',
  'insuranceContractNumber', 'notes']) {
  assert.ok(profileForm.elements.namedItem(field), 'profile editor includes ' + field);
}
assert.deepEqual([...profileForm.querySelectorAll('.profile-form-grid .profile-field')].map(field =>
  field.querySelector('input,select').name),
['name', 'pinyin', 'breed', 'coatColor', 'sex', 'sterilized', 'birthDate', 'arrivalDate', 'sterilizationDate']);
assert.equal(profileForm.elements.namedItem('pinyin').readOnly, true,
  'pinyin is displayed from existing derived-name behavior without adding a persisted field');
assert.deepEqual([...profileForm.querySelectorAll('.profile-segment-pair > .profile-field select')].map(select =>
  select.name), ['sex', 'sterilized']);
assert.ok(profileForm.querySelector('#catPhotoInput'));
assert.equal(profileRoot.querySelectorAll('.profile-editor-photo-card, .profile-editor-basic-card, .profile-editor-additional-card').length, 4,
  'profile editor content is grouped into photo, basic, more-details and insurance cards');
assert.equal(profileRoot.querySelector('.profile-editor-page .profile-editor-card.profile-card'), null,
  'the three form cards are not nested in an extra outer card');
const polaroidButton = profileForm.querySelector('.profile-photo-polaroid');
assert.equal(polaroidButton.type, 'button');
assert.equal(polaroidButton.dataset.action, 'profile-photo-select');
assert.match(polaroidButton.getAttribute('aria-label'), /点击添加猫咪照片/);
assert.equal(profileForm.querySelector('.profile-photo-add-copy').textContent, '点击添加照片');
assert.equal(profileForm.querySelector('[data-profile-name-caption]').textContent, '给它起个名字');
assert.notEqual(dom.window.document.activeElement, profileForm.elements.namedItem('name'),
  'creating a profile does not auto-focus the name field');
const profileName = profileForm.elements.namedItem('name');
const profileSaveButton = profileForm.querySelector('.profile-save-button');
profileName.value = '团子';
profileName.dispatchEvent(new dom.window.Event('input', {bubbles: true}));
assert.equal(profileSaveButton.disabled, false);
assert.equal(profileForm.querySelector('[data-profile-name-caption]').textContent, '团子');
profileName.value = '';
profileName.dispatchEvent(new dom.window.Event('input', {bubbles: true}));
assert.equal(profileSaveButton.disabled, true);
profileName.dispatchEvent(new dom.window.Event('invalid', {cancelable: true}));
assert.equal(profileForm.querySelector('#profileNameError').hidden, false);
assert.equal(profileName.getAttribute('aria-invalid'), 'true');
profileName.value = '团子';
profileName.dispatchEvent(new dom.window.Event('input', {bubbles: true}));
assert.equal(profileForm.querySelector('#profileNameError').hidden, true);
assert.equal(profileName.hasAttribute('aria-invalid'), false);
profileName.value = '';
profileName.dispatchEvent(new dom.window.Event('input', {bubbles: true}));
profileName.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
  key: 'Enter', bubbles: true, cancelable: true
}));
assert.equal(profileForm.querySelector('#profileNameError').hidden, false,
  'an empty-name submit attempt still explains why saving is unavailable');
profileName.value = '团子';
profileName.dispatchEvent(new dom.window.Event('input', {bubbles: true}));
profileName.value = '';
profileName.dispatchEvent(new dom.window.Event('input', {bubbles: true}));
assert.ok(profileForm.querySelector('.profile-photo-paw'));
assert.equal(profileForm.querySelector('.profile-photo-camera').dataset.action, 'profile-photo-select',
  'without a photo the camera badge opens the picker directly');
assert.equal(profileForm.querySelector('.profile-photo-camera').getAttribute('aria-label'), '添加照片');
assert.equal(profileForm.querySelector('.profile-photo-meta'), null);
assert.equal(profileForm.querySelector('.profile-photo-remove'), null);
assert.equal(profileForm.querySelector('.profile-photo-help'), null,
  'the editor no longer shows a separate photo-help disclosure');
assert.equal(profileForm.querySelectorAll('.profile-date-control .ios-date-display').length, 5,
  'all profile dates (birth, arrival, insurance start and end, hidden sterilization) use the shared visible date display');
const birthDateInput = profileForm.elements.namedItem('birthDate');
const birthDateControl = birthDateInput.closest('.profile-date-control');
const birthDateDisplay = birthDateControl.querySelector('.ios-date-display');
assert.equal(birthDateControl.classList.contains('is-empty'), true);
assert.equal(birthDateDisplay.textContent, '选择日期');
assert.equal(birthDateDisplay.getAttribute('aria-hidden'), 'true');
birthDateInput.value = '2024-01-02';
birthDateInput.dispatchEvent(new dom.window.Event('input', {bubbles: true}));
assert.equal(birthDateControl.classList.contains('is-empty'), false);
assert.equal(birthDateDisplay.textContent, '2024-01-02');
assert.equal(birthDateDisplay.classList.contains('is-placeholder'), false);
birthDateInput.value = '';
birthDateInput.dispatchEvent(new dom.window.Event('change', {bubbles: true}));
assert.equal(birthDateControl.classList.contains('is-empty'), true);
assert.equal(birthDateDisplay.textContent, '选择日期');
assert.equal(birthDateDisplay.classList.contains('is-placeholder'), true);
assert.equal(profileForm.querySelector('.profile-more-editor').open, false,
  'optional profile fields default to collapsed');
assert.equal(profileForm.querySelector('.profile-insurance-editor').open, false, 'insurance details default to collapsed');
assert.equal(profileForm.elements.namedItem('name').required, true);
assert.equal(profileForm.elements.namedItem('breed').required, false);
assert.equal(profileForm.elements.namedItem('insurancePercent').min, '0');
assert.equal(profileForm.elements.namedItem('insurancePercent').max, '100');
assert.equal(dom.window.document.getElementById('sterilizationDateField').classList.contains('hidden-view'), true);
const sterilizedControl = profileForm.elements.namedItem('sterilized');
assert.equal(sterilizedControl.tagName, 'SELECT');
assert.deepEqual([...sterilizedControl.options].map(option => option.value), ['', 'false', 'true']);
assert.equal(sterilizedControl.value, '', 'new profiles preserve an explicitly unfilled sterilization state');
assert.deepEqual([...profileForm.elements.namedItem('sex').options].map(option => option.value),
  ['', 'male', 'female', 'unknown'], 'legacy unknown values remain available in the hidden field');
assert.equal(profileForm.querySelector('[data-action="profile-segment"][data-value="unknown"]'), null,
  'the unknown sex choice is not exposed as a visible segment');
for (const [field, values] of [['sex', ['male', 'female']], ['sterilized', ['false', 'true']]]) {
  assert.equal(profileForm.querySelector(`[data-field="${field}"][data-value=""]`), null);
  for (const value of values) {
    const button = profileForm.querySelector(`[data-action="profile-segment"][data-field="${field}"][data-value="${value}"]`);
    button.click();
    assert.equal(profileForm.elements.namedItem(field).value, value);
    assert.equal(new dom.window.FormData(profileForm).get(field), value);
    assert.equal(button.getAttribute('aria-pressed'), 'true');
    assert.equal(profileForm.querySelectorAll(`[data-field="${field}"][aria-pressed="true"]`).length, 1);
  }
  const selected = profileForm.querySelector(`[data-field="${field}"][aria-pressed="true"]`);
  selected.click();
  assert.equal(profileForm.elements.namedItem(field).value, '', 'clicking the selected segment clears the optional value');
  assert.equal(profileForm.querySelectorAll(`[data-field="${field}"][aria-pressed="true"]`).length, 0);
}
sterilizedControl.value = 'true';
sterilizedControl.dispatchEvent(new dom.window.Event('change', {bubbles: true}));
assert.equal(dom.window.document.getElementById('sterilizationDateField').classList.contains('hidden-view'), false,
  'sterilization date is shown when the status is enabled');
sterilizedControl.value = 'false';
sterilizedControl.dispatchEvent(new dom.window.Event('change', {bubbles: true}));
assert.equal(dom.window.document.getElementById('sterilizationDateField').classList.contains('hidden-view'), true);
sterilizedControl.value = '';
sterilizedControl.dispatchEvent(new dom.window.Event('change', {bubbles: true}));
assert.equal(profileForm.querySelector('.profile-more-editor .profile-field--full [name="chipNumber"]'),
  sterilizedControl.form.elements.namedItem('chipNumber'), 'chip number remains a full-width field');
assert.ok(profileForm.querySelector('.profile-photo-camera use[href="#ui-camera"]'));
assert.ok(profileForm.querySelector('.profile-editor-section h4 .profile-line-icon--cat'));
let photoPickerClicks = 0;
const photoInputForPicker = profileForm.querySelector('#catPhotoInput');
photoInputForPicker.addEventListener('click', () => { photoPickerClicks++; });
polaroidButton.click();
assert.equal(photoPickerClicks, 1, 'the complete Polaroid remains a photo-selection target');
assert.equal(profileForm.querySelector('.profile-photo-options'), null, 'no add-photo button row below an empty Polaroid');
profileForm.querySelector('.profile-photo-camera').click();
assert.equal(photoPickerClicks, 2, 'the camera badge opens the existing native file picker');
assert.ok(profileForm.querySelector('.profile-insurance-editor summary use[href="#ui-lock"]'));
assert.ok(profileForm.querySelector('.profile-insurance-editor summary use[href="#ui-chevron-right"]'));
assert.ok(profileRoot.querySelector('.profile-back .profile-line-icon--chevron-left, .profile-back svg'));
assert.doesNotMatch(profileForm.textContent, /PROFILE DETAILS/);
const moreDetails = profileForm.querySelector('.profile-more-editor');
moreDetails.open = true;
const chipNumberInput = profileForm.elements.namedItem('chipNumber');
const moreSummaryLabel = profileForm.querySelector('.profile-more-editor [data-profile-summary]');
chipNumberInput.value = 'FICTIONAL-CHIP-001';
chipNumberInput.dispatchEvent(new dom.window.Event('input', {bubbles: true}));
assert.equal(moreSummaryLabel.textContent, '已填 1 项',
  'the collapsed-row summary reflects values entered in the expanded fields');
chipNumberInput.value = '';
chipNumberInput.dispatchEvent(new dom.window.Event('input', {bubbles: true}));
assert.equal(moreSummaryLabel.textContent, '未填写', 'empty disclosure summaries read 未填写');
chipNumberInput.value = 'FICTIONAL-CHIP-001';
moreDetails.open = false;
moreDetails.open = true;
assert.equal(chipNumberInput.value, 'FICTIONAL-CHIP-001',
  'collapsing and reopening optional fields preserves their values');
chipNumberInput.value = '';
profileForm.elements.namedItem('name').value = '未保存草稿';
let allowLeave = false;
uiContext.confirm = () => allowLeave;
profileRoot.querySelector('.form-page-bar [data-action="profile-back"]').click();
assert.ok(profileRoot.querySelector('#catProfileForm'), 'declining the unsaved-changes warning keeps the editor open');
allowLeave = true;
profileRoot.querySelector('.profile-back').click();
assert.equal(profileRoot.querySelector('#catProfileForm'), null, 'confirming return exits the editor');

const uiState = uiContext.MeowPantry.state;
const homeTestCat = {
  id: 'ui-cat', name: '虚构猫咪', breed: '英国短毛猫', sex: 'female', coatColor: '奶牛色',
  birthDate: '2020-02-29', arrivalDate: '2021-01-01',
  insuranceCompany: '虚构保险机构', insurancePercent: 0
};
uiState.cats.push(homeTestCat);
uiState.settings.profileTheme = 'passport';
uiContext.MeowPantry.CatProfileUI.render();
assert.equal(dom.window.document.getElementById('viewProfile').dataset.profileTheme, 'fridge',
  'a saved passport view does not replace the default profile theme after reopening');
assert.equal(profileRoot.querySelector('.profile-home--passport'), null,
  'the passport theme stays hidden until the user explicitly switches to it');
uiState.settings.profileTheme = 'fridge';
uiContext.MeowPantry.CatProfileUI.render();
assert.match(profileRoot.textContent, /虚构猫咪/);
assert.match(profileRoot.textContent, /猫咪档案/);
assert.equal(profileRoot.querySelector('.profile-home-heading-title h3').classList.contains('page-title'), true);
assert.equal(profileRoot.querySelector('.profile-home-heading-title .daily-support').textContent,
  '虚构猫咪 · 3岁11个月');
assert.equal(profileRoot.querySelector('.profile-menu-trigger').textContent, '⋯');
profileRoot.querySelector('.profile-menu-trigger').click();
assert.match(profileRoot.querySelector('.profile-theme-menu').textContent, /编辑资料/);
assert.match(profileRoot.querySelector('.profile-theme-menu').textContent, /页面主题/);
assert.equal(profileRoot.querySelectorAll('.profile-theme-menu .ptm-card').length, 2, 'both themes show as thumbnail cards');
profileRoot.querySelector('.profile-theme-menu [data-action="profile-edit"]').click();
assert.equal(profileRoot.querySelector('.profile-edit-sheet'), null, 'editing shares the create page, not a sheet');
assert.equal(profileRoot.querySelector('.form-hang-tag h3').textContent, '编辑资料');
assert.equal(profileRoot.querySelector('#catProfileForm [name="pinyin"]').readOnly, true);
assert.equal(profileRoot.querySelector('#sterilizationDateField').classList.contains('hidden-view'), true,
  'the sterilization date only shows after choosing 已绝育');
closeProfileEditor();
assert.deepEqual([...profileRoot.querySelectorAll('.profile-sticky-age-group')].map(group => group.textContent),
  ['3岁', '11个月']);
assert.equal(profileRoot.querySelector('.profile-sticky-meta').textContent, '出生 2020.02.29');
assert.equal(profileRoot.querySelector('.profile-sticky-calendar-top small').textContent, '距离 4 岁生日');
assert.equal(profileRoot.querySelector('.profile-sticky-birthday-count').textContent, '1天');
assert.match(profileRoot.querySelector('.profile-sticky-birthday-age').textContent, /^\d{4}\.\d{2}\.\d{2}$/, 'the birthday ticket shows the date');
assert.equal(profileRoot.querySelector('.profile-sticky-progress').dataset.progress, '99.73');
assert.equal(profileRoot.querySelectorAll('.profile-sticky-progress svg.is-on').length, 10, 'a nearly complete year fills every paw');
assert.equal(profileRoot.querySelector('.profile-sticky--age').tagName, 'DIV',
  'fridge age note is display-only, not an edit control');
assert.equal(profileRoot.querySelector('.profile-sticky--birthday').tagName, 'DIV',
  'fridge birthday note is display-only, not an edit control');
assert.equal(profileRoot.querySelector('.profile-sticky--age').dataset.action, undefined);
assert.equal(profileRoot.querySelector('.profile-sticky--birthday').dataset.action, undefined);
profileRoot.querySelector('.profile-sticky--age').click();
assert.equal(profileRoot.querySelector('.profile-edit-sheet'), null,
  'clicking the fridge age note does not open the editor');
assert.equal(profileRoot.querySelector('.profile-sticky--weight'), null);
assert.ok(profileRoot.querySelector('.profile-magnet--age'),
  'the age note carries its decorative magnetic pin');
assert.equal(profileRoot.querySelector('.profile-chart-empty strong').textContent, '还没有体重记录');
assert.equal(profileRoot.querySelector('.profile-chart-empty small').textContent,
  '每月称一次，就能看到虚构猫咪长大。');
assert.equal(profileRoot.querySelector('.profile-chart-controls'), null,
  'the weight filter is hidden when no records exist');
assert.equal(profileRoot.querySelector('.cp-footer'), null,
  'the weight history row is hidden when no records exist');
assert.equal(profileRoot.querySelectorAll('.cp-stat').length, 3,
  'the three medical summary blocks remain visible when there are no visits');
assert.equal(profileRoot.querySelector('.cp-recent'), null,
  'the medical history row is hidden when there are no visits');
assert.equal(profileRoot.querySelector('.cp-empty span').textContent, '还没有就医记录');
assert.ok(profileRoot.querySelector('.cp-empty [data-action="medical-add"]'),
  'the empty medical state provides a direct record entry');
uiState.medicalRecords = [{
  id: 'medical-test', catId: 'ui-cat', visitDate: '2024-02-20',
  title: '疫苗接种', visitType: '疫苗接种', recoveryStatus: '治疗中'
}];
uiContext.MeowPantry.CatProfileUI.render();
assert.ok(profileRoot.querySelector('.cp-stats'));
assert.equal(profileRoot.querySelector('.cp-recent[data-action="medical-detail"]').getAttribute('aria-label'),
  '查看最近就诊：疫苗接种');
assert.equal(profileRoot.querySelector('.cp-medical-foot [data-action="medical-history"]').textContent.trim(), '就医历史',
  'the fridge medical card links to the full history');
openProfileThemeChoices();
profileRoot.querySelector('[data-action="profile-theme"][data-theme="passport"]').click();
{
  const note = profileRoot.querySelector('.cp-note[data-action="medical-detail"]');
  assert.equal(note.dataset.id, 'medical-test', 'the latest-visit note opens that record');
  assert.equal(note.querySelector('strong').textContent, '疫苗接种');
  assert.match(note.querySelector('.cp-note-meta').textContent, /2024-02-20 · 最近就诊/);
  assert.equal(note.querySelector('.cp-state').textContent, '治疗中');
  assert.equal(profileRoot.querySelector('.cp-medical-foot [data-action="medical-history"]').textContent.trim(), '就医历史',
    'the card links to the full medical history');
  assert.deepEqual([...profileRoot.querySelectorAll('.cp-medical .cp-stat')].map(item => item.textContent),
    ['1本年就诊', '1治疗中', '0待复诊'], 'tabs show year, treating and follow-up counts');
  assert.equal(profileRoot.querySelectorAll('.cp-holes span').length, 6, 'the notebook card has six binder holes');
}
openProfileThemeChoices();
profileRoot.querySelector('[data-action="profile-theme"][data-theme="fridge"]').click();
uiState.medicalRecords = [];
uiContext.MeowPantry.CatProfileUI.render();
const originalBirthDateForEmptyState = homeTestCat.birthDate;
homeTestCat.birthDate = '';
uiContext.MeowPantry.CatProfileUI.render();
assert.match(profileRoot.querySelector('.profile-sticky--age').textContent, /已经陪我们未填写出生 未填写$/);
assert.equal(profileRoot.querySelector('.profile-sticky-birthday-count').textContent, '未填写');
assert.equal(profileRoot.querySelector('.profile-sticky--age').dataset.action, undefined);
homeTestCat.birthDate = originalBirthDateForEmptyState;
uiState.weightRecords.push(
  {id: 'weight-old', catId: 'ui-cat', date: '2024-02-21', weightKg: 4.1, recordedAt: 1},
  {id: 'weight-first', catId: 'ui-cat', date: '2024-02-28', weightKg: 4.2, recordedAt: 2},
  {id: 'weight-latest', catId: 'ui-cat', date: '2024-02-28', weightKg: 4.3, recordedAt: 3},
  {id: 'weight-older', catId: 'ui-cat', date: '2024-01-01', weightKg: 3.9, recordedAt: 0}
);
uiContext.MeowPantry.CatProfileUI.render();
assert.equal(profileRoot.querySelector('.cp-latest'), null, 'the fridge trend card shows the latest weight in the chart bubble and polaroid magnet');
assert.equal(profileRoot.querySelector('.cp-delta').textContent, '较上次 +0.1 kg');
assert.match(profileRoot.querySelector('.fh-date').textContent, /最近称重$/);
assert.equal(dom.window.document.getElementById('viewProfile').dataset.profileTheme, 'fridge');
assert.equal(profileRoot.querySelectorAll('.profile-fridge-polaroid').length, 1);
assert.equal(profileRoot.querySelector('.profile-birthday-card'), null,
  'the birthday teaser is integrated into the fridge note instead of duplicating a card');
assert.equal(profileRoot.querySelector('.profile-fridge-gender').getAttribute('aria-label'), '母猫');
assert.ok(profileRoot.querySelector('.profile-fridge-gender svg.profile-line-icon--gender-female'), 'the sex marker is an SVG icon, not a text glyph');
for (const sex of ['male', 'unknown', '']) {
  uiState.cats[0].sex = sex;
  uiContext.MeowPantry.CatProfileUI.render();
  const gender = profileRoot.querySelector('.profile-fridge-gender');
  if (sex === 'male') {
    assert.equal(gender.getAttribute('aria-label'), '公猫');
    assert.ok(gender.querySelector('svg.profile-line-icon--gender-male'));
  } else {
    assert.equal(gender, null, 'an unfilled sex does not reserve space for a marker');
  }
}
uiState.cats[0].sex = 'female';
uiContext.MeowPantry.CatProfileUI.render();
assert.equal(profileRoot.querySelector('.profile-recent-details'), null,
  'recent records are not listed as a collapsed section on the home page');
assert.doesNotMatch(profileRoot.textContent, /仅供记录，体重明显变化请咨询兽医/);
assert.equal(profileRoot.querySelector('.profile-home-functions'), null,
  'profile details are edited from the header rather than a duplicate home row');
assert.ok(profileRoot.querySelector('.cp-footer .cp-range'));
const addWeightButton = profileRoot.querySelector('.cp-btn[data-action="weight-add"]');
assert.match(addWeightButton.textContent, /记体重/);
assert.equal(profileRoot.querySelectorAll('.profile-chart-point').length, 4,
  'same-day weight records remain separate accessible chart points');
assert.equal(profileRoot.querySelector('.cp-delta').textContent,
  '较上次 +0.1 kg');
assert.equal(profileRoot.querySelectorAll('.cp-weight .cp-title svg').length, 1,
  'the fridge weight card title carries one cat face');
assert.equal(profileRoot.querySelectorAll('.profile-chart-point[data-action]').length, 0, 'the trend chart is read-only');
assert.equal(profileRoot.querySelector('.profile-chart-point-cat'), null, 'the curve has no cat faces');
assert.equal(profileRoot.querySelector('.cp-magnet').textContent, '4.3kg',
  'the fridge polaroid magnet summarizes the latest weight');
assert.equal(profileRoot.querySelector('.profile-fridge-gender').parentElement,
  profileRoot.querySelector('.profile-fridge-name').parentElement,
  'the cat name and gender marker share a vertically aligned row');
const originalWeightDates = uiState.weightRecords.map(row => row.date);
uiState.weightRecords.forEach(row => { row.date = '2023-12-04'; });
uiContext.MeowPantry.CatProfileUI.render();
assert.equal(profileRoot.querySelector('.cp-range [data-range="all"]').getAttribute('aria-pressed'), 'true',
  'the range options remain available on the trend card');
assert.equal(profileRoot.querySelectorAll('.cp-range button').length, 3);
uiState.weightRecords.forEach((row, index) => { row.date = originalWeightDates[index]; });
uiContext.MeowPantry.CatProfileUI.render();
assert.deepEqual([...profileRoot.querySelectorAll('.profile-chart-label')].map(label => label.textContent),
  ['01.01', '02.21'], 'same-year chart labels retain month and day; an end label crowding the tick is dropped');
{
  // Start / tick / end labels never overlap (estimated width at the largest theme size), at most 3 labels.
  const noOverlap = () => {
    const labels = [...profileRoot.querySelectorAll('.profile-chart-label')].map(label =>
      ({x: Number(label.getAttribute('x')), half: label.textContent.length * 26 * 0.62 / 2}));
    assert.ok(labels.length >= 1 && labels.length <= 3);
    labels.sort((a, b) => a.x - b.x).forEach((label, index) => {
      assert.ok(label.x - label.half >= 0 && label.x + label.half <= 720, 'label stays inside the chart');
      if (index) assert.ok(label.x - label.half > labels[index - 1].x + labels[index - 1].half, 'labels do not overlap');
    });
  };
  noOverlap();
  const dates = ['2024-09-20', '2024-10-02', '2025-06-01'];
  const saved = uiState.weightRecords.map(row => row.date);
  uiState.weightRecords.slice().sort((a, b) => a.date.localeCompare(b.date)).forEach((row, index) => {
    row.date = dates[Math.min(index, dates.length - 1)];
  });
  uiContext.MeowPantry.CatProfileUI.render();
  const texts = [...profileRoot.querySelectorAll('.profile-chart-label')].map(label => label.textContent);
  assert.ok(texts.includes('2024.10'), 'the tick wins over a crowding start label: ' + texts.join(','));
  assert.ok(!texts.includes('2024.09'), 'the crowding start label is hidden');
  noOverlap();
  uiState.weightRecords.forEach((row, index) => { row.date = saved[index]; });
  uiContext.MeowPantry.CatProfileUI.render();
}
uiState.weightRecords.forEach(row => {
  row.date = row.id === 'weight-old' ? '2025-12-09' : '2026-12-09';
});
uiContext.MeowPantry.CatProfileUI.render();
const crossYearLabels = [...profileRoot.querySelectorAll('.profile-chart-label')];
assert.deepEqual(crossYearLabels.map(label => label.textContent), ['2025.12', '2026.12'],
  'cross-year chart endpoints include their year and month');
assert.ok(crossYearLabels.every(label => Number(label.getAttribute('x')) >= 0 &&
  Number(label.getAttribute('x')) <= 720), 'cross-year endpoint labels stay within the chart viewBox');
uiState.weightRecords.forEach((row, index) => { row.date = originalWeightDates[index]; });
const newestWeight = uiState.weightRecords.find(row => row.id === 'weight-latest');
newestWeight.weightKg = 4.1;
uiContext.MeowPantry.CatProfileUI.render();
assert.equal(profileRoot.querySelector('.cp-delta').textContent,
  '较上次 -0.1 kg');
newestWeight.weightKg = 4.2;
uiContext.MeowPantry.CatProfileUI.render();
assert.equal(profileRoot.querySelector('.cp-delta'), null, 'an unchanged weight shows no delta chip');
newestWeight.weightKg = 4.3;
uiContext.MeowPantry.CatProfileUI.render();
const oldestTestRecord = uiState.weightRecords.find(row => row.id === 'weight-older');
const oldestTestDate = oldestTestRecord.date;
oldestTestRecord.date = '2023-08-01';
uiContext.MeowPantry.CatProfileUI.render();
profileRoot.querySelector('[data-action="profile-range-option"][data-range="m3"]').click();
assert.equal(profileRoot.querySelectorAll('.profile-chart-point').length, 3,
  'the three-month chart excludes older measurements');
profileRoot.querySelector('[data-action="profile-range-option"][data-range="all"]').click();
oldestTestRecord.date = oldestTestDate;
uiContext.MeowPantry.CatProfileUI.render();
profileRoot.querySelector('[data-action="weight-history"]').click();
assert.equal(profileRoot.querySelectorAll('.wh-list > li').length, 4,
  'the history view keeps every weight record available');
assert.match(profileRoot.querySelector('.profile-subpage').textContent, /记录仅供参考，体重突然变化时请咨询兽医/);
assert.equal(profileRoot.querySelectorAll('.wh-list button[data-action="weight-edit"]').length, 4);
assert.equal(profileRoot.querySelector('#viewProfile[data-profile-theme="fridge"] .wh-page, #viewProfile .wh-page') !== null, true,
  'the fridge theme shares the passport weight history page');
profileRoot.querySelector('.subpage-back').click();
profileRoot.querySelector('[data-action="weight-add"]').click();
const weightForm = profileRoot.querySelector('#weightRecordForm');
assert.ok(weightForm);
assert.equal(weightForm.querySelector('.profile-date-control .ios-date-display').textContent, '2024-02-28',
  'weight-record dates share the vertically aligned display while retaining the native picker');
assert.equal(weightForm.elements.namedItem('weightKg').min, '0.1');
assert.equal(weightForm.elements.namedItem('weightKg').max, '30');
assert.equal(weightForm.elements.namedItem('weightKg').step, '0.01');
profileRoot.querySelector('.weight-sheet .profile-editor-close').click();
assert.equal(profileRoot.querySelector('.profile-delete-link'), null,
  'profile deletion is not exposed on the home page');
openProfileEditorFromMenu();
assert.equal(profileRoot.querySelector('.profile-form-hint'), null, 'edit mode omits the create-only helper text');
const dangerDisclosure = profileRoot.querySelector('.profile-danger-zone');
let deletionConfirmation = '';
uiContext.confirm = message => { deletionConfirmation = message; return false; };
dangerDisclosure.querySelector('[data-action="profile-delete"]').click();
assert.match(deletionConfirmation, /4 条体重记录/);
assert.match(deletionConfirmation, /就医记录/);
assert.match(deletionConfirmation, /不能撤销/);
profileRoot.querySelector('.form-page-bar [data-action="profile-back"]').click();
openProfileThemeChoices();
profileRoot.querySelector('[data-action="profile-theme"][data-theme="passport"]').click();
assert.equal(dom.window.document.getElementById('viewProfile').dataset.profileMode, 'home');
assert.equal(dom.window.document.getElementById('viewProfile').dataset.profileTheme, 'passport');
assert.equal(profileRoot.querySelector('.profile-growth-passport-page'), null,
  'the passport is available as a theme rather than a separate page');
assert.equal(profileRoot.querySelector('.growth-passport-book').dataset.page, '0',
 'opening the shared growth passport starts at its identity page');
assert.equal(profileRoot.querySelector('[data-passport-page-number]').textContent, 'CAT · 001');
assert.equal(profileRoot.querySelectorAll('.profile-passport-document').length, 1);
assert.equal(profileRoot.querySelectorAll('[data-action="passport-page-prev"], [data-action="passport-page-next"]').length, 0,
 'passport pages no longer use a separate arrow toolbar');
assert.equal(profileRoot.querySelectorAll('.growth-passport-pagination button').length, 2);
assert.equal(profileRoot.querySelector('.profile-passport-document')
  .contains(profileRoot.querySelector('.growth-passport-pagination')), false,
  'passport page dots sit outside the paper border');
assert.equal(profileRoot.querySelector('.profile-home-heading-title h3').textContent, '猫咪档案');
assert.equal(profileRoot.querySelector('.profile-passport-name-line > strong').textContent, '虚构猫咪');
assert.deepEqual([...profileRoot.querySelectorAll('.profile-passport-info .profile-passport-field small')]
  .map(label => label.textContent), ['性别 / SEX', '出生 / BORN', '品种 / BREED', '毛色 / COLOR']);
assert.deepEqual([...profileRoot.querySelectorAll('.profile-passport-info .profile-passport-field strong')]
  .map(value => value.textContent), ['母猫', '2020.02.29', '英国短毛猫', '奶牛色']);
const profileSeal = profileRoot.querySelector('.profile-passport-stamp');
assert.equal(profileSeal.textContent, 'STATUS未记录');
assert.equal(profileSeal.querySelector('.profile-passport-stamp-arc textPath').textContent, 'STATUS');
assert.equal(profileSeal.querySelector('.profile-passport-stamp-status').textContent, '未记录');
const profileSealFilterId = /url\(#([^)]+)\)/.exec(
  profileSeal.style.getPropertyValue('--profile-passport-stamp-filter'))[1];
const profileSealFilter = dom.window.document.getElementById(profileSealFilterId);
assert.ok(profileSealFilter, 'the passport seal references its SVG texture filter');
assert.deepEqual([
  profileSealFilter.querySelector('feTurbulence').getAttribute('baseFrequency'),
  profileSealFilter.querySelector('feTurbulence').getAttribute('numOctaves'),
  profileSealFilter.querySelector('feTurbulence').getAttribute('seed'),
  profileSealFilter.querySelector('feColorMatrix').getAttribute('values')
], ['.68', '3', '24',
  '0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1.65 -.05']);
const originalSterilizationState = {
  sterilized: homeTestCat.sterilized,
  sterilizationDate: homeTestCat.sterilizationDate
};
homeTestCat.sterilized = true;
homeTestCat.sterilizationDate = '2022-10-04';
uiContext.MeowPantry.CatProfileUI.render();
const datedProfileSeal = profileRoot.querySelector('.profile-passport-stamp');
assert.equal(datedProfileSeal.querySelector('.profile-passport-stamp-arc textPath').textContent, 'NEUTERED');
assert.equal(datedProfileSeal.querySelector('.profile-passport-stamp-status').textContent, '已绝育');
assert.equal(datedProfileSeal.querySelector('.profile-passport-stamp-date').textContent, '2022.10.04');
Object.assign(homeTestCat, originalSterilizationState);
uiContext.MeowPantry.CatProfileUI.render();
const passportMrzLines = [...profileRoot.querySelectorAll('.profile-passport-mrz > span')];
assert.equal(passportMrzLines.length, 2, 'the identity page ends with two machine-readable lines');
assert.match(passportMrzLines[0].textContent, /^P<MEOW<<CAT001/);
assert.match(passportMrzLines[1].textContent, /^MW0001<<<1MEOW2002299F<ISSUED28FEB24<</);
assert.ok(passportMrzLines.every(line => line.textContent.length === 44));
assert.doesNotMatch(profileRoot.querySelector('.profile-passport-document').textContent,
  /已陪伴|到家 2021\.01\.01/,
  'passport identity data no longer shows arrival-duration details');
const storedName = homeTestCat.name;
homeTestCat.name = '阳阳';
uiContext.MeowPantry.CatProfileUI.render();
assert.equal(profileRoot.querySelector('.profile-passport-name-line > span').textContent, 'YANG YANG');
assert.match(profileRoot.querySelector('.profile-passport-mrz > span').textContent, /^P<MEOW<<YANG<YANG/);
homeTestCat.name = storedName;
uiContext.MeowPantry.CatProfileUI.render();
const storedIdentity = {
  sex: homeTestCat.sex, birthDate: homeTestCat.birthDate, breed: homeTestCat.breed,
  coatColor: homeTestCat.coatColor, arrivalDate: homeTestCat.arrivalDate
};
homeTestCat.sex = '';
homeTestCat.birthDate = '';
homeTestCat.breed = '';
homeTestCat.coatColor = '';
homeTestCat.arrivalDate = '';
uiContext.MeowPantry.CatProfileUI.render();
assert.deepEqual([...profileRoot.querySelectorAll('.profile-passport-info .profile-passport-field strong')]
  .map(value => value.textContent), ['—', '—', '—', '—']);
const incompleteMrzLine = profileRoot.querySelector('.profile-passport-mrz > span:nth-child(2)').textContent;
assert.match(incompleteMrzLine, /^MW0001<<<1MEOW0000009X<ISSUED28FEB24<</);
assert.equal(incompleteMrzLine.length, 44,
  'missing optional data is represented by neutral code placeholders');
assert.equal(profileRoot.querySelector('.profile-passport-mrz button'), null,
  'the machine-readable area does not introduce a new edit action');
Object.assign(homeTestCat, storedIdentity);
uiContext.MeowPantry.CatProfileUI.render();
const insertedCat = {id: 'ui-cat-before', name: '前序猫咪'};
uiState.cats.unshift(insertedCat);
uiContext.MeowPantry.CatProfileUI.render();
assert.equal(profileRoot.querySelector('.profile-home-heading-title h3').textContent, '猫咪档案');
assert.equal(profileRoot.querySelector('[data-passport-page-number]').textContent, 'CAT · 002',
  'passport numbering follows the cat sequence rather than the current page');
uiState.cats.shift();
uiContext.MeowPantry.CatProfileUI.render();
assert.equal(profileRoot.querySelectorAll('.growth-passport-curl-handle').length, 0,
  'passport pages have no folded-corner controls or decoration');
const turnTimeouts = [];
const turnFrames = [];
const cancelledTimeouts = [];
const cancelledFrames = [];
uiContext.setTimeout = callback => (turnTimeouts.push(callback), turnTimeouts.length);
uiContext.clearTimeout = id => cancelledTimeouts.push(id);
uiContext.requestAnimationFrame = callback => (turnFrames.push(callback), turnFrames.length);
uiContext.cancelAnimationFrame = id => cancelledFrames.push(id);
profileRoot.querySelector('[data-action="passport-page-dot"][data-page-index="1"]').click();
assert.ok(profileRoot.querySelector('.growth-passport-current .profile-passport-identity'));
assert.ok(profileRoot.querySelector('.growth-passport-underlay .passport-stamp-canvas'));
assert.equal(profileRoot.querySelector('.profile-passport-document').classList.contains('is-turning'), true);
assert.equal(profileRoot.querySelector('.growth-passport-flip-layer').style.height, '248px');
assert.equal(profileRoot.querySelector('.growth-passport-underlay').style.top, '-44px');
assert.ok(profileRoot.querySelector('.growth-passport-flip-front .growth-passport-flip-page--identity'));
assert.ok(profileRoot.querySelector('.growth-passport-flip-back .growth-passport-flip-page--stamps'));
assert.deepEqual(
  [...profileRoot.querySelectorAll('.growth-passport-underlay .passport-event-stamp')].map(stamp => stamp.getAttribute('transform')),
  [...profileRoot.querySelectorAll('.growth-passport-flip-back .passport-event-stamp')].map(stamp => stamp.getAttribute('transform')),
  'the animation back and destination use the same stamp positions'
);
turnTimeouts[0]();
assert.equal(profileRoot.querySelector('.growth-passport-book').dataset.page, '1');
assert.ok(profileRoot.querySelector('.growth-passport-current .passport-stamp-canvas'));
assert.equal(profileRoot.querySelector('.profile-passport-document').classList.contains('is-turning'), false);
assert.equal(profileRoot.querySelector('.growth-passport-flip-layer').style.height, '');
profileRoot.querySelector('[data-action="passport-page-dot"][data-page-index="0"]').click();
assert.ok(profileRoot.querySelector('.growth-passport-flip-back .growth-passport-flip-page--identity'));
assert.ok(profileRoot.querySelector('.growth-passport-flip-back .profile-passport-band'));
assert.ok(profileRoot.querySelector('.growth-passport-underlay .growth-passport-flip-page--identity > .profile-passport-band'));
assert.equal(profileRoot.querySelector('.profile-passport-document').classList.contains('is-turning-to-identity'), true);
turnTimeouts[0]();
turnFrames[0]();
assert.equal(profileRoot.querySelector('.growth-passport-book').dataset.page, '1',
  'an expired callback from the previous turn cannot finish a later turn');
assert.equal(profileRoot.querySelector('.growth-passport-flip-layer').hidden, false);
turnTimeouts[1]();
assert.equal(profileRoot.querySelector('.growth-passport-book').dataset.page, '0');
assert.equal(profileRoot.querySelector('.profile-passport-document').classList.contains('is-turning-to-identity'), false);
assert.ok(profileRoot.querySelector('.growth-passport-current .profile-passport-identity'));
assert.deepEqual(cancelledTimeouts, [1, 2]);
assert.deepEqual(cancelledFrames, [1, 2]);
profileRoot.querySelector('[data-action="passport-page-dot"][data-page-index="1"]').click();
uiContext.MeowPantry.CatProfileUI.render();
turnTimeouts[2]();
turnFrames[2]();
assert.equal(profileRoot.querySelector('.growth-passport-book').dataset.page, '0',
  'a rerender cancels the turn and its delayed callbacks cannot advance the new book');
assert.ok(profileRoot.querySelector('.growth-passport-current .profile-passport-identity'));
uiContext.getComputedStyle = () => ({transform: 'matrix3d(1,0,0,0,0,-0.5,-0.866,0,0,0.866,-0.5,0,0,0,0,1)'});
profileRoot.querySelector('[data-action="passport-page-dot"][data-page-index="1"]').click();
turnFrames[3]();
turnFrames[4]();
assert.equal(profileRoot.querySelector('.growth-passport-book').dataset.page, '1',
  'the indicator follows the destination once the turning front is no longer visible');
assert.equal(profileRoot.querySelector('.profile-passport-document').dataset.passportPage, '0',
  'the document keeps its source-page geometry until the turn completes');
uiContext.MeowPantry.CatProfileUI.render();
turnTimeouts[3]();
assert.equal(profileRoot.querySelector('.growth-passport-book').dataset.page, '0',
  'interrupting an in-progress turn restores its original indicator');
delete uiContext.getComputedStyle;
delete uiContext.setTimeout;
delete uiContext.clearTimeout;
delete uiContext.requestAnimationFrame;
delete uiContext.cancelAnimationFrame;
const rerenderedPassportBook = profileRoot.querySelector('.growth-passport-book');
const rerenderedPassportSpread = profileRoot.querySelector('.growth-passport-spread');
profileRoot.querySelector('[data-action="passport-page-dot"][data-page-index="0"]').click();
assert.equal(profileRoot.querySelector('.growth-passport-book').dataset.page, '0');
profileRoot.querySelector('[data-action="passport-page-dot"][data-page-index="1"]').click();
assert.equal(profileRoot.querySelector('[data-passport-page-number]').textContent, 'CAT · 001');
assert.equal(profileRoot.querySelector('.profile-passport-document').dataset.passportPage, '1',
  'the milestone page exposes its state so the passport band can be hidden');
assert.equal(profileRoot.querySelector('.growth-passport-book'), rerenderedPassportBook,
 'passport dots update the existing book rather than re-rendering the profile');
assert.equal(profileRoot.querySelector('.growth-passport-spread'), rerenderedPassportSpread);
profileRoot.querySelector('.profile-passport-band').click();
assert.equal(profileRoot.querySelector('.growth-passport-book').dataset.page, '0',
  'clicking a non-interactive page area advances and wraps to the identity page');
const passportDocument = profileRoot.querySelector('.profile-passport-document');
passportDocument.dispatchEvent(new dom.window.KeyboardEvent('keydown', {bubbles: true, key: 'Enter'}));
assert.equal(profileRoot.querySelector('.growth-passport-book').dataset.page, '1',
  'Enter advances the focused passport page');
passportDocument.dispatchEvent(new dom.window.KeyboardEvent('keydown', {bubbles: true, key: ' '}));
assert.equal(profileRoot.querySelector('.growth-passport-book').dataset.page, '0',
  'Space advances and wraps the passport page');
profileRoot.querySelector('[data-action="passport-page-dot"][data-page-index="1"]').click();
assert.equal(profileRoot.querySelectorAll('.passport-event-stamp').length, 5,
  'only birth, arrival and earned birthdays are derived from supported profile data');
assert.equal(profileRoot.querySelector('.growth-passport-shadow').hidden, true,
  'the temporary page-turn shadow is removed after the turn completes');
assert.equal(profileRoot.querySelector('.growth-passport-flip-layer').hidden, true,
  'the temporary paper layer is removed after the turn completes');
assert.deepEqual([...profileRoot.querySelectorAll('.passport-event-stamp')].map(stamp =>
  stamp.dataset.stampId), [
  'birth:ui-cat', 'arrival:ui-cat', 'birthday:ui-cat:1', 'birthday:ui-cat:2', 'birthday:ui-cat:3'
]);
assert.deepEqual([...profileRoot.querySelectorAll('.passport-event-stamp')].map(stamp =>
  stamp.dataset.layoutY), ['62', '62', '160', '160', '62'],
  'five earned stamps use three top-row and two bottom-row anchors');
assert.deepEqual([...profileRoot.querySelectorAll('.passport-event-stamp')].map(stamp =>
  stamp.dataset.layoutX), ['58', '170', '112', '228', '282'],
  'birth, arrival and later birthday stamps occupy the top row while birthdays one and two anchor the bottom');
assert.equal(new Set([...profileRoot.querySelectorAll('.passport-stamp-canvas [id]')].map(node =>
  node.id)).size, profileRoot.querySelectorAll('.passport-stamp-canvas [id]').length,
  'stamp filters and local ink gradients have collision-free SVG IDs');
const birthStamp = profileRoot.querySelector('[data-stamp-type="birth"]');
assert.equal(birthStamp.querySelectorAll('.passport-stamp-ink circle').length, 2,
  'the birth stamp retains its double circular border');
assert.deepEqual([...birthStamp.querySelectorAll('.passport-stamp-copy, .passport-stamp-event-name, .passport-stamp-date')]
  .map(node => [node.textContent, node.getAttribute('y')]), [
  ['HELLO WORLD', '-20'], ['出生纪念', '13'], ['2020.02.29', '28']
], 'birth-stamp copy occupies separate top, center and bottom zones');
const arrivalStamp = profileRoot.querySelector('[data-stamp-type="arrival"]');
assert.deepEqual([...arrivalStamp.querySelectorAll('.passport-stamp-copy, .passport-stamp-event-name, .passport-stamp-date')]
  .map(node => node.getAttribute('y')), ['-27', '18', '37'],
  'arrival-stamp copy clears its arch and house illustration');
const firstBirthdayStamp = profileRoot.querySelector('[data-stamp-type="birthday"][data-age="1"]');
assert.ok(firstBirthdayStamp.querySelector('.passport-stamp-ink path[d*="M-12-22h24"]'),
  'the first birthday stamp retains a cake with candles');
assert.ok(firstBirthdayStamp.querySelector('.passport-stamp-ink path[d*="M-30-2"]'),
  'the first birthday stamp retains four-point stars');
assert.equal(firstBirthdayStamp.querySelector('.passport-stamp-number').getAttribute('font-size'), '28');
const secondBirthdayStamp = profileRoot.querySelector('[data-stamp-type="birthday"][data-age="2"]');
assert.ok(secondBirthdayStamp.querySelector('.passport-stamp-ink path[d*="M-18-27"]'),
  'the second birthday stamp retains its line crown');
assert.ok(secondBirthdayStamp.querySelector('.passport-stamp-ink path[d*="M-49-6v-10q0-8"]'),
  'the second birthday stamp retains its continuous open rounded frame');
assert.deepEqual([
  birthStamp.dataset.layoutRotation,
  arrivalStamp.dataset.layoutRotation,
  firstBirthdayStamp.dataset.layoutRotation,
  secondBirthdayStamp.dataset.layoutRotation
], ['-13', '8', '9', '-8'], 'the confirmed stamp angles are event-specific');
assert.equal(firstBirthdayStamp.dataset.layoutScale, '1',
  'stamp scale stays within the fixed-height page while the canvas provides a second row');
assert.equal(profileRoot.querySelectorAll('[data-stamp-type="vaccination"], [data-stamp-type="health-check"], [data-stamp-type="recovery"]').length, 0,
  'no medical event stamps are fabricated without structured source records');
assert.equal(profileRoot.querySelector('.growth-passport-section-label').textContent, 'MILESTONE COLLECTION');
assert.equal(profileRoot.querySelector('.passport-stamp-heading > h3').textContent, '成长印记');
assert.match(profileRoot.textContent, /真实出生日期不会更改/);
assert.match(profileRoot.textContent, /每一次成长，都值得盖上一枚印章/);
assert.equal(profileRoot.querySelector('.passport-date-rule') !== null, true,
  'the February 29 explanation remains on the relevant stamp page');
assert.equal(profileRoot.querySelectorAll('.growth-passport-pagination button').length, 2,
  'future birthdays do not force additional passport pages');
const sourceCat = uiState.cats.find(cat => cat.id === 'ui-cat');
const originalArrivalDate = sourceCat.arrivalDate;
sourceCat.arrivalDate = sourceCat.birthDate;
uiContext.MeowPantry.CatProfileUI.render();
profileRoot.querySelector('[data-action="passport-page-dot"][data-page-index="1"]').click();
assert.deepEqual([...profileRoot.querySelectorAll('.passport-event-stamp')].slice(0, 2).map(stamp =>
  stamp.dataset.stampId), ['birth:ui-cat', 'arrival:ui-cat'],
  'same-day events remain distinct and use a stable tie-break order');
sourceCat.arrivalDate = originalArrivalDate;
uiContext.MeowPantry.CatProfileUI.render();
const originalBirthDate = sourceCat.birthDate;
sourceCat.birthDate = '2024-02-28';
sourceCat.arrivalDate = '';
uiContext.MeowPantry.CatProfileUI.render();
profileRoot.querySelector('[data-action="passport-page-dot"][data-page-index="1"]').click();
assert.deepEqual([...profileRoot.querySelectorAll('.passport-event-stamp')].map(stamp =>
  stamp.dataset.stampId), ['birth:ui-cat'],
  'a profile with one valid source event shows one stamp without placeholders');
const svgPrototype = dom.window.SVGElement.prototype;
const originalSvgRect = svgPrototype.getBoundingClientRect;
const originalSvgBBox = svgPrototype.getBBox;
let bboxReads = 0;
let boxWidth = 88;
svgPrototype.getBoundingClientRect = function () {
  return this.classList.contains('passport-stamp-canvas')
    ? {width: 320, height: 175} : originalSvgRect.call(this);
};
svgPrototype.getBBox = function () {
  bboxReads++;
  return this.classList.contains('passport-stamp-date')
    ? {x: -25, y: 20, width: 50, height: 10}
    : {x: -36, y: -36, width: boxWidth, height: 72};
};
profileRoot.querySelector('[data-action="passport-page-dot"][data-page-index="0"]').click();
profileRoot.querySelector('[data-action="passport-page-dot"][data-page-index="1"]').click();
const firstMeasuredTransform = profileRoot.querySelector('.growth-passport-current .passport-event-stamp').getAttribute('transform');
const initialBBoxReads = bboxReads;
assert.ok(initialBBoxReads > 0);
boxWidth = 120;
profileRoot.querySelector('[data-action="passport-page-dot"][data-page-index="0"]').click();
profileRoot.querySelector('[data-action="passport-page-dot"][data-page-index="1"]').click();
assert.equal(bboxReads, initialBBoxReads, 'the same page and dimensions reuse measured SVG layout');
assert.equal(profileRoot.querySelector('.growth-passport-current .passport-event-stamp').getAttribute('transform'),
  firstMeasuredTransform, 'changed SVG measurement does not make an unchanged page jump');
sourceCat.birthDate = '2024-02-27';
uiContext.MeowPantry.CatProfileUI.render();
profileRoot.querySelector('[data-action="passport-page-dot"][data-page-index="0"]').click();
profileRoot.querySelector('[data-action="passport-page-dot"][data-page-index="1"]').click();
assert.ok(bboxReads > initialBBoxReads, 'a changed event date invalidates the measured layout');
svgPrototype.getBoundingClientRect = originalSvgRect;
if (originalSvgBBox) svgPrototype.getBBox = originalSvgBBox;
else delete svgPrototype.getBBox;
sourceCat.birthDate = originalBirthDate;
sourceCat.arrivalDate = originalArrivalDate;
uiContext.MeowPantry.CatProfileUI.render();
sourceCat.sterilized = true;
sourceCat.sterilizationDate = '2022-10-10';
uiContext.MeowPantry.CatProfileUI.render();
profileRoot.querySelector('[data-action="passport-page-dot"][data-page-index="1"]').click();
const sterilizationStamp = profileRoot.querySelector('[data-stamp-type="sterilization"]');
assert.ok(sterilizationStamp, 'a confirmed sterilization date creates one medal stamp');
assert.equal(sterilizationStamp.dataset.layoutRotation, '11',
  'the medal rotation is supplied by the shared layout layer');
assert.equal(sterilizationStamp.dataset.layoutX, '282');
assert.equal(sterilizationStamp.dataset.layoutY, '62');
assert.equal(sterilizationStamp.dataset.layoutScale, '1',
  'stamp scale starts neutral and is normalized from its visible SVG bounds');
assert.ok([...profileRoot.querySelectorAll('.passport-event-stamp')].every(stamp =>
  ['62', '160'].includes(stamp.dataset.layoutY)),
  'earned stamps remain in the two-row milestone layout');
const canonicalStampRows = Object.fromEntries([...profileRoot.querySelectorAll('.passport-event-stamp')].map(stamp =>
  [stamp.dataset.stampType + (stamp.dataset.age ? ':' + stamp.dataset.age : ''),
    [stamp.dataset.layoutX, stamp.dataset.layoutY]]));
assert.deepEqual(canonicalStampRows, {
  birth: ['58', '62'],
  arrival: ['170', '62'],
  'birthday:1': ['112', '160'],
  'birthday:2': ['228', '160'],
  sterilization: ['282', '62']
}, 'birth, arrival and sterilization form the first row, followed by first and second birthdays');
assert.equal(sterilizationStamp.querySelector('rect[x="-22"][y="-65"][width="44"][height="8"]') !== null, true,
  'the medal retains the complete top hanger');
assert.ok(sterilizationStamp.querySelector('path[d^="M-19 -54H19V-35"]'),
  'the ribbon remains above and outside the medal circle');
assert.equal(sterilizationStamp.querySelectorAll('circle[cx="0"][cy="10"]').length, 2,
  'the medal retains its double circular border');
assert.ok(sterilizationStamp.querySelector('path[d^="M-16 0 L-18 -17"]'),
  'the medal retains the closed-eye smiling cat portrait');
assert.ok(sterilizationStamp.querySelector('path[d^="M-22 3 Q-28 19 -12 27"]'),
  'the medal retains both laurel branches');
assert.deepEqual([...sterilizationStamp.querySelectorAll('text')].map(text => text.textContent),
  ['BRAVE KITTY', '绝育纪念', '2022.10.10'],
  'the medal keeps its clear English, event title and actual event date');
assert.equal(sterilizationStamp.querySelector('[filter] text'), null,
  'small medal text remains outside the grain filter');
const medalIds = [...sterilizationStamp.querySelectorAll('[id]')].map(node => node.id);
assert.equal(medalIds.length, 4, 'the medal defines its fade, fade mask, ink texture and ribbon mask');
assert.equal(new Set(medalIds).size, medalIds.length, 'all medal visual resources have unique IDs');
assert.match(medalIds.find(id => id.startsWith('neutering-ink-texture-')), /^neutering-ink-texture-/);
const medalFilter = sterilizationStamp.querySelector('filter[id^="neutering-ink-texture-"]');
assert.equal(medalFilter.querySelector('feTurbulence').getAttribute('baseFrequency'), '0.68');
assert.equal(medalFilter.querySelector('feTurbulence').getAttribute('numOctaves'), '3');
assert.equal(medalFilter.querySelector('feTurbulence').getAttribute('seed'), '24');
assert.equal(medalFilter.querySelector('feColorMatrix').getAttribute('values'),
  '0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1.65 -0.05');
assert.equal(sterilizationStamp.querySelector('mask[id^="neutering-ribbon-cutout-"] path[fill="black"]') !== null, true,
  'the medal ribbon preserves its two transparent inset stripes');
sourceCat.sterilizationDate = '2099-10-10';
uiContext.MeowPantry.CatProfileUI.render();
profileRoot.querySelector('[data-action="passport-page-dot"][data-page-index="1"]').click();
assert.equal(profileRoot.querySelectorAll('[data-stamp-type="sterilization"]').length, 0,
  'a future sterilization date does not create an earned stamp');
delete sourceCat.sterilized;
delete sourceCat.sterilizationDate;
uiContext.MeowPantry.CatProfileUI.render();
profileRoot.querySelector('[data-action="passport-page-dot"][data-page-index="0"]').click();
assert.equal(profileRoot.querySelector('.growth-passport-book').dataset.page, '0',
  'the page indicator supports returning to the identity page');
assert.equal(dom.window.document.getElementById('viewProfile').dataset.profileMode, 'home');
openProfileThemeChoices();
assert.match(profileRoot.querySelector('.profile-theme-menu').textContent, /护照/);
assert.doesNotMatch(profileRoot.querySelector('.profile-theme-menu').textContent, /护照主题/);
profileRoot.querySelector('[data-action="profile-theme"][data-theme="passport"]').click();
assert.equal(dom.window.document.getElementById('viewProfile').dataset.profileTheme, 'passport');
assert.equal(profileRoot.querySelector('.profile-home--passport') !== null, true,
  'the selected growth passport theme renders the shared passport component');
assert.ok(profileRoot.querySelector('.profile-passport-pattern pattern'));
assert.equal(profileRoot.querySelector('.growth-passport-book').dataset.page, '0',
  'the saved passport theme opens on the identity page');
assert.equal(profileRoot.querySelector('[data-passport-page-number]').textContent, 'CAT · 001');
assert.equal(profileRoot.querySelector('.growth-passport-pagination button[aria-current="page"]').dataset.pageIndex, '0');
assert.equal(profileRoot.querySelectorAll('.profile-passport-document').length, 1,
  'the theme renders one identity page instead of a duplicate identity card');
assert.equal(profileRoot.querySelectorAll('[data-action="passport-open"]').length, 0,
  'the growth passport theme has no duplicate passport entry');
assert.equal(profileRoot.querySelector('.profile-home-functions'), null,
  'profile details are edited from the header rather than a duplicate home row');
assert.equal(profileRoot.querySelector('.profile-home-heading-title h3').textContent, '猫咪档案');
assert.equal(profileRoot.querySelector('.profile-chart').getAttribute('viewBox'), '0 0 720 270',
  'the passport trend chart uses the full-bleed plot geometry');
assert.equal(profileRoot.querySelector('.profile-chart').getAttribute('role'), 'img');
assert.match(profileRoot.querySelector('.profile-chart').getAttribute('aria-label'), /体重趋势，共4条记录/);
assert.equal(profileRoot.querySelector('.profile-chart-point--last .profile-chart-bubble text').textContent, '4.3 kg',
  'the passport chart labels its latest weight in a bubble');
assert.equal(profileRoot.querySelectorAll('.profile-chart-value').length, 1, 'the middle point shows its value');
assert.ok(profileRoot.querySelector('.profile-chart-fill'), 'the trend line has an area fill');
assert.ok(profileRoot.querySelector('.profile-chart-base'), 'the trend chart has a dashed baseline');
assert.equal(profileRoot.querySelector('.cp-delta').textContent, '较上次 +0.1 kg');
assert.ok(profileRoot.querySelector('.cp-delta svg'), 'a rising weight shows an up arrow');
assert.equal(profileRoot.querySelector('.cp-weight .cp-title h3').textContent, '体重趋势');
assert.equal(profileRoot.querySelector('.cp-watermark'), null, 'the passport cards carry no paw watermark');
assert.equal(profileRoot.querySelectorAll('.cp-face, .cp-magnet').length, 0,
  'passport cards have no fridge-only decoration');
assert.equal(profileRoot.querySelector('.profile-passport-stamp').textContent, 'STATUS未记录',
  'the passport stamp reflects the available sterilization status');
assert.equal(profileRoot.querySelector('.profile-passport-stats'), null);
assert.equal(profileRoot.querySelector('.cp-latest'), null, 'the passport trend card shows the latest weight in the chart bubble');
assert.equal(uiState.weightRecords.length, 4, 'theme switching preserves weight records');
{
  profileRoot.querySelector('[data-action="weight-history"]').click();
  const page = profileRoot.querySelector('.wh-page');
  assert.ok(page, 'the passport weight history is its own page');
  assert.equal(page.querySelector('.subpage-header h3').textContent, '体重历史');
  assert.equal(page.querySelector('.subpage-back').getAttribute('aria-label'), '返回档案');
  assert.equal(page.querySelector('.wh-footnote').textContent, '记录仅供参考，体重突然变化时请咨询兽医。');
  assert.doesNotMatch(page.textContent, /WEIGHT JOURNAL|全部体重记录|返回档案</, 'no English kicker or text back link');
  assert.equal(page.querySelector('.profile-chart'), null, 'the history page carries no trend curve');
  assert.equal(page.querySelector('[data-action="weight-add"]'), null, 'the history page has no add-weight button');
  assert.deepEqual([...page.querySelectorAll('.wh-stat')].map(item => item.textContent.replace(/^.+?现在/, '现在')),
    ['现在4.3kg', '已称重4次', '最近一次今天']);
  assert.equal(page.querySelector('.wh-hint').textContent, '轻点一条记录，可以修改');
  assert.ok(page.querySelector('.wh-tape'), 'the history paper carries a tape strip');
  assert.equal(page.querySelector('.wh-year'), null, 'rows carry their full date instead of year headings');
  const items = [...page.querySelectorAll('.wh-item')];
  assert.equal(items.length, 4, 'every weight record stays listed');
  assert.deepEqual(items.map(item => item.querySelector('.wh-when small').textContent), ['今天', '今天', '7 天前', '1 个月前 · 首次']);
  assert.deepEqual(items.map(item => item.querySelector('.wh-weight').firstChild.textContent), ['4.3', '4.2', '4.1', '3.9']);
  assert.ok(items[0].querySelector('.wh-weight').classList.contains('is-latest'));
    assert.ok(items.every(item => item.querySelector('button[data-action="weight-edit"]').dataset.id));
  assert.equal(items.length, page.querySelectorAll('button[data-action="weight-edit"]').length);
  page.querySelector('.subpage-back').click();
  assert.ok(profileRoot.querySelector('.cp-weight'), 'the back arrow returns to the profile');
  assert.equal(profileRoot.querySelectorAll('.profile-chart-point[data-action], .profile-chart-point[role], .profile-chart-point[tabindex]').length, 0,
    'the passport trend chart is read-only');
  profileRoot.querySelector('[data-action="weight-add"]').click();
  assert.ok(profileRoot.querySelector('.we-page .fm-card'), 'the weight editor uses the shared form page');
  assert.equal(profileRoot.querySelector('#weightSheetTitle').textContent, '记录体重');
  assert.equal(profileRoot.querySelector('.we-page .fm-card .fm-title'), null, 'the page title sits outside the card');
  assert.equal(profileRoot.querySelector('.fm-bar .ios-btn-primary').textContent, '保存体重');
  assert.equal(profileRoot.querySelector('.we-page .fm-field textarea').placeholder, '例如：饭后称的、刚洗完澡');
  assert.equal(profileRoot.querySelectorAll('.we-page .fm-field b').length, 2, 'only the required fields carry a star');
  assert.doesNotMatch(profileRoot.textContent, /阳阳|所属档案/);
  assert.ok(profileRoot.querySelector('#weightRecordForm [name="weightKg"]') && profileRoot.querySelector('#weightRecordForm [name="date"]'));
  assert.equal(profileRoot.querySelector('.fm-card [data-action="weight-delete"]'), null, 'a new record has no delete action');
  profileRoot.querySelector('.weight-sheet .profile-editor-close').click();
  assert.ok(profileRoot.querySelector('.cp-weight'));
  uiState.weightRecords.push({id: 'weight-prev-year', catId: 'ui-cat', date: '2023-02-27', weightKg: 4.5, recordedAt: -1});
  uiContext.MeowPantry.CatProfileUI.render();
  profileRoot.querySelector('[data-action="weight-history"]').click();
  assert.equal(profileRoot.querySelectorAll('.wh-item').length, 5, 'older-year records stay listed');
  assert.match(profileRoot.querySelector('.wh-item:last-child .wh-when small').textContent, /^1 年前 · 首次$/);
  assert.equal(profileRoot.querySelector('.wh-stat--count b').textContent, '5次');
  uiState.weightRecords.pop();
  profileRoot.querySelector('.subpage-back').click();
}
const passportHome = profileRoot.querySelector('.profile-home--passport');
const passportBook = profileRoot.querySelector('.growth-passport-book');
const passportSpread = profileRoot.querySelector('.growth-passport-spread');
profileRoot.querySelector('[data-action="passport-page-dot"][data-page-index="1"]').click();
assert.equal(profileRoot.querySelector('.profile-home--passport'), passportHome,
  'turning a passport page does not re-render the cat profile home');
assert.equal(profileRoot.querySelector('.growth-passport-book'), passportBook);
assert.equal(profileRoot.querySelector('.growth-passport-spread'), passportSpread);
assert.equal(profileRoot.querySelectorAll('.passport-event-stamp').length, 5,
  'the passport theme uses the derived event collection');
assert.equal(profileRoot.querySelector('[data-passport-page-number]').textContent, 'CAT · 001');
const stableStampStyles = new Map([...profileRoot.querySelectorAll('.passport-event-stamp')].map(stamp =>
  [stamp.dataset.stampId, stamp.getAttribute('transform')]));
uiToday = '2027-02-28';
uiContext.MeowPantry.CatProfileUI.render();
profileRoot.querySelector('[data-action="passport-page-dot"][data-page-index="1"]').click();
assert.equal(profileRoot.querySelectorAll('.passport-event-stamp').length, 5,
  'a full sheet holds five chronologically sorted life-event stamps');
for (const stamp of profileRoot.querySelectorAll('.passport-event-stamp')) {
  if (stableStampStyles.has(stamp.dataset.stampId)) {
    assert.equal(stamp.getAttribute('transform'), stableStampStyles.get(stamp.dataset.stampId),
      'previously earned stamp positions remain stable as new events are appended');
  }
}
assert.equal(profileRoot.querySelectorAll('.growth-passport-pagination button').length, 3,
  'events beyond five continue onto another passport sheet');
profileRoot.querySelector('[data-action="passport-page-dot"][data-page-index="2"]').click();
assert.deepEqual([...profileRoot.querySelectorAll('.passport-event-stamp')].map(stamp =>
  stamp.dataset.stampId), ['birthday:ui-cat:4', 'birthday:ui-cat:5', 'birthday:ui-cat:6', 'birthday:ui-cat:7'],
  'later birthdays are appended chronologically to the following sheet');
uiToday = '2024-02-28';
uiContext.MeowPantry.CatProfileUI.render();
const originalPassportBirthDate = uiState.cats[0].birthDate;
uiState.cats[0].birthDate = '2000-02-28';
uiContext.MeowPantry.CatProfileUI.render();
assert.ok(profileRoot.querySelectorAll('.growth-passport-pagination button').length > 4,
  'passport indicators expand when real birthday history needs more stamp sheets');
uiState.cats[0].birthDate = originalPassportBirthDate;
uiContext.MeowPantry.CatProfileUI.render();

openProfileThemeChoices();
profileRoot.querySelector('[data-action="profile-theme"][data-theme="fridge"]').click();
const leapBirthDate = uiState.cats[0].birthDate;
uiState.cats[0].birthDate = '2020-03-01';
uiContext.MeowPantry.CatProfileUI.render();
openProfileThemeChoices();
profileRoot.querySelector('[data-action="profile-theme"][data-theme="passport"]').click();
profileRoot.querySelector('[data-action="passport-page-dot"][data-page-index="1"]').click();
assert.equal(profileRoot.querySelector('.passport-date-rule'), null,
  'ordinary birthdays do not display the February 29 calculation note');
uiState.cats[0].birthDate = leapBirthDate;
uiContext.MeowPantry.CatProfileUI.render();
openProfileThemeChoices();
profileRoot.querySelector('[data-action="profile-theme"][data-theme="fridge"]').click();
uiState.cats[0].birthDate = '2020-02-28';
uiContext.MeowPantry.CatProfileUI.render();
assert.deepEqual([...profileRoot.querySelectorAll('.profile-sticky-age-group')].map(group => group.textContent),
  ['4岁'],
  'the fridge age card identifies the age reached on the actual birthday');
assert.equal(profileRoot.querySelector('.profile-sticky-birthday-count').textContent, '0天');
assert.match(profileRoot.querySelector('.profile-sticky-birthday-age').textContent, /^\d{4}\.\d{2}\.\d{2}$/, 'the birthday ticket shows the date');
assert.equal(profileRoot.querySelector('.profile-sticky-progress').dataset.progress, '0.00');
assert.equal(profileRoot.querySelectorAll('.profile-sticky-progress svg.is-on').length, 0);
assert.equal(profileRoot.querySelector('.profile-birthday-card'), null);
uiState.cats[0].birthDate = leapBirthDate;
uiContext.MeowPantry.CatProfileUI.render();
const originalWeights = structuredClone(uiState.weightRecords);
uiState.weightRecords = [];
uiContext.MeowPantry.CatProfileUI.render();
assert.equal(profileRoot.querySelector('.profile-chart'), null, 'empty weight history has no empty coordinate chart');
assert.match(profileRoot.querySelector('.profile-chart-empty').textContent, /还没有体重记录/);
assert.equal(profileRoot.querySelector('.profile-chart-controls'), null);
assert.equal(profileRoot.querySelector('.cp-footer'), null);
openProfileThemeChoices();
profileRoot.querySelector('[data-action="profile-theme"][data-theme="passport"]').click();
assert.equal(profileRoot.querySelector('.profile-passport-stats'), null);
assert.equal(profileRoot.querySelector('.cp-weight [data-action="weight-add"]') !== null, true,
  'the trend card keeps its add-weight action when there are no measurements');
openProfileThemeChoices();
profileRoot.querySelector('[data-action="profile-theme"][data-theme="fridge"]').click();
uiState.weightRecords.push({id: 'weight-single', catId: 'ui-cat', date: '2024-02-28', weightKg: 4.4, recordedAt: 4});
uiContext.MeowPantry.CatProfileUI.render();
assert.equal(profileRoot.querySelectorAll('.profile-chart-point').length, 1);
assert.equal(profileRoot.querySelector('.profile-chart-line'), null, 'a single measurement has no fabricated trend line');
assert.equal(profileRoot.querySelectorAll('.profile-chart-label').length, 1,
  'a single measurement date is labeled once');
assert.match(profileRoot.textContent, /再记录一次，就能看到体重趋势。/);
uiState.weightRecords = originalWeights;
uiContext.MeowPantry.CatProfileUI.render();

(async () => {
  openProfileEditorFromMenu();
  let status = profileRoot.querySelector('#catProfileForm [name="sterilized"]');
  assert.equal(status.value, '', 'legacy profile without a status remains unknown');
  closeProfileEditor();
  uiState.cats[0].sterilized = false;
  uiState.cats[0].sex = 'unknown';
  uiState.cats[0].sterilizationDate = '2022-01-03';
  openProfileEditorFromMenu();
  status = profileRoot.querySelector('#catProfileForm [name="sterilized"]');
  assert.equal(status.value, 'false', 'existing false status is not inferred as blank');
  assert.equal(profileRoot.querySelector('#catProfileForm [name="sex"]').value, 'unknown',
    'legacy unknown sex values remain unchanged in the form');
  assert.equal(profileRoot.querySelector('#catProfileForm [data-action="profile-segment"][data-value="unknown"]'), null);
  assert.equal(profileRoot.querySelector('#sterilizationDateField').classList.contains('hidden-view'), true,
    'the sterilization date field only shows once 已绝育 is chosen');
  assert.equal(profileRoot.querySelector('#catProfileForm [name="sterilizationDate"]').value, '2022-01-03');
  closeProfileEditor();
  delete uiState.cats[0].sterilizationDate;
  uiState.cats[0].sex = 'female';
  delete uiState.cats[0].sterilized;
  uiState.cats[0].allergies = '虚构过敏';
  openProfileEditorFromMenu();
  assert.equal(profileRoot.querySelector('.profile-insurance-editor summary .profile-editor-summary-end small').textContent,
    '已填 2 项', 'insurance summary counts only fields with saved values');
  assert.equal(profileRoot.querySelector('.profile-more-editor summary .profile-editor-summary-end small').textContent,
    '已填 1 项', 'additional-data summary counts only fields with saved values');
  assert.equal(profileRoot.querySelector('.profile-insurance-editor').open, false, 'optional sections start collapsed');
  assert.equal(profileRoot.querySelector('.profile-more-editor').open, false, 'optional sections start collapsed');
  closeProfileEditor();
  delete uiState.cats[0].allergies;
  delete uiState.cats[0].insuranceCompany;
  delete uiState.cats[0].insurancePercent;
  openProfileEditorFromMenu();
  profileRoot.querySelector('#catProfileForm [name="name"]').value = '照片上传保留草稿';
  profileRoot.querySelector('#catProfileForm [name="breed"]').value = '虚构测试品种';
  const fileInput = dom.window.document.getElementById('catPhotoInput');
  Object.defineProperty(fileInput, 'files', {
    configurable: true,
    value: [new dom.window.File(['fictional image'], 'fictional.jpg', {type: 'image/jpeg'})]
  });
  const photoPreview = new Promise(resolve => {
    const observer = new dom.window.MutationObserver(() => {
      if (profileRoot.querySelector('img[alt="猫咪照片"]')) {
        observer.disconnect();
        resolve();
      }
    });
    observer.observe(profileRoot, {childList: true, subtree: true});
  });
  fileInput.dispatchEvent(new dom.window.Event('change', {bubbles: true}));
  await photoPreview;
  assert.equal(profileRoot.querySelector('#catProfileForm [name="name"]').value, '照片上传保留草稿',
    'photo staging preserves unsaved profile form fields');
  assert.equal(profileRoot.querySelector('#catProfileForm [name="breed"]').value, '虚构测试品种');
  assert.equal(profileRoot.querySelector('.profile-photo-meta'), null);
  assert.equal(profileRoot.querySelector('.profile-photo-links'), null);
  assert.equal(profileRoot.querySelector('.profile-photo-polaroid-caption').textContent, '', 'a saved photo leaves the white edge blank');
  assert.equal(profileRoot.querySelector('.profile-photo-help'), null);
  profileRoot.querySelector('.profile-photo-camera').click();
  const savedPhotoMenu = profileRoot.querySelector('.profile-photo-options');
  assert.equal(savedPhotoMenu.hidden, false);
  assert.deepEqual([...savedPhotoMenu.querySelectorAll('button')].map(button => button.textContent.trim()),
    ['更换照片', '移除照片'], 'existing photos expose replace and remove actions from the camera menu');
  profileRoot.dispatchEvent(new dom.window.KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
  assert.equal(savedPhotoMenu.hidden, true, 'Escape closes the photo action menu');
  assert.equal(profileRoot.querySelector('.profile-insurance-editor summary .profile-editor-summary-end small').textContent, '未填写',
    'empty collapsed insurance fields read 未填写');
  assert.equal(stagedPhotoInput.mimeType, 'image/jpeg');
  profileRoot.querySelector('#catProfileForm').dispatchEvent(
    new dom.window.Event('submit', {bubbles: true, cancelable: true}));
  assert.equal(photoCommit.photoAttachmentId, 'ui-profile-photo');
  assert.ok(photoCommit.attachmentIds.includes('ui-profile-photo'),
    'photo attachment and profile reference enter the same save operation');
  assert.equal(photoCommit.name, '照片上传保留草稿');
  assert.equal(photoCommit.breed, '虚构测试品种');
  openProfileEditorFromMenu();
  const savedPhotoId = uiState.cats[0].photoAttachmentId;
  profileRoot.querySelector('.profile-photo-camera').click();
  profileRoot.querySelector('.profile-photo-options [data-action="profile-photo-remove"]').click();
  assert.equal(profileRoot.querySelector('.profile-photo-polaroid').getAttribute('aria-label'), '点击添加猫咪照片');
  assert.equal(profileRoot.querySelector('#catProfileForm [name="name"]').value, '照片上传保留草稿',
    'removing a photo preserves other unsaved form values');
  assert.equal(uiState.cats[0].photoAttachmentId, savedPhotoId,
    'removing a photo in the editor does not mutate the saved profile before saving');
  console.log('Cat profile model, calendar, weights, photo flow, themes and passport passed.');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
