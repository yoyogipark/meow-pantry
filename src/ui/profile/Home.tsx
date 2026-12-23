// 档案首页：冰箱贴和护照两种主题。

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { displayDate } from '../../core/dates';
import { UiIcon } from '../components/UiIcon';
import { cx } from '../cx';
import type { MedicalActions } from '../medical/types';
import { PassportBook } from '../passport/PassportBook';
import { useRemeasure } from '../useRemeasure';
import { layoutFridge } from './fridgeLayout';
import { LineIcon, PawPrint } from './LineIcon';
import { MedicalCard } from './MedicalCard';
import { CatPhoto, HeroCat } from './parts';
import { ThemeMenu } from './ThemeMenu';
import type { FridgeView, HomeView, ProfileActions } from './types';
import { WeightCard } from './WeightCard';

function Age({ age }: { age: FridgeView['age'] }) {
  if (!age) return <span className="profile-sticky-empty">未填写</span>;
  if (!age.years && !age.months) return <span className="profile-sticky-age-under-month">未满1个月</span>;
  return (
    <>
      {age.years > 0 && <span className="profile-sticky-age-group"><b>{age.years}</b><small>岁</small></span>}
      {age.months > 0 && <span className="profile-sticky-age-group"><b>{age.months}</b><small>个月</small></span>}
    </>
  );
}

function Polaroid({ view, actions }: { view: FridgeView; actions: ProfileActions }) {
  const breed = view.breed.trim();
  return (
    <article className="profile-fridge-polaroid">
      <span className="fh-tape fh-tape--yellow" aria-hidden="true" /><span className="fh-tape fh-tape--blue fh-tape--small" aria-hidden="true" />
      <div className="profile-fridge-photo"><CatPhoto url={view.photoUrl} /></div>
      {view.weight && (
        <span className="fh-magnet-anchor">
          <button type="button" className="cp-magnet" data-action="weight-add" aria-label={'记体重，当前 ' + view.weight + ' 千克'} onClick={actions.addWeight}><b>{view.weight}</b><small>kg</small></button>
        </span>
      )}
      <strong>
        <PawPrint color="#F2B58C" size={14} /><span className="profile-fridge-name">{view.name}</span>
        {view.sex && <span className="profile-fridge-gender" role="img" aria-label={view.sex === 'male' ? '公猫' : '母猫'}><LineIcon name={`gender-${view.sex}`} size={16} /></span>}
      </strong>
      {breed && <div className="fh-bunting" data-breed={breed} aria-label={'品种：' + breed}><svg aria-hidden="true" /></div>}
      {view.sterilized && (
        <span className="fh-heart">
          <svg viewBox="0 0 54 46" aria-hidden="true">
            <path d="M27 43 C 6 29, 2 17, 9 9 C 15 3, 24 5, 27 12 C 30 5, 39 3, 45 9 C 52 17, 48 29, 27 43 Z" /><path className="fh-heart-shine" d="M12 12 C14 9 18 9 20 11" />
          </svg>
          <b>已绝育</b>
        </span>
      )}
    </article>
  );
}

function Fridge({ view, actions }: { view: FridgeView; actions: ProfileActions }) {
  const board = useRef<HTMLElement>(null);
  const layout = () => layoutFridge(board.current!);
  // 每次内容更新后都重新摆放；下一帧再量一次，那时字体和图片的尺寸才确定
  useLayoutEffect(() => {
    layout();
    const frame = window.requestAnimationFrame?.(layout);
    return () => { if (frame) window.cancelAnimationFrame(frame); };
  }, [view]);
  useRemeasure(layout);
  const { birthday } = view;
  const filled = Math.round(view.birthdayProgress / 10);
  return (
    <section className="profile-fridge-board" ref={board}>
      <span className="fh-heartpin" aria-hidden="true" />
      <div className="profile-fridge-layout">
        <div className="fh-left"><Polaroid view={view} actions={actions} /></div>
        <div className="profile-sticky-stack">
          <div className="profile-sticky profile-sticky--age">
            <span className="profile-magnet profile-magnet--age" aria-hidden="true" />
            <small className="profile-sticky-label">{view.name + '已经陪我们'}</small>
            <strong className="profile-sticky-age-value"><Age age={view.age} /></strong>
            <span className="profile-sticky-meta">{'出生 ' + (displayDate(view.birthDate) || '未填写')}</span>
          </div>
          <div className="profile-sticky profile-sticky--birthday">
            <span className="profile-sticky-calendar-top"><small>{birthday ? '距离 ' + birthday.age + ' 岁生日' : '下一个生日'}</small></span>
            <span className="profile-sticky-birthday-main">
              <strong className="profile-sticky-birthday-count">{birthday ? <><span>{birthday.days}</span><small>天</small></> : '未填写'}</strong>
              {birthday && <span className="profile-sticky-birthday-age">{displayDate(birthday.date)}</span>}
            </span>
            <span className="profile-sticky-progress" aria-hidden="true" data-progress={view.birthdayProgress.toFixed(2)}>
              {Array.from({ length: 10 }, (_, index) => <PawPrint key={index} color={index < filled ? '#E59AB0' : '#F3D5DC'} size={12} className={index < filled ? 'is-on' : undefined} />)}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}

export function Home({ view, actions, medical, children }: { view: HomeView; actions: ProfileActions; medical: MedicalActions; children?: ReactNode }) {
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <div id="profileContent"
      onClickCapture={event => {
        // 菜单打开时，点别处只是关掉菜单
        if (!view.menuOpen || (event.target as Element).closest('[data-action]')) return;
        event.stopPropagation();
        actions.toggleMenu(false);
      }}
      onKeyDown={event => {
        if (event.key !== 'Escape' || !view.menuOpen) return;
        event.preventDefault();
        actions.toggleMenu(false);
        trigger.current!.focus();
      }}>
      <div className={cx('profile-home', 'profile-home--' + view.theme)}>
        <div className="profile-home-header-wrap">
          <header className="profile-home-heading page-hero-header hang-tag">
            <div className="profile-home-heading-title page-hero-copy"><h3 className="page-title">猫咪档案</h3><p className="daily-support">{view.subtitle}</p></div>
            <HeroCat />
            <div className="profile-home-actions">
              <button type="button" className="profile-menu-trigger" data-action="profile-menu" aria-label="更多选项" aria-expanded={view.menuOpen} ref={trigger} onClick={() => actions.toggleMenu(!view.menuOpen)}>
                <UiIcon name="more-vertical" size={20} />
              </button>
            </div>
          </header>
          {view.menuOpen && <ThemeMenu theme={view.theme} actions={actions} />}
        </div>
        {view.fridge && <Fridge view={view.fridge} actions={actions} />}
        {view.passport && <PassportBook view={view.passport.book} page={view.passport.page} onPageChange={actions.setPassportPage} />}
        <WeightCard view={view.weight} theme={view.theme} actions={actions} />
        <MedicalCard view={view.medical} theme={view.theme} actions={medical} />
      </div>
      {children}
    </div>
  );
}
