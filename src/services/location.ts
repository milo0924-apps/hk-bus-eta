import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';

export interface UserCoords {
  lat: number;
  lng: number;
  accuracy?: number;
  timestamp: number;
}

let cachedCoords: UserCoords | null = null;
const CACHE_MAX_AGE_MS = 3 * 60 * 1000; // 3 minutes

export function getCachedUserCoords(): UserCoords | null {
  if (!cachedCoords) return null;
  if (Date.now() - cachedCoords.timestamp > CACHE_MAX_AGE_MS) return null;
  return cachedCoords;
}

export function setCachedUserCoords(
  lat: number,
  lng: number,
  accuracy?: number
): UserCoords {
  cachedCoords = { lat, lng, accuracy, timestamp: Date.now() };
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
    return setCachedUserCoords(
      pos.coords.latitude,
      pos.coords.longitude,
      pos.coords.accuracy
    );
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

  return setCachedUserCoords(
    pos.coords.latitude,
    pos.coords.longitude,
    pos.coords.accuracy
  );
}

/**
 * Silent best-effort GPS lookup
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
      return setCachedUserCoords(
        pos.coords.latitude,
        pos.coords.longitude,
        pos.coords.accuracy
      );
    }

    if (!navigator.geolocation) return null;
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
    return setCachedUserCoords(
      pos.coords.latitude,
      pos.coords.longitude,
      pos.coords.accuracy
    );
  } catch {
    return null;
  }
}

/**
 * Live GPS position watcher for real-time map tracking (blue dot updates as user walks!)
 */
export function watchUserCoords(
  onUpdate: (coords: UserCoords) => void
): () => void {
  let stopped = false;
  let capWatchId: string | null = null;
  let webWatchId: number | null = null;

  // Immediately emit cached coords if fresh so blue dot appears right away
  const cached = getCachedUserCoords();
  if (cached) onUpdate(cached);

  if (Capacitor.isNativePlatform()) {
    Geolocation.checkPermissions()
      .then(async (status) => {
        if (stopped) return;
        if (status.location !== 'granted' && status.coarseLocation !== 'granted') {
          return;
        }
        const id = await Geolocation.watchPosition(
          { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 },
          (pos) => {
            if (stopped || !pos) return;
            const c = setCachedUserCoords(
              pos.coords.latitude,
              pos.coords.longitude,
              pos.coords.accuracy
            );
            onUpdate(c);
          }
        );
        if (stopped) {
          Geolocation.clearWatch({ id }).catch(() => {});
        } else {
          capWatchId = id;
        }
      })
      .catch(() => {});
  } else if (navigator.geolocation) {
    webWatchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (stopped) return;
        const c = setCachedUserCoords(
          pos.coords.latitude,
          pos.coords.longitude,
          pos.coords.accuracy
        );
        onUpdate(c);
      },
      () => {},
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 }
    );
  }

  return () => {
    stopped = true;
    if (capWatchId !== null) {
      Geolocation.clearWatch({ id: capWatchId }).catch(() => {});
    }
    if (webWatchId !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(webWatchId);
    }
  };
}
