import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Loader2,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { App as CapApp } from '@capacitor/app';
import {
  checkInstallPermissionGranted,
  downloadAndInstallApkInApp,
  installPendingApkInApp,
  isNativeAndroidUpdaterAvailable,
  type ApkDownloadProgress,
  type ReleaseUpdateInfo,
} from '../services/updater';
import { LATEST_APK_DIRECT_URL } from '../version';

interface UpdateModalProps {
  open: boolean;
  updateInfo: ReleaseUpdateInfo | null;
  onClose: () => void;
}

type InstallPhase =
  | 'idle'
  | 'downloading'
  | 'permission_required'
  | 'installing'
  | 'error';

function formatMb(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}

export function UpdateModal({ open, updateInfo, onClose }: UpdateModalProps) {
  const [phase, setPhase] = useState<InstallPhase>('idle');
  const [progress, setProgress] = useState<ApkDownloadProgress>({
    percent: 0,
    downloadedBytes: 0,
    totalBytes: 0,
  });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isNativeAndroid = isNativeAndroidUpdaterAvailable();

  // Reset state whenever modal opens fresh
  useEffect(() => {
    if (open) {
      setPhase('idle');
      setErrorMsg(null);
      setProgress({ percent: 0, downloadedBytes: 0, totalBytes: 0 });
    }
  }, [open, updateInfo?.latestVersion]);

  const handleResumeInstall = useCallback(async () => {
    setErrorMsg(null);
    try {
      const status = await installPendingApkInApp();
      setPhase(status);
    } catch (err) {
      setPhase('error');
      setErrorMsg((err as Error).message || '無法啟動安裝程式');
    }
  }, []);

  // Auto-resume installation the moment user enables "Install unknown apps" and returns to our App!
  useEffect(() => {
    if (!open || phase !== 'permission_required' || !isNativeAndroid) return;
    let remove: (() => Promise<void>) | null = null;

    CapApp.addListener('appStateChange', async ({ isActive }) => {
      if (!isActive) return;
      const granted = await checkInstallPermissionGranted().catch(() => false);
      if (granted) {
        handleResumeInstall();
      }
    }).then((h) => {
      remove = () => h.remove();
    });

    return () => {
      remove?.();
    };
  }, [open, phase, isNativeAndroid, handleResumeInstall]);

  if (!open || !updateInfo) return null;

  const downloadUrl = updateInfo.apkDownloadUrl || LATEST_APK_DIRECT_URL;

  const handleStartInAppUpdate = async () => {
    setPhase('downloading');
    setErrorMsg(null);
    setProgress({ percent: 0, downloadedBytes: 0, totalBytes: 0 });
    try {
      const status = await downloadAndInstallApkInApp(downloadUrl, (p) => {
        setProgress(p);
      });
      setPhase(status);
    } catch (err) {
      setPhase('error');
      setErrorMsg((err as Error).message || '下載更新失敗，請檢查網絡連線');
    }
  };

  const canDismiss = phase !== 'downloading';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      onClick={() => canDismiss && onClose()}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 pt-5 pb-3.5 flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center text-amber-500 shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-extrabold text-base text-slate-900 dark:text-white">
                發現新版本 v{updateInfo.latestVersion}
              </h2>
              <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                目前版本 v{updateInfo.currentVersion} → 最新版本 v{updateInfo.latestVersion}
              </p>
            </div>
          </div>

          {canDismiss && (
            <button
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              aria-label="關閉"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="px-5 pb-5 space-y-4">
          {updateInfo.releaseNotes && (
            <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/70 text-xs text-slate-600 dark:text-slate-300 leading-relaxed max-h-36 overflow-y-auto whitespace-pre-line">
              {updateInfo.releaseNotes}
            </div>
          )}

          {/* Downloading Progress */}
          {phase === 'downloading' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  正在 App 內下載更新套件...
                </span>
                <span className="tabular-nums text-slate-600 dark:text-slate-300">
                  {progress.percent >= 0 ? `${progress.percent}%` : '...'}
                </span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-amber-500 to-emerald-500 transition-all duration-150"
                  style={{
                    width: `${Math.max(4, progress.percent >= 0 ? progress.percent : 30)}%`,
                  }}
                />
              </div>
              {progress.totalBytes > 0 && (
                <div className="text-[11px] text-right text-slate-400 tabular-nums">
                  {formatMb(progress.downloadedBytes)} / {formatMb(progress.totalBytes)} MB
                </div>
              )}
            </div>
          )}

          {/* Permission Required (One-Time Android Security Switch) */}
          {phase === 'permission_required' && (
            <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/35 text-xs text-amber-800 dark:text-amber-200 space-y-2">
              <div className="font-bold flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0" />
                首次 App 內安裝需要開啟系統授權
              </div>
              <p className="leading-relaxed">
                更新檔已經下載完成！請在剛開啟的系統頁面中打開 <strong>「允許來自此來源的應用程式」</strong>，返回本 App 後會自動彈出安裝畫面（或點按下方按鈕立即安裝）。
              </p>
            </div>
          )}

          {/* Installing */}
          {phase === 'installing' && (
            <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/35 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2 font-semibold">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-500" />
              <span>已下載完成並啟動 Android 安裝視窗，請點選「更新」完成升級！</span>
            </div>
          )}

          {/* Error */}
          {phase === 'error' && errorMsg && (
            <div className="p-3.5 rounded-2xl bg-red-500/10 border border-red-500/35 text-xs text-red-600 dark:text-red-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-500" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex flex-col gap-2 pt-1">
            {phase === 'permission_required' ? (
              <button
                onClick={handleResumeInstall}
                className="w-full py-3 rounded-2xl bg-emerald-600 text-white font-extrabold text-sm flex items-center justify-center gap-2 hover:bg-emerald-500 active:scale-[0.99] transition"
              >
                <Download className="w-4 h-4" />
                已開啟權限，立即安裝 v{updateInfo.latestVersion}
              </button>
            ) : phase === 'downloading' ? (
              <button
                disabled
                className="w-full py-3 rounded-2xl bg-slate-200 dark:bg-slate-800 text-slate-500 font-bold text-sm flex items-center justify-center gap-2 cursor-not-allowed"
              >
                <Loader2 className="w-4 h-4 animate-spin" />
                下載完成後會自動啟動安裝...
              </button>
            ) : (
              <button
                onClick={handleStartInAppUpdate}
                className="w-full py-3 rounded-2xl bg-amber-500 text-slate-950 font-extrabold text-sm flex items-center justify-center gap-2 hover:bg-amber-400 active:scale-[0.99] transition shadow-lg shadow-amber-500/20"
              >
                <Download className="w-4 h-4" />
                {isNativeAndroid
                  ? `立即在 App 內更新並安裝 v${updateInfo.latestVersion}`
                  : `下載最新 v${updateInfo.latestVersion} APK`}
              </button>
            )}

            {canDismiss && (
              <button
                onClick={onClose}
                className="w-full py-2.5 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-semibold text-xs hover:bg-slate-200 dark:hover:bg-slate-700 transition"
              >
                稍後再提醒
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
