import { Capacitor } from '@capacitor/core';

export const CURRENT_APP_VERSION = '1.3.0';

export const ANDROID_APK_URL =
  'https://github.com/venkateswararaotadisetty17-hash/DayGrid/releases/latest/download/DayGrid.apk';

const LATEST_RELEASE_API_URL =
  'https://api.github.com/repos/venkateswararaotadisetty17-hash/DayGrid/releases/latest';
const LATEST_RELEASE_FALLBACK_URL =
  'https://github.com/venkateswararaotadisetty17-hash/DayGrid/releases/latest';

export interface AppUpdateInfo {
  latestVersion: string;
  downloadUrl: string;
}

interface GitHubReleaseAsset {
  name?: unknown;
  browser_download_url?: unknown;
}

interface GitHubLatestReleaseResponse {
  tag_name?: unknown;
  assets?: unknown;
}

function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^v/i, '').split('-')[0].split('+')[0];
}

function compareSemver(a: string, b: string): number {
  const partsA = normalizeVersion(a)
    .split('.')
    .map((part) => Number.parseInt(part, 10) || 0);
  const partsB = normalizeVersion(b)
    .split('.')
    .map((part) => Number.parseInt(part, 10) || 0);
  const len = Math.max(partsA.length, partsB.length);

  for (let i = 0; i < len; i += 1) {
    const numA = partsA[i] ?? 0;
    const numB = partsB[i] ?? 0;
    if (numA > numB) return 1;
    if (numA < numB) return -1;
  }
  return 0;
}

function isNativeCapacitor(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export async function checkForAppUpdate(): Promise<AppUpdateInfo | null> {
  if (!isNativeCapacitor()) {
    return null;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return null;
  }

  try {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? window.setTimeout(() => controller.abort(), 6000) : null;

    const response = await fetch(LATEST_RELEASE_API_URL, {
      headers: {
        Accept: 'application/vnd.github+json',
      },
      cache: 'no-store',
      signal: controller?.signal,
    }).finally(() => {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    });

    if (!response.ok) {
      return null;
    }

    const data = (await response.json()) as GitHubLatestReleaseResponse;
    if (typeof data.tag_name !== 'string' || !data.tag_name.trim()) {
      return null;
    }

    const latestVersion = normalizeVersion(data.tag_name);
    if (!latestVersion || compareSemver(latestVersion, CURRENT_APP_VERSION) <= 0) {
      return null;
    }

    let downloadUrl = LATEST_RELEASE_FALLBACK_URL;
    if (Array.isArray(data.assets)) {
      const apkAsset = data.assets.find((item): item is GitHubReleaseAsset => {
        if (!item || typeof item !== 'object') return false;
        const asset = item as GitHubReleaseAsset;
        return (
          typeof asset.name === 'string' &&
          asset.name.toLowerCase().endsWith('.apk') &&
          typeof asset.browser_download_url === 'string' &&
          asset.browser_download_url.startsWith('https://')
        );
      });

      if (apkAsset && typeof apkAsset.browser_download_url === 'string') {
        downloadUrl = apkAsset.browser_download_url;
      }
    }

    return {
      latestVersion,
      downloadUrl,
    };
  } catch {
    return null;
  }
}
