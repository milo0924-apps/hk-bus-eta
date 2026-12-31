export type BusCompany = 'KMB' | 'LWB' | 'CTB' | 'GMB';
export type GmbRegion = 'HKI' | 'KLN' | 'NT';
export type BoundDir = 'O' | 'I';

export interface UnifiedRoute {
  /** Unique identifier, e.g. "KMB|104|O|1", "CTB|1|O|1", "GMB|HKI|1" */
  id: string;
  route: string;
  co: BusCompany;
  /** True when both KMB and CTB operate this route number */
  isJoint?: boolean;
  /** For KMB/CTB: 'O' or 'I'. For GMB: 'O' (placeholder until route detail loaded) */
  bound: BoundDir;
  serviceType: string;
  origTc: string;
  origEn: string;
  destTc: string;
  destEn: string;
  /** GMB-specific metadata */
  gmbRegion?: GmbRegion;
  gmbRouteId?: number;
  gmbRouteSeq?: number;
  gmbDescriptionTc?: string;
}

export interface GmbVariant {
  routeId: number;
  region: GmbRegion;
  routeCode: string;
  descriptionTc: string;
  descriptionEn: string;
  directions: {
    routeSeq: number;
    origTc: string;
    origEn: string;
    destTc: string;
    destEn: string;
  }[];
}

export interface RouteStopItem {
  seq: number;
  stopId: string;
  nameTc: string;
  nameEn: string;
  lat?: number;
  lng?: number;
  /** Paired Citybus stop ID & direction when route is KMB+CTB joint-operated */
  ctbStopId?: string;
  ctbDir?: BoundDir;
  /** GMB-specific identifiers */
  gmbRouteId?: number;
  gmbRouteSeq?: number;
}

export interface EtaEntry {
  co: BusCompany;
  etaIso: string | null;
  minutes: number | null;
  remarkTc: string;
  remarkEn: string;
  destTc?: string;
  seq?: number;
}

export interface FavoriteGroup {
  id: string;
  name: string;
}

export interface FavoriteItem {
  id: string;
  groupId: string;
  co: BusCompany;
  isJoint?: boolean;
  route: string;
  bound: BoundDir;
  serviceType: string;
  stopId: string;
  stopSeq: number;
  stopNameTc: string;
  stopNameEn: string;
  destTc: string;
  origTc: string;
  /** Joint CTB match */
  ctbStopId?: string;
  ctbDir?: BoundDir;
  /** GMB metadata */
  gmbRegion?: GmbRegion;
  gmbRouteId?: number;
  gmbRouteSeq?: number;
  gmbDescriptionTc?: string;
  addedAt: number;
}

export interface NearbyStopItem {
  stopId: string;
  /** All merged bay stop IDs when multiple platforms share the same station name */
  stopIds: string[];
  co: BusCompany;
  nameTc: string;
  nameEn: string;
  lat: number;
  lng: number;
  distanceMeters: number;
  routes: {
    route: string;
    bound: BoundDir;
    serviceType: string;
    destTc: string;
    origTc: string;
    co: BusCompany;
    isJoint?: boolean;
    stopId: string;
    gmbRegion?: GmbRegion;
    gmbRouteId?: number;
    gmbRouteSeq?: number;
  }[];
}

export type ThemeMode = 'dark' | 'light' | 'system';

export interface AppSettings {
  theme: ThemeMode;
  refreshIntervalSec: number; // 0 = manual, 15, 30, 60
  showEnglishName: boolean;
  showRemarks: boolean;
  autoExpandFavoriteCount: number;
}

export interface CatalogStatus {
  kmbLoaded: boolean;
  ctbLoaded: boolean;
  gmbLoaded: boolean;
  kmbCount: number;
  ctbCount: number;
  gmbCount: number;
  lastUpdated: number | null;
  errors: string[];
}
