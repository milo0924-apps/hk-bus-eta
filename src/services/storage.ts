import type { AppSettings, FavoriteGroup, FavoriteItem } from '../types/transit';

const FAVORITES_KEY = 'hkbus_favorites_v1';
const GROUPS_KEY = 'hkbus_groups_v1';
const SETTINGS_KEY = 'hkbus_settings_v1';
const RECENT_KEY = 'hkbus_recent_v1';
const LAST_SEARCH_KEY = 'hkbus_last_search_v1';
const LAST_PLANNER_KEY = 'hkbus_last_planner_v1';

export interface SavedSearchState {
  query: string;
  filter: 'ALL' | 'KMB' | 'CTB' | 'GMB' | 'JOINT';
}

export interface SavedPlannerState {
  originQuery: string;
  destQuery: string;
  originPlace: {
    id: string;
    name: string;
    subtitle: string;
    lat: number;
    lng: number;
    source: 'gps' | 'osm' | 'stop' | 'preset';
  } | null;
  destPlace: {
    id: string;
    name: string;
    subtitle: string;
    lat: number;
    lng: number;
    source: 'gps' | 'osm' | 'stop' | 'preset';
  } | null;
}

export function loadLastSearchState(): SavedSearchState {
  return safeRead<SavedSearchState>(LAST_SEARCH_KEY, { query: '', filter: 'ALL' });
}

export function saveLastSearchState(state: SavedSearchState): void {
  safeWrite(LAST_SEARCH_KEY, state);
}

export function loadLastPlannerState(): SavedPlannerState | null {
  return safeRead<SavedPlannerState | null>(LAST_PLANNER_KEY, null);
}

export function saveLastPlannerState(state: SavedPlannerState): void {
  safeWrite(LAST_PLANNER_KEY, state);
}

export const DEFAULT_GROUPS: FavoriteGroup[] = [
  { id: 'work', name: '返工' },
  { id: 'home', name: '放工' },
  { id: 'other', name: '常用' },
];

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  refreshIntervalSec: 30,
  showEnglishName: false,
  showRemarks: true,
  autoExpandFavoriteCount: 3,
};

function safeRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWrite(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadFavorites(): FavoriteItem[] {
  return safeRead<FavoriteItem[]>(FAVORITES_KEY, []);
}

export function saveFavorites(items: FavoriteItem[]): void {
  safeWrite(FAVORITES_KEY, items);
}

export function loadGroups(): FavoriteGroup[] {
  const groups = safeRead<FavoriteGroup[]>(GROUPS_KEY, DEFAULT_GROUPS);
  return groups.length > 0 ? groups : DEFAULT_GROUPS;
}

export function saveGroups(groups: FavoriteGroup[]): void {
  safeWrite(GROUPS_KEY, groups);
}

export function loadSettings(): AppSettings {
  return { ...DEFAULT_SETTINGS, ...safeRead<Partial<AppSettings>>(SETTINGS_KEY, {}) };
}

export function saveSettings(settings: AppSettings): void {
  safeWrite(SETTINGS_KEY, settings);
}

export function loadRecentSearches(): string[] {
  return safeRead<string[]>(RECENT_KEY, []);
}

export function saveRecentSearch(term: string): string[] {
  const clean = term.trim().toUpperCase();
  if (!clean) return loadRecentSearches();
  const prev = loadRecentSearches().filter((x) => x !== clean);
  const next = [clean, ...prev].slice(0, 10);
  safeWrite(RECENT_KEY, next);
  return next;
}

export function exportUserBackup(): string {
  return JSON.stringify(
    {
      version: 1,
      exportedAt: new Date().toISOString(),
      groups: loadGroups(),
      favorites: loadFavorites(),
      settings: loadSettings(),
    },
    null,
    2
  );
}

export function importUserBackup(jsonText: string): {
  groups: FavoriteGroup[];
  favorites: FavoriteItem[];
  settings: AppSettings;
} {
  const parsed = JSON.parse(jsonText);
  if (!parsed || !Array.isArray(parsed.favorites)) {
    throw new Error('備份格式無效');
  }
  const groups: FavoriteGroup[] =
    Array.isArray(parsed.groups) && parsed.groups.length > 0
      ? parsed.groups
      : DEFAULT_GROUPS;
  const favorites: FavoriteItem[] = parsed.favorites;
  const settings: AppSettings = {
    ...DEFAULT_SETTINGS,
    ...(parsed.settings || {}),
  };
  saveGroups(groups);
  saveFavorites(favorites);
  saveSettings(settings);
  return { groups, favorites, settings };
}
