import { useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  Database,
  Download,
  ExternalLink,
  Loader2,
  Monitor,
  Moon,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AppSettings,
  CatalogStatus,
  FavoriteGroup,
  ThemeMode,
} from '../types/transit';
import type { ReleaseUpdateInfo } from '../services/updater';
import {
  APP_VERSION,
  GITHUB_REPO_URL,
  LATEST_APK_DIRECT_URL,
} from '../version';
import { exportUserBackup, importUserBackup } from '../services/storage';
import { cacheClearAll } from '../services/cache';

interface SettingsViewProps {
  settings: AppSettings;
  groups: FavoriteGroup[];
  catalogStatus: CatalogStatus;
  layoutInfo: { width: number; height: number; isExpanded: boolean };
  canInstallPwa: boolean;
  updateInfo: ReleaseUpdateInfo | null;
  checkingUpdate: boolean;
  pwaUpdateReady: boolean;
  onOpenGuide: () => void;
  onCheckUpdate: () => void;
  onApplyPwaUpdate: () => void;
  onInstallPwa: () => void;
  onUpdateSettings: (next: AppSettings) => void;
  onDeleteGroup: (groupId: string) => void;
  onForceRefreshCatalog: () => void;
  onRestoreBackup: (data: {
    groups: FavoriteGroup[];
    favorites: import('../types/transit').FavoriteItem[];
    settings: AppSettings;
  }) => void;
}

export function SettingsView({
  settings,
  groups,
  catalogStatus,
  layoutInfo,
  canInstallPwa,
  updateInfo,
  checkingUpdate,
  pwaUpdateReady,
  onOpenGuide,
  onCheckUpdate,
  onApplyPwaUpdate,
  onInstallPwa,
  onUpdateSettings,
  onDeleteGroup,
  onForceRefreshCatalog,
  onRestoreBackup,
}: SettingsViewProps) {
  const [copied, setCopied] = useState(false);
  const [importText, setImportText] = useState('');
  const [showImport, setShowImport] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const handleCopyBackup = async () => {
    const json = exportUserBackup();
    await navigator.clipboard.writeText(json);
    setCopied(true);
    setStatusMsg('已複製收藏及設定備份到剪貼簿，可貼到其他裝置或 PWA 匯入！');
    setTimeout(() => setCopied(false), 2000);
  };

  const handleImport = () => {
    try {
      const data = importUserBackup(importText);
      onRestoreBackup(data);
      setImportText('');
      setShowImport(false);
      setStatusMsg(`成功匯入 ${data.favorites.length} 個常用車站！`);
    } catch (err) {
      setStatusMsg(`匯入失敗：${(err as Error).message}`);
    }
  };

  const handleClearCache = async () => {
    await cacheClearAll();
    onForceRefreshCatalog();
    setStatusMsg('已清除本機快取並重新同步最新路線資料。');
  };

  return (
    <div className="h-full overflow-y-auto p-4 space-y-4 max-w-2xl mx-auto">
      {/* Zero-Ad Personal Banner */}
      <div className="rounded-2xl p-4 bg-gradient-to-br from-slate-900 to-slate-800 dark:from-slate-900 dark:to-slate-950 border border-slate-700/80 text-white">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5 text-emerald-400" />
          </div>
          <div>
            <div className="font-bold text-base">香港巴士小巴到站</div>
            <div className="text-xs text-slate-300 mt-0.5">
              直連香港政府開放數據（九巴／龍運／城巴／專線小巴）
            </div>
          </div>
        </div>
        <div className="mt-3 pt-2.5 border-t border-slate-700/60 flex items-center justify-between text-[11px] text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <Smartphone className="w-3.5 h-3.5 text-amber-400" />
            目前視窗：{layoutInfo.width} × {layoutInfo.height}px（
            {layoutInfo.isExpanded ? '摺疊屏展開／雙欄模式' : '封面屏／單欄模式'}）
          </span>
        </div>
      </div>

      {/* User Guide & Install Tutorial Button */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-amber-500" />
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                使用說明與安裝教學
              </h3>
              <div className="text-[11px] text-slate-400">
                iPhone 加入主畫面步驟、Android 直接下載 APK 及功能教學
              </div>
            </div>
          </div>
          <button
            onClick={onOpenGuide}
            className="text-xs font-bold px-3 py-1.5 rounded-xl bg-amber-500 text-slate-950 hover:bg-amber-400 transition shrink-0"
          >
            查看教學
          </button>
        </div>
        <a
          href={updateInfo?.apkDownloadUrl || LATEST_APK_DIRECT_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="w-full py-2 px-3 rounded-xl bg-emerald-600/15 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-emerald-600/25 transition"
        >
          <Download className="w-3.5 h-3.5" />
          直接下載最新 Android APK 安裝檔
        </a>
      </section>

      {/* App Version & Auto-Update Section */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-500" />
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                App 版本與自動更新
              </h3>
              <div className="text-[11px] text-slate-400">
                目前版本：v{APP_VERSION} · 支援 GitHub Releases 自動檢查最新 APK
              </div>
            </div>
          </div>
          <button
            onClick={onCheckUpdate}
            disabled={checkingUpdate}
            className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:text-amber-500 transition disabled:opacity-60"
          >
            {checkingUpdate ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            檢查更新
          </button>
        </div>

        {pwaUpdateReady && (
          <button
            onClick={onApplyPwaUpdate}
            className="w-full py-2.5 px-3 rounded-xl bg-emerald-600 text-white text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-emerald-500 transition"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            網頁版已有新版本，點擊立即重新載入更新
          </button>
        )}

        {updateInfo && (
          <div
            className={`p-3 rounded-xl border text-xs space-y-2 ${
              updateInfo.hasUpdate
                ? 'bg-amber-500/10 border-amber-500/40 text-amber-800 dark:text-amber-200'
                : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200/60 dark:border-slate-700/60 text-slate-600 dark:text-slate-300'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold">
                {updateInfo.hasUpdate
                  ? `發現新版本 v${updateInfo.latestVersion}！`
                  : `已是最新版本（v${updateInfo.currentVersion}）`}
              </span>
              <a
                href={updateInfo.releaseUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] underline opacity-80"
              >
                GitHub
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
            {updateInfo.releaseNotes && (
              <p className="text-[11px] opacity-85 whitespace-pre-line">
                {updateInfo.releaseNotes}
              </p>
            )}
            {updateInfo.hasUpdate && (
              <a
                href={updateInfo.apkDownloadUrl || updateInfo.releaseUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full py-2 px-3 rounded-xl bg-amber-500 text-slate-950 font-bold flex items-center justify-center gap-1.5 hover:bg-amber-400 transition"
              >
                <Download className="w-3.5 h-3.5" />
                一鍵下載最新 v{updateInfo.latestVersion} APK 安裝更新
              </a>
            )}
          </div>
        )}

        <a
          href={`${GITHUB_REPO_URL}/releases`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-amber-500 transition"
        >
          查看所有 GitHub 自動建置 APK 版本
          <ExternalLink className="w-3 h-3" />
        </a>
      </section>

      {/* PWA Install Card */}
      {canInstallPwa && (
        <button
          onClick={onInstallPwa}
          className="w-full rounded-2xl p-3.5 bg-amber-500 text-slate-950 font-bold text-sm flex items-center justify-center gap-2 hover:bg-amber-400 active:scale-[0.99] transition shadow-lg shadow-amber-500/20"
        >
          <Download className="w-4 h-4" />
          安裝到主畫面（PWA 獨立 App 模式）
        </button>
      )}

      {statusMsg && (
        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs">
          {statusMsg}
        </div>
      )}

      {/* Theme Mode */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white">外觀主題</h3>
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              { id: 'dark', label: '深色 OLED', icon: Moon },
              { id: 'light', label: '淺色日間', icon: Sun },
              { id: 'system', label: '跟隨系統', icon: Monitor },
            ] as { id: ThemeMode; label: string; icon: typeof Moon }[]
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => onUpdateSettings({ ...settings, theme: id })}
              className={`flex flex-col items-center gap-1.5 py-2.5 px-2 rounded-xl border text-xs font-semibold transition ${
                settings.theme === id
                  ? 'bg-amber-500/15 border-amber-500 text-amber-600 dark:text-amber-400'
                  : 'bg-slate-50 dark:bg-slate-800/60 border-transparent text-slate-600 dark:text-slate-300'
              }`}
            >
              <Icon className="w-4 h-4" />
              {label}
            </button>
          ))}
        </div>
      </section>

      {/* Auto Refresh & Display Options */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-2">
            自動刷新間隔
          </h3>
          <div className="grid grid-cols-4 gap-2">
            {[
              { sec: 15, label: '15秒' },
              { sec: 30, label: '30秒' },
              { sec: 60, label: '60秒' },
              { sec: 0, label: '手動' },
            ].map((opt) => (
              <button
                key={opt.sec}
                onClick={() =>
                  onUpdateSettings({ ...settings, refreshIntervalSec: opt.sec })
                }
                className={`py-2 rounded-xl text-xs font-bold border transition ${
                  settings.refreshIntervalSec === opt.sec
                    ? 'bg-amber-500 text-slate-950 border-amber-500'
                    : 'bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 border-transparent'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-white">
              顯示英文站名
            </div>
            <div className="text-xs text-slate-400">
              在車站列表顯示英文名稱作對照
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.showEnglishName}
            onChange={(e) =>
              onUpdateSettings({ ...settings, showEnglishName: e.target.checked })
            }
            className="w-5 h-5 accent-amber-500 rounded"
          />
        </label>

        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-white">
              顯示班次備註
            </div>
            <div className="text-xs text-slate-400">
              例如「原定班次」、「未開出」、「尾班車」
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.showRemarks}
            onChange={(e) =>
              onUpdateSettings({ ...settings, showRemarks: e.target.checked })
            }
            className="w-5 h-5 accent-amber-500 rounded"
          />
        </label>
      </section>

      {/* Group Management */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white">
          收藏分組管理
        </h3>
        <div className="space-y-1.5">
          {groups.map((g) => (
            <div
              key={g.id}
              className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/60"
            >
              <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
                {g.name}
              </span>
              {groups.length > 1 && (
                <button
                  onClick={() => onDeleteGroup(g.id)}
                  className="p-1.5 text-slate-400 hover:text-red-500 transition"
                  title="刪除此分組"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Backup & Sync between Z Fold 6 APK & PWA */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            收藏備份與跨裝置同步
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            方便將 Z Fold 6 APK 嘅常用清單同步到網頁 PWA 或分享給朋友
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={handleCopyBackup}
            className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition"
          >
            {copied ? <Check className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
            {copied ? '已複製備份' : '複製備份 JSON'}
          </button>
          <button
            onClick={() => setShowImport((v) => !v)}
            className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition"
          >
            <Upload className="w-4 h-4" />
            匯入備份
          </button>
        </div>
        {showImport && (
          <div className="space-y-2">
            <textarea
              rows={4}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder="在此貼上備份 JSON 內容..."
              className="w-full p-2.5 rounded-xl text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:border-amber-500"
            />
            <button
              onClick={handleImport}
              className="w-full py-2 rounded-xl bg-amber-500 text-slate-950 font-bold text-xs"
            >
              確認匯入
            </button>
          </div>
        )}
      </section>

      {/* Route Data Cache Status */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-amber-500" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              官方路線資料快取
            </h3>
          </div>
          <button
            onClick={handleClearCache}
            className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-amber-500 transition"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            重新同步
          </button>
        </div>
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="p-2.5 rounded-xl bg-red-500/10 border border-red-500/20">
            <div className="text-[11px] text-red-600 dark:text-red-400 font-semibold">
              九巴／龍運
            </div>
            <div className="text-base font-black tabular-nums text-slate-900 dark:text-white mt-0.5">
              {catalogStatus.kmbCount}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20">
            <div className="text-[11px] text-amber-700 dark:text-amber-400 font-semibold">
              城巴
            </div>
            <div className="text-base font-black tabular-nums text-slate-900 dark:text-white mt-0.5">
              {catalogStatus.ctbCount}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20">
            <div className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold">
              專線小巴
            </div>
            <div className="text-base font-black tabular-nums text-slate-900 dark:text-white mt-0.5">
              {catalogStatus.gmbCount}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
