import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import {
  APP_VERSION,
  GITHUB_RELEASES_API,
  GITHUB_REPO_URL,
  LATEST_APK_DIRECT_URL,
} from '../version';

export interface ReleaseUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseUrl: string;
  apkDownloadUrl: string | null;
  releaseNotes: string;
  publishedAt: string | null;
}

export interface ApkDownloadProgress {
  percent: number; // 0..100, or -1 if unknown
  downloadedBytes: number;
  totalBytes: number;
}

interface ApkUpdaterPluginInterface {
  canInstallPackages(): Promise<{ granted: boolean }>;
  downloadAndInstall(options: {
    url: string;
  }): Promise<{ status: 'installing' | 'permission_required' }>;
  installPendingApk(): Promise<{ status: 'installing' | 'permission_required' }>;
  addListener(
    eventName: 'downloadProgress',
    listenerFunc: (progress: ApkDownloadProgress) => void
  ): Promise<PluginListenerHandle>;
}

const ApkUpdater = registerPlugin<ApkUpdaterPluginInterface>('ApkUpdater');

export function isNativeAndroidUpdaterAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da !== db) return da - db;
  }
  return 0;
}

export async function checkForAppUpdate(): Promise<ReleaseUpdateInfo> {
  const res = await fetch(GITHUB_RELEASES_API, {
    cache: 'no-store',
    headers: { Accept: 'application/vnd.github+json' },
  });

  if (res.status === 404) {
    return {
      currentVersion: APP_VERSION,
      latestVersion: APP_VERSION,
      hasUpdate: false,
      releaseUrl: `${GITHUB_REPO_URL}/releases`,
      apkDownloadUrl: null,
      releaseNotes: '',
      publishedAt: null,
    };
  }

  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }

  const data = (await res.json()) as {
    tag_name?: string;
    html_url?: string;
    body?: string;
    published_at?: string;
    assets?: { name: string; browser_download_url: string }[];
  };

  const latestVersion = (data.tag_name || APP_VERSION).replace(/^v/i, '');
  const assets = data.assets || [];
  const versionedApk = assets.find(
    (a) =>
      a.name.toLowerCase().endsWith('.apk') &&
      !a.name.toLowerCase().includes('latest')
  );
  const anyApk = assets.find((a) => a.name.toLowerCase().endsWith('.apk'));

  return {
    currentVersion: APP_VERSION,
    latestVersion,
    hasUpdate: compareSemver(latestVersion, APP_VERSION) > 0,
    releaseUrl: data.html_url || `${GITHUB_REPO_URL}/releases`,
    apkDownloadUrl:
      versionedApk?.browser_download_url ||
      anyApk?.browser_download_url ||
      LATEST_APK_DIRECT_URL,
    releaseNotes: (data.body || '').trim(),
    publishedAt: data.published_at || null,
  };
}

export async function downloadAndInstallApkInApp(
  url: string,
  onProgress?: (p: ApkDownloadProgress) => void
): Promise<'installing' | 'permission_required'> {
  if (!isNativeAndroidUpdaterAvailable()) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return 'installing';
  }

  let handle: PluginListenerHandle | null = null;
  if (onProgress) {
    handle = await ApkUpdater.addListener('downloadProgress', onProgress);
  }
  try {
    const res = await ApkUpdater.downloadAndInstall({ url });
    return res.status;
  } finally {
    await handle?.remove();
  }
}

export async function installPendingApkInApp(): Promise<
  'installing' | 'permission_required'
> {
  if (!isNativeAndroidUpdaterAvailable()) return 'installing';
  const res = await ApkUpdater.installPendingApk();
  return res.status;
}

export async function checkInstallPermissionGranted(): Promise<boolean> {
  if (!isNativeAndroidUpdaterAvailable()) return true;
  const res = await ApkUpdater.canInstallPackages();
  return res.granted;
}
