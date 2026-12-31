import {
  APP_VERSION,
  GITHUB_RELEASES_API,
  GITHUB_REPO_URL,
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
  const apkAsset = (data.assets || []).find((a) =>
    a.name.toLowerCase().endsWith('.apk')
  );

  return {
    currentVersion: APP_VERSION,
    latestVersion,
    hasUpdate: compareSemver(latestVersion, APP_VERSION) > 0,
    releaseUrl: data.html_url || `${GITHUB_REPO_URL}/releases`,
    apkDownloadUrl: apkAsset?.browser_download_url || null,
    releaseNotes: (data.body || '').trim(),
    publishedAt: data.published_at || null,
  };
}
