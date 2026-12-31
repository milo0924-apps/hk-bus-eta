import {
  BookOpen,
  CheckCircle2,
  Download,
  ExternalLink,
  Navigation,
  Share,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';
import {
  APP_VERSION,
  GITHUB_REPO_URL,
  LATEST_APK_DIRECT_URL,
} from '../version';

interface GuideModalProps {
  open: boolean;
  isFirstVisit: boolean;
  latestApkUrl?: string | null;
  canInstallPwa: boolean;
  onInstallPwa: () => void;
  onClose: () => void;
}

export function GuideModal({
  open,
  isFirstVisit,
  latestApkUrl,
  canInstallPwa,
  onInstallPwa,
  onClose,
}: GuideModalProps) {
  if (!open) return null;

  const apkUrl = latestApkUrl || LATEST_APK_DIRECT_URL;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[88vh] flex flex-col rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
      >
        {/* Modal Header */}
        <div className="shrink-0 px-5 pt-4 pb-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-500">
              <BookOpen className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-extrabold text-base text-slate-900 dark:text-white">
                {isFirstVisit ? '歡迎使用香港巴士小巴到站' : '使用說明與安裝教學'}
              </h2>
              <p className="text-[11px] text-slate-400">
                支援九巴、龍運、城巴、聯營合併及專線小巴 · v{APP_VERSION}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
            aria-label="關閉教學"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Guide Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-sm">
          {/* 1. Android APK Direct Download */}
          <div className="rounded-2xl p-4 bg-emerald-500/10 border border-emerald-500/30 space-y-3">
            <div className="flex items-center gap-2 font-bold text-emerald-700 dark:text-emerald-300">
              <Smartphone className="w-4 h-4 shrink-0" />
              <span>Android / Galaxy Z Fold 6 專用 APK</span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              支援摺疊屏展開雙欄介面、返回鍵正常回上一頁、Google Maps 分享直查到站，以及 App 內自動檢查更新。
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              <a
                href={apkUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 text-white font-bold text-xs hover:bg-emerald-500 active:scale-[0.99] transition shadow-md shadow-emerald-600/20"
              >
                <Download className="w-4 h-4" />
                直接下載最新 Android APK
              </a>
              <a
                href={`${GITHUB_REPO_URL}/releases`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1 px-3 py-2.5 rounded-xl bg-white/80 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold text-xs border border-slate-200 dark:border-slate-700"
              >
                所有版本
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              安裝貼士：下載後點擊 APK，如系統提示安全權限，按「設定」允許安裝未知來源即可。
            </div>
          </div>

          {/* 2. iOS Safari Add to Home Screen */}
          <div className="rounded-2xl p-4 bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70 space-y-2.5">
            <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
              <Share className="w-4 h-4 text-blue-500 shrink-0" />
              <span>iPhone / iPad (iOS) 點樣變成獨立 App？</span>
            </div>
            <ol className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 list-decimal list-inside leading-relaxed">
              <li>
                用 iPhone 內置 <strong>Safari 瀏覽器</strong>打開本網站。
              </li>
              <li>
                點擊畫面最下方中間嘅 <strong>「分享」掣（方格向上箭嘴）</strong>。
              </li>
              <li>
                向下掃，點選 <strong>「加入主畫面 (Add to Home Screen)」</strong>。
              </li>
              <li>
                按右上角 <strong>「加入」</strong>，桌面即出現專屬圖示，打開時全螢幕運行似足原生 App！
              </li>
            </ol>
            {canInstallPwa && (
              <button
                onClick={onInstallPwa}
                className="w-full mt-1 py-2 px-3 rounded-xl bg-amber-500 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 hover:bg-amber-400 transition"
              >
                <Download className="w-3.5 h-3.5" />
                一鍵安裝網頁版 App 到主畫面
              </button>
            )}
          </div>

          {/* 3. Quick Feature Tips */}
          <div className="rounded-2xl p-4 bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70 space-y-2">
            <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
              <Sparkles className="w-4 h-4 text-amber-500 shrink-0" />
              <span>實用功能簡介</span>
            </div>
            <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-amber-500 mt-0.5 shrink-0" />
                <span>
                  <strong>聯營合併＋分段收費＋更表</strong>：進入路線自動展開離你最近嘅車站，顯示各站分段收費、首尾班車及已過尾班車提示。
                </span>
              </li>
              <li className="flex items-start gap-2">
                <Navigation className="w-3.5 h-3.5 text-blue-500 mt-0.5 shrink-0" />
                <span>
                  <strong>點到點規劃 ＋ Google Maps 連動</strong>：在「規劃」分頁輸入起終點，可直接睇推薦巴士及實時到站，亦可在 Google Maps 按「分享 → 巴士到站」一鍵查車。
                </span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 mt-0.5 shrink-0" />
                <span>
                  <strong>自動附近定位</strong>：打開「附近」分頁會自動定位並列出途經路線起終點及實時到站時間。
                </span>
              </li>
            </ul>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="shrink-0 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900">
          <button
            onClick={onClose}
            className="w-full py-2.5 rounded-2xl bg-amber-500 text-slate-950 font-extrabold text-sm hover:bg-amber-400 active:scale-[0.99] transition"
          >
            {isFirstVisit ? '明白了，立即開始使用' : '關閉說明'}
          </button>
        </div>
      </div>
    </div>
  );
}
