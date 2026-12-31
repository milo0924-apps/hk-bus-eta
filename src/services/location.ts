import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';

export interface UserCoords {
  lat: number;
  lng: number;
  timestamp: number;
}

let cachedCoords: UserCoords | null = null;
const CACHE_MAX_AGE_MS = 3 * 60 * 1000; // 3 minutes

export function getCachedUserCoords(): UserCoords | null {
  if (!cachedCoords) return null;
  if (Date.now() - cachedCoords.timestamp > CACHE_MAX_AGE_MS) return null;
  return cachedCoords;
}

export function setCachedUserCoords(lat: number, lng: number): UserCoords {
  cachedCoords = { lat, lng, timestamp: Date.now() };
  return cachedCoords;
}

/**
 * Get current GPS position using Capacitor Geolocation on native Android
 * or standard browser Geolocation on PWA/Web, with 3-minute memory cache.
 */
export async function getUserCoords(forceRefresh = false): Promise<UserCoords> {
  if (!forceRefresh) {
    const hit = getCachedUserCoords();
    if (hit) return hit;
  }

  if (Capacitor.isNativePlatform()) {
    const perm = await Geolocation.requestPermissions();
    if (perm.location !== 'granted' && perm.coarseLocation !== 'granted') {
      throw new Error('未授權 GPS 定位權限');
    }
    const pos = await Geolocation.getCurrentPosition({
      enableHighAccuracy: true,
      timeout: 12000,
    });
    return setCachedUserCoords(pos.coords.latitude, pos.coords.longitude);
  }

  if (!navigator.geolocation) {
    throw new Error('此瀏覽器不支援 GPS 定位');
  }

  const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      timeout: 10000,
      maximumAge: 60000,
    });
  });

  return setCachedUserCoords(pos.coords.latitude, pos.coords.longitude);
}

/**
 * Silent best-effort GPS lookup (used when opening a route from Search
 * to auto-expand the nearest stop without throwing errors if denied).
 */
export async function getSilentUserCoords(): Promise<UserCoords | null> {
  const cached = getCachedUserCoords();
  if (cached) return cached;

  try {
    if (Capacitor.isNativePlatform()) {
      const status = await Geolocation.checkPermissions();
      if (status.location !== 'granted' && status.coarseLocation !== 'granted') {
        return null;
      }
      const pos = await Geolocation.getCurrentPosition({
        enableHighAccuracy: false,
        timeout: 5000,
      });
      return setCachedUserCoords(pos.coords.latitude, pos.coords.longitude);
    }

    if (!navigator.geolocation) return null;
    // Check Permissions API if available so we don't nag unexpectedly
    if (navigator.permissions?.query) {
      const p = await navigator.permissions
        .query({ name: 'geolocation' as PermissionName })
        .catch(() => null);
      if (p && p.state === 'denied') return null;
    }

    const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: false,
        timeout: 4500,
        maximumAge: 120000,
      });
    });
    return setCachedUserCoords(pos.coords.latitude, pos.coords.longitude);
  } catch {
    return null;
  }
}
