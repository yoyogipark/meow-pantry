// 首页右上角的菜单：编辑资料、选页面主题。

import { cx } from '../cx';
import { UiIcon } from '../components/UiIcon';
import { LineIcon } from './LineIcon';
import type { ProfileActions, ProfileTheme } from './types';

const pictures: Record<ProfileTheme, React.ReactNode> = {
  fridge: (
    <svg viewBox="0 0 100 58" aria-hidden="true">
      <defs><pattern id="ptm-dots" width="8" height="8" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r=".9" fill="#F0D6B6" /></pattern></defs>
      <rect width="100" height="58" rx="8" fill="#FDF5EA" /><rect width="100" height="58" rx="8" fill="url(#ptm-dots)" />
      <g transform="rotate(-6 30 30)"><rect x="12" y="10" width="34" height="38" rx="3" fill="#FFFFFF" /><rect x="16" y="14" width="26" height="22" rx="2" fill="#F3E6D6" /></g>
      <rect x="56" y="10" width="28" height="16" rx="2" fill="#FBF0BF" transform="rotate(3 70 18)" />
      <rect x="60" y="32" width="26" height="14" rx="2" fill="#BFD8EC" transform="rotate(-3 73 39)" /><circle cx="50" cy="12" r="5" fill="#CFC2E8" />
    </svg>
  ),
  passport: (
    <svg viewBox="0 0 100 58" aria-hidden="true">
      <rect width="100" height="58" rx="8" fill="#FFF8EA" /><rect x="10" y="7" width="38" height="4" rx="2" fill="#D9CBB8" /><rect x="74" y="6" width="16" height="6" rx="3" fill="#FBE3CC" />
      <path d="M10 16H90" stroke="#EBCFAE" strokeWidth="1.2" strokeDasharray="3 2.5" />
      <rect x="10" y="21" width="26" height="28" rx="3" fill="#EADBC6" /><rect x="42" y="23" width="30" height="4" rx="2" fill="#E3D3BC" />
      <rect x="42" y="31" width="44" height="4" rx="2" fill="#EFE2CF" /><rect x="42" y="39" width="36" height="4" rx="2" fill="#EFE2CF" />
      <circle cx="82" cy="45" r="7" fill="none" stroke="#6F97C2" strokeWidth="1.8" /><circle cx="82" cy="45" r="3.4" fill="none" stroke="#6F97C2" strokeWidth="1" />
    </svg>
  )
};
const themes: [ProfileTheme, string][] = [['fridge', '冰箱贴'], ['passport', '护照']];

export function ThemeMenu({ theme, actions }: { theme: ProfileTheme; actions: ProfileActions }) {
  return (
    <>
      <div className="profile-menu-scrim" aria-hidden="true" />
      <div className="profile-theme-menu" role="menu" aria-label="档案选项">
        <span className="ptm-arrow" aria-hidden="true" />
        <button type="button" role="menuitem" className="ptm-edit" data-action="profile-edit" onClick={actions.edit}>
          <span className="ptm-edit-icon" aria-hidden="true"><LineIcon name="edit" /></span>
          <span className="ptm-edit-text"><strong>编辑资料</strong><small>名字、生日、照片</small></span>
          <UiIcon name="chevron-right" />
        </button>
        <div className="ptm-sep" aria-hidden="true" />
        <p className="ptm-label">页面主题</p>
        <div className="profile-theme-options" role="group" aria-label="选择档案主题">
          {themes.map(([id, name]) => (
            <button key={id} type="button" className={cx('ptm-card', id === theme && 'active')} data-action="profile-theme" data-theme={id} aria-pressed={id === theme} onClick={() => actions.changeTheme(id)}>
              <span className="ptm-thumb">{pictures[id]}{id === theme && <span className="ptm-check" aria-hidden="true">✓</span>}</span>
              <span className="ptm-name">{name}</span>
            </button>
          ))}
        </div>
      </div>
    </>
  );
}
