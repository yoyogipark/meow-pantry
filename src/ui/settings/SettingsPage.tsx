// 设置页。只按传进来的数据显示，点击后调用 actions；数据和操作由 src/legacy/settings.ts 提供。
// 样式沿用 css/ 里的现有类名和 ID（docs/design/settings.md）。

import type { ReactNode } from 'react';
import type { BackupStatus } from '../../core/backup-status';
import type { FoodCategory } from '../../core/forecast';
import type { Currency } from '../../legacy/globals';
import { Icon, type IconName } from '../components/Icon';
import { PageHeader } from '../components/PageHeader';
import { SegmentedControl } from '../components/SegmentedControl';
import { cx } from '../cx';
import { CommitInput } from './CommitInput';

export interface SettingsView {
  backup: BackupStatus;
  /** 例如「备份文件约 2 KB」；没算好时是空字符串。 */
  backupSize: string;
  /** 主数据存好了，但 localStorage 里的备用副本放不下。 */
  mirrorFull: boolean;
  /** 导出后还没确认保存的备份；没有时是空字符串。 */
  pendingExport: string;
  restoreJobs: string;
  /** 可撤销的快照时间；没有快照时是 null。 */
  undoTime: string | null;
  /** 设置数据无法核对：不显示任何选中项。 */
  settingsUnknown: boolean;
  dailyFeed: Record<FoodCategory, number>;
  /** 用餐单时代替每日喂食量，例如「每天 猫粮 50克 · 湿粮 1罐」；没有餐单是 null。 */
  mealPlan: string | null;
  missingWeight: { text: string; firstId: string } | null;
  warnDays: number;
  /** 当前临期批数，已格式化；没有临期时是空字符串。 */
  expiringCount: string;
  currency: Currency;
  clearing: boolean;
}

export interface SettingsActions {
  openMealPlan(): void;
  backUp(): void;
  importFile(input: HTMLInputElement): void;
  confirmPendingExport(): void;
  discardRestoreJobs(): void;
  undoOverwrite(): void;
  exportItems(): void;
  exportLogs(): void;
  copySummary(): void;
  openHistory(): void;
  /** 返回输入框里要显示的值。 */
  commitDailyFeed(category: FoodCategory, text: string): string;
  selectWarnDays(days: number): void;
  showExpiring(): void;
  selectCurrency(currency: Currency): void;
  clearAll(): void;
}

const warnDayOptions = [30, 60, 90, 120].map(days => ({ value: days, label: days + '天' }));
const currencyOptions = [
  { value: 'CNY', label: '人民币（元）' },
  { value: 'JPY', label: '日元（円）' }
] as const;
const feedFields: { category: FoodCategory; name: string; label: string }[] = [
  { category: 'dry', name: 'Dry', label: '猫粮' },
  { category: 'can', name: 'Can', label: '湿粮' },
  { category: 'freeze', name: 'Freeze', label: '冻干' }
];

export function SettingsPage({ view, actions }: { view: SettingsView; actions: SettingsActions }) {
  return (
    <>
      <PageHeader title="设置" subtitle="数据备份与本地存储">
        <path d="M51 53L63 57V62Q63 68 51 69Q39 68 39 62V57Z" fill="#F9E5CA" stroke="#C99569" strokeWidth="1.3" strokeLinejoin="round" />
        <path d="M46 61L50 65L57 58" fill="none" stroke="#B78053" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </PageHeader>
      <div className="settings-panel">
        <BackupCard view={view} actions={actions} />
        <ExportCard actions={actions} />
        <PreferencesCard view={view} actions={actions} />
        <ClearAllButton busy={view.clearing} onClick={actions.clearAll} />
      </div>
    </>
  );
}

function CardHead({ id, icon, iconStroke = 1.9, title, subtitle }:
  { id: string; icon: IconName; iconStroke?: number; title: string; subtitle: string }) {
  return (
    <div className="settings-card-head">
      <h2 id={id} className="settings-card-title">
        <Icon name={icon} className="settings-icon" strokeWidth={iconStroke} /><span>{title}</span>
      </h2>
      <p className="settings-card-sub">{subtitle}</p>
    </div>
  );
}

function BackupCard({ view, actions }: { view: SettingsView; actions: SettingsActions }) {
  const { backup } = view;
  return (
    <section className="ios-card settings-section settings-backup-card" aria-labelledby="settingsBackupTitle">
      <div className="settings-heading settings-backup-heading">
        <CardHead id="settingsBackupTitle" icon="shield-check" title="备份与恢复" subtitle="备份到文件，或从备份文件恢复" />
      </div>
      <section id="backupStatusCard" aria-label="备份状态" className={cx('backup-status-card', backup.needsBackup && 'needs-backup',
        !backup.isCurrent && 'is-warning', backup.isStale && 'is-stale', backup.isCurrent && 'hidden-view')}>
        <div className="backup-status-copy" role="status">
          <Icon name="circle-alert" className="settings-icon settings-backup-warning" />
          <Icon name="bell" className="settings-icon settings-backup-bell" />
          <Icon name="check" className="settings-icon settings-backup-ready" />
          <p id="backupStatusTitle">{backup.title}</p>
          <p id="backupStatusTime" title={backup.timeTitle}>{backup.time}</p>
        </div>
      </section>
      <div id="backupLatestStatus" className={cx('backup-latest-status', !backup.isCurrent && 'hidden-view')} role="status">
        <Icon name="circle-check" className="settings-icon" strokeWidth={2} />
        <span id="backupLatestStatusText">{backup.isCurrent ? '已备份' : ''}</span>
        <span id="backupLatestStatusTime">{backup.isCurrent ? backup.latestLabel : ''}</span>
      </div>
      <p id="backupStatusIssue" className={cx('backup-status-issue', !backup.issue && 'hidden-view')} role="status">{backup.issue}</p>
      <div className="settings-backup-actions">
        <button id="settingsZipBackupBtn" type="button" onClick={actions.backUp}
          className={cx('ios-btn ios-btn-primary settings-backup-primary', backup.isCurrent && 'is-quiet')}>
          <Icon name="download" className="settings-icon settings-backup-action-icon" /><span>立即备份</span>
        </button>
        <button id="openBackupRestoreBtn" type="button" className="ios-btn ios-btn-secondary"
          onClick={() => document.getElementById('importJsonInput')!.click()}>
          <Icon name="upload" className="settings-icon settings-backup-action-icon" /><span>导入与恢复</span>
        </button>
        <input id="importJsonInput" type="file" accept=".json,application/json,.zip,application/zip" className="hidden-view"
          onChange={event => actions.importFile(event.currentTarget)} />
      </div>
      <p id="backupFileEstimate" className={cx('settings-backup-estimate', !view.backupSize && 'hidden-view')}>{view.backupSize}</p>
      <p className="daily-support settings-backup-help">{view.mirrorFull ? '备用副本放不下了' : '数据仅保存在本机'}，请定期备份到电脑或云盘。</p>
      <Notice id="pendingBackupNotice" textId="pendingBackupText" title="刚才的备份待确认" text={view.pendingExport}>
        <button id="confirmPendingBackupBtn" type="button" className="ios-btn-text" onClick={actions.confirmPendingExport}>确认已保存</button>
      </Notice>
      <Notice id="restoreJobsNotice" textId="restoreJobsText" title="未完成的恢复暂存" text={view.restoreJobs}>
        <button id="discardRestoreJobsBtn" type="button" className="ios-btn-text" onClick={actions.discardRestoreJobs}>清除暂存</button>
      </Notice>
      <div id="undoOverwriteWrap" className={cx('settings-snapshot', view.undoTime === null && 'hidden-view')}>
        <div className="settings-snapshot-info">
          <span className="settings-snapshot-badge"><Icon name="history" className="settings-icon settings-snapshot-icon" /></span>
          <strong>上次操作前快照</strong>
          <span id="undoSnapshotTimeText" className="settings-card-description">{view.undoTime}</span>
        </div>
        <button id="undoOverwriteBtn" type="button" className="ios-btn ios-btn-tint ios-btn-s" onClick={actions.undoOverwrite}>撤销上次操作</button>
      </div>
    </section>
  );
}

function Notice({ id, textId, title, text, children }: { id: string; textId: string; title: string; text: string; children: ReactNode }) {
  return (
    <div id={id} className={cx('settings-snapshot', !text && 'hidden-view')}>
      <div><strong>{title}</strong><p id={textId} className="settings-card-description">{text}</p></div>
      {children}
    </div>
  );
}

function ExportCard({ actions }: { actions: SettingsActions }) {
  return (
    <section className="ios-card settings-section" aria-labelledby="settingsExportTitle">
      <CardHead id="settingsExportTitle" icon="file-text" title="导出与记录" subtitle="导出为文件，或复制到剪贴板" />
      <div className="settings-action-list settings-export-grid">
        <ExportButton id="exportCsvBtn" icon="file-spreadsheet" onClick={actions.exportItems}>库存盘点 <small className="settings-ext">.csv</small></ExportButton>
        <ExportButton id="exportLogsCsvBtn" icon="file-utensils" onClick={actions.exportLogs}>每日记录 <small className="settings-ext">.csv</small></ExportButton>
        <ExportButton id="copySummaryBtn" icon="clipboard-copy" onClick={actions.copySummary}>复制在库清单</ExportButton>
        <ExportButton id="settingsOpenHistoryBtn" icon="history" onClick={actions.openHistory}>库存操作历史</ExportButton>
      </div>
    </section>
  );
}

function ExportButton({ id, icon, onClick, children }: { id: string; icon: IconName; onClick(): void; children: ReactNode }) {
  return (
    <button id={id} type="button" className="ios-btn ios-btn-secondary" onClick={onClick}>
      <Icon name={icon} className="settings-icon" /><span>{children}</span>
    </button>
  );
}

function PreferencesCard({ view, actions }: { view: SettingsView; actions: SettingsActions }) {
  return (
    <section className="ios-card settings-section" aria-labelledby="settingsPreferencesTitle">
      <CardHead id="settingsPreferencesTitle" icon="sliders-horizontal" iconStroke={1.75} title="偏好设置" subtitle="影响库存天数与到期提醒" />
      <div className="settings-preferences-card">
        <section id="dailyFeedSettings" className="settings-preference daily-feed-settings">
          {view.mealPlan !== null ? (
            <div className="meal-settings">
              <div><h3 className="settings-card-title">喂食餐单</h3><p className="settings-pref-sub">{view.mealPlan}</p></div>
              <button id="settingsMealPlanBtn" type="button" className="ios-btn-text" onClick={actions.openMealPlan}>修改 ›</button>
            </div>
          ) : <>
          <div className="daily-feed-heading">
            <h3 className="settings-card-title">每日喂食量</h3><p className="settings-pref-sub">用来计算可用天数</p>
          </div>
          <div className="daily-feed-grid">
            {feedFields.map(({ category, name, label }) => (
              <div key={category} className="daily-feed-field">
                <label htmlFor={'dailyFeed' + name}>{label}</label>
                <div className="daily-feed-input" onClick={event => event.currentTarget.querySelector('input')!.focus()}>
                  <div className="daily-feed-value">
                    <CommitInput id={'dailyFeed' + name} data-daily-feed={category} aria-describedby={'dailyFeedUnit' + name}
                      saved={view.dailyFeed[category]} onCommit={text => actions.commitDailyFeed(category, text)} />
                    <span className="daily-feed-display" aria-hidden="true">{view.settingsUnknown ? '无法核对' : view.dailyFeed[category]}</span>
                  </div>
                  <span id={'dailyFeedUnit' + name} aria-label="克/天">g</span>
                </div>
              </div>
            ))}
          </div>
          <div className="meal-settings meal-settings--link">
            <span className="settings-pref-sub">想按每顿来记？</span>
            <button id="settingsMealPlanBtn" type="button" className="ios-btn-text" onClick={actions.openMealPlan}>设置喂食餐单 ›</button>
          </div>
          </>}
          <div id="settingsWeightAlert" className={cx('forecast-alert', !view.missingWeight && 'hidden-view')} role="status">
            {/* 「去补填」由 src/legacy/navigation.ts 统一处理 data-forecast-action */}
            {view.missingWeight && <>
              <span>{view.missingWeight.text}</span>
              <button type="button" data-forecast-action="weight" data-batch-id={view.missingWeight.firstId}>去补填</button>
            </>}
          </div>
        </section>
        <div className="settings-preference settings-preference-row">
          <h3 className="settings-card-title"><Icon name="clock" className="settings-icon" /><span>临期预警</span></h3>
          <p className="settings-pref-sub">未开封提前提醒 · 开封后剩 10 天内提醒</p>
          <SegmentedControl id="warnDaysGroup" label="临期预警" dataName="warn-days" options={warnDayOptions}
            value={view.settingsUnknown ? null : view.warnDays} onSelect={actions.selectWarnDays} />
          <button id="warnImpactLine" type="button" disabled={!view.expiringCount} onClick={actions.showExpiring}
            className={cx('settings-warn-impact', !view.expiringCount && 'is-empty')}>
            <span id="warnImpactText">
              {view.expiringCount ? <>按这个设置，现在有 <b id="warnImpactCount">{view.expiringCount}</b> 批临期</> : '按这个设置，现在没有临期批次'}
            </span>
            <span className="settings-warn-impact-link">查看 ›</span>
          </button>
        </div>
        <div className="settings-preference settings-preference-row">
          <h3 className="settings-card-title"><Icon name="coins" className="settings-icon" /><span>默认币种</span></h3>
          <p className="settings-pref-sub">新增商品时的价格单位</p>
          <SegmentedControl id="defaultCurrencyGroup" label="默认币种" dataName="def-currency" options={currencyOptions}
            value={view.settingsUnknown ? null : view.currency} onSelect={actions.selectCurrency} />
        </div>
      </div>
    </section>
  );
}

// 清空时显示转圈和「清空中…」，不能再点（DESIGN-SYSTEM.md §3.3）。
function ClearAllButton({ busy, onClick }: { busy: boolean; onClick(): void }) {
  return (
    <button id="clearAllDataBtn" type="button" className="settings-danger-action" disabled={busy} aria-busy={busy || undefined} onClick={onClick}>
      <span className="settings-danger-icon" aria-hidden="true"><Icon name="trash" size={20} /></span>
      <span className="settings-danger-copy">
        <strong>{busy ? '清空中…' : '清空全部数据'}</strong>
        <small>{busy ? '正在保存恢复快照并清空，请勿关闭页面' : '会删除本机所有记录，操作前请先备份'}</small>
      </span>
      <Icon name="chevron-right" size={18} strokeWidth={2} className={cx('settings-danger-chevron', busy && 'hidden-view')} />
      {busy && <span className="ios-btn-spinner" aria-hidden="true" />}
    </button>
  );
}
