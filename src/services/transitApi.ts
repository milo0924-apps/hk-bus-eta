import { cacheGet, cacheSet } from './cache';
import { getTrueJointRoutesSet } from './fareTimetable';
import type {
  BoundDir,
  BusCompany,
  CatalogStatus,
  EtaEntry,
  GmbRegion,
  GmbVariant,
  NearbyStopItem,
  RouteStopItem,
  UnifiedRoute,
} from '../types/transit';

const KMB_BASE = 'https://data.etabus.gov.hk/v1/transport/kmb';
const CTB_BASE = 'https://rt.data.gov.hk/v2/transport/citybus';
const GMB_BASE = 'https://data.etagmb.gov.hk';

const TTL_24H = 24 * 60 * 60 * 1000;
const TTL_7D = 7 * 24 * 60 * 60 * 1000;

interface KmbRouteRaw {
  route: string;
  bound: BoundDir;
  service_type: string;
  orig_en: string;
  orig_tc: string;
  dest_en: string;
  dest_tc: string;
}

interface KmbStopRaw {
  stop: string;
  name_en: string;
  name_tc: string;
  lat: string;
  long: string;
}

interface KmbRouteStopRaw {
  route: string;
  bound: BoundDir;
  service_type: string;
  seq: string;
  stop: string;
}

interface KmbEtaRaw {
  co: string;
  route: string;
  dir: BoundDir;
  service_type: number;
  seq: number;
  dest_tc: string;
  dest_en: string;
  eta_seq: number;
  eta: string | null;
  rmk_tc: string;
  rmk_en: string;
}

interface CtbRouteRaw {
  co: string;
  route: string;
  orig_tc: string;
  orig_en: string;
  dest_tc: string;
  dest_en: string;
}

interface CtbStopRaw {
  stop: string;
  name_tc: string;
  name_en: string;
  lat: string;
  long: string;
}

interface CtbEtaRaw {
  co: string;
  route: string;
  dir: BoundDir;
  seq: number;
  stop: string;
  dest_tc: string;
  dest_en: string;
  eta: string;
  rmk_tc: string;
  rmk_en: string;
  eta_seq: number;
}

interface CachedStopMeta {
  stopId: string;
  co: BusCompany;
  nameTc: string;
  nameEn: string;
  lat: number;
  lng: number;
}

// Long Win Bus (龍運) route detection on KMB's shared API
const LWB_PATTERN =
  /^(A3[0-8]|A4[1-7]|E3[1-7]|E4[1-3]|N3[0-1]|N42|N64|NA3[0-7]|NA4[0-7]|R8|R33|R42|S1|S64|S65|X33|X36|X40|X43|X47)/;

export function detectKmbCompany(route: string): 'KMB' | 'LWB' {
  return LWB_PATTERN.test(route.toUpperCase()) ? 'LWB' : 'KMB';
}

export function normalizeStopName(name: string): string {
  return name
    .replace(/\([^)]*\)|（[^）]*）/g, '')
    .replace(/[A-Z0-9]{2,4}$/g, '')
    .replace(/[\s,，.。·\-]/g, '')
    .trim();
}

export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function fetchJson<T>(url: string, timeoutMs = 15000, retries = 1): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) {
        if ((res.status === 429 || res.status === 403 || res.status >= 500) && attempt < retries) {
          clearTimeout(timer);
          await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
          continue;
        }
        throw new Error(`HTTP ${res.status}`);
      }
      return (await res.json()) as T;
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
        continue;
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Network error');
}

export function computeEtaMinutes(etaIso: string | null): number | null {
  if (!etaIso) return null;
  const target = new Date(etaIso).getTime();
  if (Number.isNaN(target)) return null;
  const diffMs = target - Date.now();
  const mins = Math.round(diffMs / 60000);
  if (mins < -2) return null;
  return Math.max(0, mins);
}

// ============================================================
// In-memory indexes for fast searching & nearby lookup
// ============================================================
let kmbStopMap = new Map<string, KmbStopRaw>();
let ctbStopCache = new Map<string, CachedStopMeta>();
let kmbRouteNumbers = new Set<string>();
let ctbRouteNumbers = new Set<string>();
let kmbRoutesCache: UnifiedRoute[] = [];
let ctbRoutesCache: UnifiedRoute[] = [];
let gmbRoutesCache: UnifiedRoute[] = [];
let officialJointSet = new Set<string>();

async function ensureCtbStopCacheLoaded() {
  if (ctbStopCache.size > 0) return;
  const cached = await cacheGet<CachedStopMeta[]>('ctb_stops_meta');
  if (cached?.value) {
    for (const s of cached.value) {
      ctbStopCache.set(s.stopId, s);
    }
  }
}

async function persistCtbStopCache() {
  await cacheSet('ctb_stops_meta', Array.from(ctbStopCache.values()), TTL_7D);
}

// ============================================================
// 1. Load Unified Route Catalog (KMB/LWB + CTB + GMB)
// ============================================================
export async function loadRouteCatalog(
  forceRefresh = false,
  onProgress?: (routes: UnifiedRoute[], status: CatalogStatus) => void
): Promise<{ routes: UnifiedRoute[]; status: CatalogStatus }> {
  const status: CatalogStatus = {
    kmbLoaded: false,
    ctbLoaded: false,
    gmbLoaded: false,
    kmbCount: 0,
    ctbCount: 0,
    gmbCount: 0,
    lastUpdated: Date.now(),
    errors: [],
  };

  const emit = () => {
    const merged = mergeCatalogRoutes(kmbRoutesCache, ctbRoutesCache, gmbRoutesCache);
    onProgress?.(merged, { ...status, errors: [...status.errors] });
  };

  // Load KMB routes
  const kmbPromise = (async () => {
    try {
      let data: KmbRouteRaw[] | null = null;
      if (!forceRefresh) {
        const c = await cacheGet<KmbRouteRaw[]>('kmb_routes');
        if (c) data = c.value;
      }
      if (!data) {
        const json = await fetchJson<{ data: KmbRouteRaw[] }>(`${KMB_BASE}/route/`, 18000);
        data = json.data || [];
        await cacheSet('kmb_routes', data, TTL_24H);
      }
      kmbRouteNumbers = new Set(data.map((r) => r.route));
      kmbRoutesCache = data.map((r) => ({
        id: `KMB|${r.route}|${r.bound}|${r.service_type}`,
        route: r.route,
        co: detectKmbCompany(r.route),
        bound: r.bound,
        serviceType: r.service_type,
        origTc: r.orig_tc,
        origEn: r.orig_en,
        destTc: r.dest_tc,
        destEn: r.dest_en,
      }));
      status.kmbLoaded = true;
      status.kmbCount = kmbRoutesCache.length;
      emit();
    } catch (err) {
      status.errors.push(`九巴資料載入失敗 (${(err as Error).message})`);
    }
  })();

  // Load Citybus routes
  const ctbPromise = (async () => {
    try {
      let data: CtbRouteRaw[] | null = null;
      if (!forceRefresh) {
        const c = await cacheGet<CtbRouteRaw[]>('ctb_routes');
        if (c) data = c.value;
      }
      if (!data) {
        const json = await fetchJson<{ data: CtbRouteRaw[] }>(`${CTB_BASE}/route/CTB`, 25000);
        data = json.data || [];
        await cacheSet('ctb_routes', data, TTL_24H);
      }
      ctbRouteNumbers = new Set(data.map((r) => r.route));
      const expanded: UnifiedRoute[] = [];
      for (const r of data) {
        expanded.push({
          id: `CTB|${r.route}|O|1`,
          route: r.route,
          co: 'CTB',
          bound: 'O',
          serviceType: '1',
          origTc: r.orig_tc,
          origEn: r.orig_en,
          destTc: r.dest_tc,
          destEn: r.dest_en,
        });
        expanded.push({
          id: `CTB|${r.route}|I|1`,
          route: r.route,
          co: 'CTB',
          bound: 'I',
          serviceType: '1',
          origTc: r.dest_tc,
          origEn: r.dest_en,
          destTc: r.orig_tc,
          destEn: r.orig_en,
        });
      }
      ctbRoutesCache = expanded;
      status.ctbLoaded = true;
      status.ctbCount = data.length;
      emit();
    } catch (err) {
      status.errors.push(`城巴資料載入失敗 (${(err as Error).message})`);
    }
  })();

  // Load Green Minibus routes (HKI, KLN, NT)
  const gmbPromise = (async () => {
    try {
      let data: Record<GmbRegion, string[]> | null = null;
      if (!forceRefresh) {
        const c = await cacheGet<Record<GmbRegion, string[]>>('gmb_routes');
        if (c) data = c.value;
      }
      if (!data) {
        const json = await fetchJson<{ data: { routes: Record<GmbRegion, string[]> } }>(
          `${GMB_BASE}/route`,
          18000
        );
        data = json.data?.routes || { HKI: [], KLN: [], NT: [] };
        await cacheSet('gmb_routes', data, TTL_24H);
      }
      const regionLabels: Record<GmbRegion, string> = {
        HKI: '港島專線小巴',
        KLN: '九龍專線小巴',
        NT: '新界專線小巴',
      };
      const list: UnifiedRoute[] = [];
      (['HKI', 'KLN', 'NT'] as GmbRegion[]).forEach((region) => {
        for (const code of data![region] || []) {
          list.push({
            id: `GMB|${region}|${code}`,
            route: code,
            co: 'GMB',
            bound: 'O',
            serviceType: '1',
            origTc: regionLabels[region],
            origEn: `${region} Green Minibus`,
            destTc: '點擊查看路線及實時到站',
            destEn: 'Tap for stops & live ETA',
            gmbRegion: region,
          });
        }
      });
      gmbRoutesCache = list;
      status.gmbLoaded = true;
      status.gmbCount = list.length;
      emit();
    } catch (err) {
      status.errors.push(`專線小巴資料載入失敗 (${(err as Error).message})`);
    }
  })();

  // Preload official true joint KMB+CTB route set from bundled /hk-fares.json
  const jointPromise = getTrueJointRoutesSet()
    .then((set) => {
      if (set.size > 0) {
        officialJointSet = set;
        emit();
      }
    })
    .catch(() => {});

  await Promise.all([jointPromise, kmbPromise, ctbPromise, gmbPromise]);
  return {
    routes: mergeCatalogRoutes(kmbRoutesCache, ctbRoutesCache, gmbRoutesCache),
    status,
  };
}

function mergeCatalogRoutes(
  kmb: UnifiedRoute[],
  ctb: UnifiedRoute[],
  gmb: UnifiedRoute[]
): UnifiedRoute[] {
  const jointSet = new Set<string>();

  if (officialJointSet.size > 0) {
    // Use exact official HK Transport Department joint-operated route set (e.g. 101, 104, 118, 680, 905, 968)
    for (const r of kmbRouteNumbers) {
      if (ctbRouteNumbers.has(r) && officialJointSet.has(r.toUpperCase())) {
        jointSet.add(r);
      }
    }
  } else {
    // Fallback heuristic if bundled dataset hasn't loaded yet: match only when origin/dest share characters
    const ctbByRoute = new Map<string, UnifiedRoute[]>();
    for (const cr of ctb) {
      const list = ctbByRoute.get(cr.route) || [];
      list.push(cr);
      ctbByRoute.set(cr.route, list);
    }
    for (const kr of kmb) {
      const matches = ctbByRoute.get(kr.route);
      if (!matches) continue;
      const kOrig = normalizeStopName(kr.origTc);
      const kDest = normalizeStopName(kr.destTc);
      const sameEndpoints = matches.some((cr) => {
        const cOrig = normalizeStopName(cr.origTc);
        const cDest = normalizeStopName(cr.destTc);
        const match1 =
          (kOrig.slice(0, 2) && (cOrig.includes(kOrig.slice(0, 2)) || cDest.includes(kOrig.slice(0, 2)))) &&
          (kDest.slice(0, 2) && (cOrig.includes(kDest.slice(0, 2)) || cDest.includes(kDest.slice(0, 2))));
        return Boolean(match1);
      });
      if (sameEndpoints) jointSet.add(kr.route);
    }
  }

  // Tag ONLY truly joint-operated KMB routes
  const taggedKmb = kmb.map((r) => ({
    ...r,
    isJoint: jointSet.has(r.route),
  }));

  // Keep ALL non-joint Citybus routes (including CTB Route 1 Central-Happy Valley!)
  const taggedCtb = ctb
    .filter((r) => !jointSet.has(r.route))
    .map((r) => ({ ...r, isJoint: false }));

  const all = [...taggedKmb, ...taggedCtb, ...gmb];
  all.sort((a, b) => compareRouteNumbers(a.route, b.route));
  return all;
}

export function compareRouteNumbers(a: string, b: string): number {
  const parse = (s: string) => {
    const m = s.match(/^([A-Za-z]*)(\d+)(.*)$/);
    if (!m) return { prefix: s, num: 99999, suffix: '' };
    return { prefix: m[1], num: parseInt(m[2], 10), suffix: m[3] };
  };
  const pa = parse(a);
  const pb = parse(b);
  if (pa.num !== pb.num) return pa.num - pb.num;
  if (pa.prefix !== pb.prefix) return pa.prefix.localeCompare(pb.prefix);
  return pa.suffix.localeCompare(pb.suffix);
}

// ============================================================
// 2. KMB Stops Bulk Index (for Instant Stop Names + Nearby GPS)
// ============================================================
export async function ensureKmbStopsLoaded(forceRefresh = false): Promise<Map<string, KmbStopRaw>> {
  if (!forceRefresh && kmbStopMap.size > 0) return kmbStopMap;

  let data: KmbStopRaw[] | null = null;
  if (!forceRefresh) {
    const cached = await cacheGet<KmbStopRaw[]>('kmb_stops_all');
    if (cached) data = cached.value;
  }
  if (!data) {
    const json = await fetchJson<{ data: KmbStopRaw[] }>(`${KMB_BASE}/stop/`, 25000);
    data = json.data || [];
    await cacheSet('kmb_stops_all', data, TTL_24H);
  }
  const map = new Map<string, KmbStopRaw>();
  for (const s of data) map.set(s.stop, s);
  kmbStopMap = map;
  return map;
}

export async function ensureKmbRouteStopsLoaded(): Promise<KmbRouteStopRaw[]> {
  try {
    const cached = await cacheGet<KmbRouteStopRaw[]>('kmb_route_stops_all');
    if (cached) return cached.value;
    const json = await fetchJson<{ data: KmbRouteStopRaw[] }>(`${KMB_BASE}/route-stop/`, 30000);
    const data = json.data || [];
    await cacheSet('kmb_route_stops_all', data, TTL_24H);
    return data;
  } catch {
    return [];
  }
}

async function fetchCtbStopDetail(stopId: string): Promise<CachedStopMeta | null> {
  await ensureCtbStopCacheLoaded();
  const existing = ctbStopCache.get(stopId);
  if (existing) return existing;
  try {
    const json = await fetchJson<{ data: CtbStopRaw }>(`${CTB_BASE}/stop/${stopId}`, 12000);
    const d = json.data;
    if (!d || !d.stop) return null;
    const meta: CachedStopMeta = {
      stopId: d.stop,
      co: 'CTB',
      nameTc: d.name_tc,
      nameEn: d.name_en,
      lat: parseFloat(d.lat),
      lng: parseFloat(d.long),
    };
    ctbStopCache.set(stopId, meta);
    return meta;
  } catch {
    return null;
  }
}

async function fetchCtbStopsBatch(stopIds: string[]): Promise<Map<string, CachedStopMeta>> {
  await ensureCtbStopCacheLoaded();
  const result = new Map<string, CachedStopMeta>();
  const missing: string[] = [];

  for (const id of stopIds) {
    const hit = ctbStopCache.get(id);
    if (hit) result.set(id, hit);
    else missing.push(id);
  }

  // Fetch missing stops in concurrent batches of 8
  const BATCH = 8;
  for (let i = 0; i < missing.length; i += BATCH) {
    const slice = missing.slice(i, i + BATCH);
    const fetched = await Promise.all(slice.map((id) => fetchCtbStopDetail(id)));
    for (const item of fetched) {
      if (item) result.set(item.stopId, item);
    }
  }

  if (missing.length > 0) {
    await persistCtbStopCache();
  }
  return result;
}

// ============================================================
// 3. Route Stops Fetching + Joint-Operated KMB+CTB Pairing
// ============================================================
export async function fetchBusRouteStops(route: UnifiedRoute): Promise<RouteStopItem[]> {
  if (route.co === 'CTB') {
    const dirWord = route.bound === 'O' ? 'outbound' : 'inbound';
    const json = await fetchJson<{ data: { seq: number; stop: string }[] }>(
      `${CTB_BASE}/route-stop/CTB/${encodeURIComponent(route.route)}/${dirWord}`,
      18000
    );
    const rows = (json.data || []).sort((a, b) => a.seq - b.seq);
    const metaMap = await fetchCtbStopsBatch(rows.map((r) => r.stop));
    return rows.map((r) => {
      const m = metaMap.get(r.stop);
      return {
        seq: r.seq,
        stopId: r.stop,
        nameTc: m?.nameTc || `車站 ${r.stop}`,
        nameEn: m?.nameEn || `Stop ${r.stop}`,
        lat: m?.lat,
        lng: m?.lng,
      };
    });
  }

  // KMB / LWB
  const dirWord = route.bound === 'O' ? 'outbound' : 'inbound';
  const [stopsMap, rsJson] = await Promise.all([
    ensureKmbStopsLoaded(),
    fetchJson<{ data: { seq: string; stop: string }[] }>(
      `${KMB_BASE}/route-stop/${encodeURIComponent(route.route)}/${dirWord}/${route.serviceType}`,
      15000
    ),
  ]);

  const kmbStops: RouteStopItem[] = (rsJson.data || [])
    .map((r) => {
      const info = stopsMap.get(r.stop);
      return {
        seq: parseInt(r.seq, 10),
        stopId: r.stop,
        nameTc: info?.name_tc || `車站 ${r.stop}`,
        nameEn: info?.name_en || `Stop ${r.stop}`,
        lat: info ? parseFloat(info.lat) : undefined,
        lng: info ? parseFloat(info.long) : undefined,
      };
    })
    .sort((a, b) => a.seq - b.seq);

  // If Joint-Operated with Citybus, auto-pair CTB stops by GPS proximity + Chinese name!
  if (route.isJoint && kmbStops.length > 0) {
    try {
      await pairJointCtbStops(route.route, kmbStops);
    } catch {
      // Non-fatal: still show KMB stops if CTB pairing fails
    }
  }

  return kmbStops;
}

async function pairJointCtbStops(routeNum: string, kmbStops: RouteStopItem[]): Promise<void> {
  // Fetch both CTB directions in parallel to detect which direction matches KMB's direction
  const [outRes, inRes] = await Promise.all([
    fetchJson<{ data: { seq: number; stop: string }[] }>(
      `${CTB_BASE}/route-stop/CTB/${encodeURIComponent(routeNum)}/outbound`,
      15000
    ).catch(() => ({ data: [] })),
    fetchJson<{ data: { seq: number; stop: string }[] }>(
      `${CTB_BASE}/route-stop/CTB/${encodeURIComponent(routeNum)}/inbound`,
      15000
    ).catch(() => ({ data: [] })),
  ]);

  const outIds = (outRes.data || []).sort((a, b) => a.seq - b.seq).map((r) => r.stop);
  const inIds = (inRes.data || []).sort((a, b) => a.seq - b.seq).map((r) => r.stop);
  if (outIds.length === 0 && inIds.length === 0) return;

  // Check first & last stop of both CTB directions against KMB first & last stop
  const probeIds = [
    outIds[0],
    outIds[outIds.length - 1],
    inIds[0],
    inIds[inIds.length - 1],
  ].filter(Boolean) as string[];
  const probeMeta = await fetchCtbStopsBatch(probeIds);

  const kFirst = kmbStops[0];
  const kLast = kmbStops[kmbStops.length - 1];

  const scoreDir = (ids: string[]): number => {
    if (ids.length === 0) return Number.POSITIVE_INFINITY;
    const cFirst = probeMeta.get(ids[0]);
    const cLast = probeMeta.get(ids[ids.length - 1]);
    let score = 0;
    if (cFirst && kFirst.lat && kFirst.lng) {
      score += haversineMeters(kFirst.lat, kFirst.lng, cFirst.lat, cFirst.lng);
    } else {
      score += 5000;
    }
    if (cLast && kLast.lat && kLast.lng) {
      score += haversineMeters(kLast.lat, kLast.lng, cLast.lat, cLast.lng);
    } else {
      score += 5000;
    }
    return score;
  };

  const outScore = scoreDir(outIds);
  const inScore = scoreDir(inIds);
  const chosenDir: BoundDir = outScore <= inScore ? 'O' : 'I';
  const chosenIds = chosenDir === 'O' ? outIds : inIds;
  if (chosenIds.length === 0) return;

  const ctbMetaMap = await fetchCtbStopsBatch(chosenIds);
  const ctbList = chosenIds
    .map((id) => ctbMetaMap.get(id))
    .filter((x): x is CachedStopMeta => Boolean(x));

  for (const ks of kmbStops) {
    let bestStop: CachedStopMeta | null = null;
    let bestDist = 240; // within 240m
    const kNorm = normalizeStopName(ks.nameTc);

    for (const cs of ctbList) {
      const dist =
        ks.lat && ks.lng
          ? haversineMeters(ks.lat, ks.lng, cs.lat, cs.lng)
          : 9999;
      const cNorm = normalizeStopName(cs.nameTc);
      const nameMatch =
        kNorm.length >= 2 &&
        cNorm.length >= 2 &&
        (kNorm === cNorm || kNorm.includes(cNorm) || cNorm.includes(kNorm));

      // Strong boost if names match and reasonably close (< 450m)
      const effectiveDist = nameMatch && dist < 450 ? dist * 0.35 : dist;
      if (effectiveDist < bestDist) {
        bestDist = effectiveDist;
        bestStop = cs;
      }
    }

    if (bestStop) {
      ks.ctbStopId = bestStop.stopId;
      ks.ctbDir = chosenDir;
    }
  }
}

// ============================================================
// 4. Green Minibus (GMB) Variants & Stops
// ============================================================
export async function fetchGmbVariants(
  region: GmbRegion,
  routeCode: string
): Promise<GmbVariant[]> {
  const cacheKey = `gmb_var_${region}_${routeCode}`;
  const cached = await cacheGet<GmbVariant[]>(cacheKey);
  if (cached) return cached.value;

  const json = await fetchJson<{
    data: {
      route_id: number;
      region: GmbRegion;
      route_code: string;
      description_tc: string;
      description_en: string;
      directions: {
        route_seq: number;
        orig_tc: string;
        orig_en: string;
        dest_tc: string;
        dest_en: string;
      }[];
    }[];
  }>(`${GMB_BASE}/route/${region}/${encodeURIComponent(routeCode)}`, 15000);

  const variants: GmbVariant[] = (json.data || []).map((v) => ({
    routeId: v.route_id,
    region: v.region,
    routeCode: v.route_code,
    descriptionTc: v.description_tc || '正常班次',
    descriptionEn: v.description_en || 'Normal Departure',
    directions: (v.directions || []).map((d) => ({
      routeSeq: d.route_seq,
      origTc: d.orig_tc,
      origEn: d.orig_en,
      destTc: d.dest_tc,
      destEn: d.dest_en,
    })),
  }));

  await cacheSet(cacheKey, variants, TTL_24H);
  return variants;
}

export async function fetchGmbRouteStops(
  routeId: number,
  routeSeq: number
): Promise<RouteStopItem[]> {
  const cacheKey = `gmb_stops_${routeId}_${routeSeq}`;
  const cached = await cacheGet<RouteStopItem[]>(cacheKey);
  if (cached) return cached.value;

  const json = await fetchJson<{
    data: {
      route_stops: {
        stop_seq: number;
        stop_id: number;
        name_tc: string;
        name_en: string;
      }[];
    };
  }>(`${GMB_BASE}/route-stop/${routeId}/${routeSeq}`, 15000);

  const stops: RouteStopItem[] = (json.data?.route_stops || [])
    .map((s) => ({
      seq: s.stop_seq,
      stopId: String(s.stop_id),
      nameTc: s.name_tc,
      nameEn: s.name_en,
      gmbRouteId: routeId,
      gmbRouteSeq: routeSeq,
    }))
    .sort((a, b) => a.seq - b.seq);

  await cacheSet(cacheKey, stops, TTL_24H);
  return stops;
}

/**
 * Lazily enrich GMB stops with official WGS84 coordinates (cached 7 days in IndexedDB)
 * so Green Minibus routes also display full interactive route maps!
 */
export async function enrichGmbStopsWithCoords(
  stops: RouteStopItem[]
): Promise<RouteStopItem[]> {
  const cachedMap =
    (await cacheGet<Record<string, { lat: number; lng: number }>>('gmb_stop_coords_v1'))
      ?.value || {};
  let updated = false;

  const missingIds = Array.from(
    new Set(
      stops
        .filter((s) => s.lat === undefined && !cachedMap[s.stopId])
        .map((s) => s.stopId)
    )
  );

  const BATCH = 6;
  for (let i = 0; i < missingIds.length; i += BATCH) {
    const slice = missingIds.slice(i, i + BATCH);
    await Promise.all(
      slice.map(async (id) => {
        try {
          const json = await fetchJson<{
            data?: { coordinates?: { wgs84?: { latitude: number; longitude: number } } };
          }>(`${GMB_BASE}/stop/${encodeURIComponent(id)}`, 10000);
          const wgs = json.data?.coordinates?.wgs84;
          if (wgs && typeof wgs.latitude === 'number' && typeof wgs.longitude === 'number') {
            cachedMap[id] = { lat: wgs.latitude, lng: wgs.longitude };
            updated = true;
          }
        } catch {
          // Ignore single stop coord failure
        }
      })
    );
  }

  if (updated) {
    await cacheSet('gmb_stop_coords_v1', cachedMap, TTL_7D);
  }

  return stops.map((s) => {
    const c = cachedMap[s.stopId];
    return c ? { ...s, lat: c.lat, lng: c.lng } : s;
  });
}

// ============================================================
// 5. Real-Time ETA Fetching (KMB, CTB, Joint KMB+CTB, GMB)
// ============================================================
export async function fetchKmbRouteEtas(
  route: string,
  serviceType: string,
  bound: BoundDir,
  co: 'KMB' | 'LWB'
): Promise<Map<number, EtaEntry[]>> {
  const json = await fetchJson<{ data: KmbEtaRaw[] }>(
    `${KMB_BASE}/route-eta/${encodeURIComponent(route)}/${serviceType}`,
    12000
  );
  const bySeq = new Map<number, EtaEntry[]>();
  for (const row of json.data || []) {
    if (row.dir !== bound) continue;
    const mins = computeEtaMinutes(row.eta);
    // Keep entries that have an ETA or an informative remark (e.g. "尾班車已過")
    if (mins === null && !row.rmk_tc) continue;
    const entry: EtaEntry = {
      co,
      etaIso: row.eta,
      minutes: mins,
      remarkTc: row.rmk_tc || '',
      remarkEn: row.rmk_en || '',
      destTc: row.dest_tc,
      seq: row.seq,
    };
    const arr = bySeq.get(row.seq) || [];
    arr.push(entry);
    bySeq.set(row.seq, arr);
  }
  return bySeq;
}

export async function fetchCtbStopEta(
  stopId: string,
  route: string,
  dir?: BoundDir
): Promise<EtaEntry[]> {
  const json = await fetchJson<{ data: CtbEtaRaw[] }>(
    `${CTB_BASE}/eta/CTB/${encodeURIComponent(stopId)}/${encodeURIComponent(route)}`,
    12000
  );
  const entries: EtaEntry[] = [];
  for (const row of json.data || []) {
    if (dir && row.dir && row.dir !== dir) continue;
    const mins = computeEtaMinutes(row.eta || null);
    if (mins === null && !row.rmk_tc) continue;
    entries.push({
      co: 'CTB',
      etaIso: row.eta || null,
      minutes: mins,
      remarkTc: row.rmk_tc || '',
      remarkEn: row.rmk_en || '',
      destTc: row.dest_tc,
      seq: row.seq,
    });
  }
  return entries.sort(sortEtaEntries);
}

export async function fetchKmbSingleStopEta(
  stopId: string,
  route: string,
  serviceType: string,
  bound: BoundDir,
  co: 'KMB' | 'LWB'
): Promise<EtaEntry[]> {
  const json = await fetchJson<{ data: KmbEtaRaw[] }>(
    `${KMB_BASE}/eta/${encodeURIComponent(stopId)}/${encodeURIComponent(route)}/${serviceType}`,
    12000
  );
  const entries: EtaEntry[] = [];
  for (const row of json.data || []) {
    if (row.dir !== bound) continue;
    const mins = computeEtaMinutes(row.eta);
    if (mins === null && !row.rmk_tc) continue;
    entries.push({
      co,
      etaIso: row.eta,
      minutes: mins,
      remarkTc: row.rmk_tc || '',
      remarkEn: row.rmk_en || '',
      destTc: row.dest_tc,
      seq: row.seq,
    });
  }
  return entries.sort(sortEtaEntries);
}

export async function fetchGmbStopEta(
  routeId: number,
  routeSeq: number,
  stopSeq: number
): Promise<EtaEntry[]> {
  const json = await fetchJson<{
    data: {
      enabled: boolean;
      description_tc?: string;
      eta?: {
        eta_seq: number;
        diff: number;
        timestamp: string;
        remarks_tc: string | null;
        remarks_en: string | null;
      }[];
    };
  }>(`${GMB_BASE}/eta/route-stop/${routeId}/${routeSeq}/${stopSeq}`, 12000);

  if (!json.data?.enabled) {
    return json.data?.description_tc
      ? [
          {
            co: 'GMB',
            etaIso: null,
            minutes: null,
            remarkTc: json.data.description_tc,
            remarkEn: '',
          },
        ]
      : [];
  }

  return (json.data.eta || [])
    .map((e) => ({
      co: 'GMB' as const,
      etaIso: e.timestamp,
      minutes: Math.max(0, e.diff),
      remarkTc: e.remarks_tc || '',
      remarkEn: e.remarks_en || '',
    }))
    .sort(sortEtaEntries);
}

export async function fetchUnifiedStopEta(params: {
  co: BusCompany;
  isJoint?: boolean;
  route: string;
  bound: BoundDir;
  serviceType: string;
  stopId: string;
  stopSeq: number;
  ctbStopId?: string;
  ctbDir?: BoundDir;
  gmbRouteId?: number;
  gmbRouteSeq?: number;
}): Promise<EtaEntry[]> {
  if (params.co === 'GMB') {
    if (!params.gmbRouteId || !params.gmbRouteSeq) return [];
    return fetchGmbStopEta(params.gmbRouteId, params.gmbRouteSeq, params.stopSeq);
  }

  if (params.co === 'CTB') {
    return fetchCtbStopEta(params.stopId, params.route, params.bound);
  }

  // KMB or LWB (with optional joint CTB merge!)
  const tasks: Promise<EtaEntry[]>[] = [
    fetchKmbSingleStopEta(
      params.stopId,
      params.route,
      params.serviceType,
      params.bound,
      params.co
    ).catch(() => []),
  ];

  if (params.isJoint && params.ctbStopId) {
    tasks.push(
      fetchCtbStopEta(params.ctbStopId, params.route, params.ctbDir).catch(() => [])
    );
  }

  const results = await Promise.all(tasks);
  const merged = results.flat().sort(sortEtaEntries);
  const timed = merged.filter((e) => e.minutes !== null);
  return timed.length > 0 ? timed : merged;
}

export function sortEtaEntries(a: EtaEntry, b: EtaEntry): number {
  if (a.minutes === null && b.minutes === null) return 0;
  if (a.minutes === null) return 1;
  if (b.minutes === null) return -1;
  return a.minutes - b.minutes;
}

function normalizeNearbyStationKey(nameTc: string): string {
  return nameTc
    .replace(/\([^)]*\)|（[^）]*）/g, '')
    .replace(/[A-Z]{1,3}\d{2,4}$/gi, '')
    .replace(/巴士總站/g, '總站')
    .replace(/公共運輸交匯處/g, '總站')
    .replace(/[\s,，.。·\-]/g, '')
    .trim();
}

function cleanDisplayStopName(nameTc: string): string {
  return nameTc.replace(/\s*\([A-Z]{1,3}\d{2,4}\)\s*$/i, '').trim();
}

// ============================================================
// 6. GPS Nearby Stops (Merged by Same Station Name) & Live ETAs
// ============================================================
export async function findNearbyStops(
  lat: number,
  lng: number,
  radiusMeters = 450,
  allRoutes: UnifiedRoute[] = []
): Promise<NearbyStopItem[]> {
  const [stopsMap, routeStops] = await Promise.all([
    ensureKmbStopsLoaded(),
    ensureKmbRouteStopsLoaded(),
  ]);
  await ensureCtbStopCacheLoaded();

  const routeLookup = new Map<string, UnifiedRoute>();
  for (const r of allRoutes) {
    routeLookup.set(r.id, r);
  }

  // Find nearby KMB/LWB stops (fetch up to 48 bays so multi-bay termini merge completely)
  const nearKmb: { raw: KmbStopRaw; dist: number }[] = [];
  for (const s of stopsMap.values()) {
    const sLat = parseFloat(s.lat);
    const sLng = parseFloat(s.long);
    if (Number.isNaN(sLat) || Number.isNaN(sLng)) continue;
    if (Math.abs(sLat - lat) > 0.012 || Math.abs(sLng - lng) > 0.012) continue;
    const d = haversineMeters(lat, lng, sLat, sLng);
    if (d <= radiusMeters) {
      nearKmb.push({ raw: s, dist: d });
    }
  }

  nearKmb.sort((a, b) => a.dist - b.dist);
  const topKmb = nearKmb.slice(0, 48);
  const topKmbIds = new Set(topKmb.map((x) => x.raw.stop));

  // Track max seq per route so we can hide alighting-only terminus stops when departing route exists
  const maxSeqByRoute = new Map<string, number>();
  for (const rs of routeStops) {
    const rk = `KMB|${rs.route}|${rs.bound}|${rs.service_type}`;
    const sq = parseInt(rs.seq, 10);
    const prev = maxSeqByRoute.get(rk) || 0;
    if (sq > prev) maxSeqByRoute.set(rk, sq);
  }

  // Map routes serving each nearby KMB bay
  const stopRoutesMap = new Map<
    string,
    (NearbyStopItem['routes'][number] & { isLastStop: boolean })[]
  >();
  for (const rs of routeStops) {
    if (!topKmbIds.has(rs.stop)) continue;
    const key = `KMB|${rs.route}|${rs.bound}|${rs.service_type}`;
    const meta = routeLookup.get(key);
    const sq = parseInt(rs.seq, 10);
    const isLastStop = sq > 1 && sq === (maxSeqByRoute.get(key) || 0);
    const list = stopRoutesMap.get(rs.stop) || [];
    if (
      !list.some(
        (x) =>
          x.route === rs.route &&
          x.bound === rs.bound &&
          x.serviceType === rs.service_type
      )
    ) {
      list.push({
        route: rs.route,
        bound: rs.bound,
        serviceType: rs.service_type,
        destTc: meta?.destTc || '',
        origTc: meta?.origTc || '',
        co: meta?.co || detectKmbCompany(rs.route),
        isJoint: meta?.isJoint,
        stopId: rs.stop,
        isLastStop,
      });
      stopRoutesMap.set(rs.stop, list);
    }
  }

  // Group & merge bays sharing the same station name within 250m of each other!
  const mergedGroups: {
    normKey: string;
    item: NearbyStopItem;
    rawRoutes: (NearbyStopItem['routes'][number] & { isLastStop: boolean })[];
  }[] = [];

  for (const { raw, dist } of topKmb) {
    const sLat = parseFloat(raw.lat);
    const sLng = parseFloat(raw.long);
    const normKey = normalizeNearbyStationKey(raw.name_tc);
    const bayRoutes = stopRoutesMap.get(raw.stop) || [];

    const existing = mergedGroups.find(
      (g) =>
        g.normKey === normKey &&
        haversineMeters(g.item.lat, g.item.lng, sLat, sLng) <= 250
    );

    if (existing) {
      if (!existing.item.stopIds.includes(raw.stop)) {
        existing.item.stopIds.push(raw.stop);
      }
      if (Math.round(dist) < existing.item.distanceMeters) {
        existing.item.distanceMeters = Math.round(dist);
      }
      for (const rt of bayRoutes) {
        if (
          !existing.rawRoutes.some(
            (x) =>
              x.route === rt.route &&
              x.bound === rt.bound &&
              x.serviceType === rt.serviceType
          )
        ) {
          existing.rawRoutes.push(rt);
        }
      }
    } else {
      mergedGroups.push({
        normKey,
        item: {
          stopId: raw.stop,
          stopIds: [raw.stop],
          co: bayRoutes[0]?.co === 'LWB' ? 'LWB' : 'KMB',
          nameTc: cleanDisplayStopName(raw.name_tc),
          nameEn: raw.name_en,
          lat: sLat,
          lng: sLng,
          distanceMeters: Math.round(dist),
          routes: [],
        },
        rawRoutes: [...bayRoutes],
      });
    }
  }

  const results: NearbyStopItem[] = mergedGroups.map(({ item, rawRoutes }) => {
    // Filter out alighting-only last stops if the same route also boards here (e.g. terminus!)
    const boardingSet = new Set(
      rawRoutes.filter((r) => !r.isLastStop).map((r) => r.route)
    );
    const filtered = rawRoutes.filter(
      (r) => !(r.isLastStop && boardingSet.has(r.route))
    );

    // Deduplicate identical (route + bound + origTc + destTc) variants (e.g. 170 serviceType 1 & 2)
    const dedupMap = new Map<
      string,
      NearbyStopItem['routes'][number] & { isLastStop: boolean }
    >();
    for (const r of filtered) {
      const dedupKey = `${r.route}|${r.bound}|${r.origTc}|${r.destTc}`;
      const existing = dedupMap.get(dedupKey);
      if (
        !existing ||
        (r.serviceType === '1' && existing.serviceType !== '1')
      ) {
        dedupMap.set(dedupKey, r);
      }
    }

    const cleaned = Array.from(dedupMap.values())
      .map(({ isLastStop: _omit, ...rest }) => rest)
      .sort((a, b) => compareRouteNumbers(a.route, b.route));

    return {
      ...item,
      routes: cleaned,
    };
  });

  // Also include any cached CTB stops within radius
  for (const cs of ctbStopCache.values()) {
    const d = haversineMeters(lat, lng, cs.lat, cs.lng);
    if (d <= radiusMeters) {
      results.push({
        stopId: cs.stopId,
        stopIds: [cs.stopId],
        co: 'CTB',
        nameTc: cleanDisplayStopName(cs.nameTc),
        nameEn: cs.nameEn,
        lat: cs.lat,
        lng: cs.lng,
        distanceMeters: Math.round(d),
        routes: [],
      });
    }
  }

  results.sort((a, b) => a.distanceMeters - b.distanceMeters);
  return results;
}

export async function fetchKmbStopAllEtas(
  stopId: string
): Promise<Map<string, EtaEntry[]>> {
  const json = await fetchJson<{ data: KmbEtaRaw[] }>(
    `${KMB_BASE}/stop-eta/${encodeURIComponent(stopId)}`,
    12000
  );
  const grouped = new Map<string, EtaEntry[]>();
  for (const row of json.data || []) {
    const mins = computeEtaMinutes(row.eta);
    if (mins === null && !row.rmk_tc) continue;
    const key = `${row.route}|${row.dir}|${row.service_type}`;
    const arr = grouped.get(key) || [];
    arr.push({
      co: detectKmbCompany(row.route),
      etaIso: row.eta,
      minutes: mins,
      remarkTc: row.rmk_tc || '',
      remarkEn: row.rmk_en || '',
      destTc: row.dest_tc,
      seq: row.seq,
    });
    grouped.set(key, arr);
  }
  for (const [k, arr] of grouped) {
    grouped.set(k, arr.sort(sortEtaEntries));
  }
  return grouped;
}

/**
 * Fetch live ETAs across ALL merged bay stopIds of a station in parallel,
 * returning a merged map keyed by `route|bound` (combining all service types so
 * deduplicated routes like 170 never miss ETAs, and preserving remark-only entries!).
 */
export async function fetchKmbMergedStopsEtas(
  stopIds: string[]
): Promise<Map<string, { stopId: string; etas: EtaEntry[] }>> {
  const uniqueIds = Array.from(new Set(stopIds));
  const perBay = await Promise.all(
    uniqueIds.map(async (id) => ({
      stopId: id,
      map: await fetchKmbStopAllEtas(id).catch(() => new Map<string, EtaEntry[]>()),
    }))
  );

  const merged = new Map<string, { stopId: string; etas: EtaEntry[] }>();
  for (const { stopId, map } of perBay) {
    for (const [fullKey, etas] of map.entries()) {
      const [routeNum, dir] = fullKey.split('|');
      const dirKey = `${routeNum}|${dir}`;
      const timed = etas.filter((e) => e.minutes !== null);
      const effective = timed.length > 0 ? timed : etas;
      if (effective.length === 0) continue;

      const existing = merged.get(dirKey);
      if (!existing) {
        merged.set(dirKey, { stopId, etas: effective });
      } else {
        const curTimed = existing.etas.filter((e) => e.minutes !== null);
        if (timed.length > 0 && curTimed.length === 0) {
          merged.set(dirKey, { stopId, etas: timed });
        } else if (timed.length > 0 && curTimed.length > 0) {
          // Deduplicate identical etaIso timestamps across service types 1 & 2
          const byIso = new Map<string, EtaEntry>();
          for (const e of [...curTimed, ...timed]) {
            const k = `${e.co}|${e.etaIso || e.minutes}`;
            if (!byIso.has(k)) byIso.set(k, e);
          }
          const combined = Array.from(byIso.values()).sort(sortEtaEntries);
          const soonestNew = timed[0]?.minutes ?? 999;
          const soonestCur = curTimed[0]?.minutes ?? 999;
          merged.set(dirKey, {
            stopId: soonestNew < soonestCur ? stopId : existing.stopId,
            etas: combined,
          });
        }
      }
    }
  }

  const sortedEntries = Array.from(merged.entries()).sort(([kA], [kB]) =>
    compareRouteNumbers(kA.split('|')[0], kB.split('|')[0])
  );
  return new Map(sortedEntries);
}

/**
 * Resolve & cache paired Citybus stop ID + direction for a joint route at a nearby stop,
 * then fetch live Citybus ETA so joint routes (like 103) show Citybus buses right inside NearbyView!
 */
export async function fetchJointCtbEtaAtNearbyStop(params: {
  route: string;
  kmbBound: BoundDir;
  destTc: string;
  stopLat: number;
  stopLng: number;
  stopNameTc: string;
}): Promise<EtaEntry[]> {
  const pairCacheKey = `nearby_ctb_pair_${params.route}_${params.kmbBound}_${normalizeStopName(params.stopNameTc)}`;
  let pair = (
    await cacheGet<{ ctbStopId: string; ctbDir: BoundDir } | null>(pairCacheKey)
  )?.value;

  if (pair === undefined) {
    pair = null;
    try {
      const [outRes, inRes] = await Promise.all([
        fetchJson<{ data: { seq: number; stop: string }[] }>(
          `${CTB_BASE}/route-stop/CTB/${encodeURIComponent(params.route)}/outbound`,
          12000
        ).catch(() => ({ data: [] })),
        fetchJson<{ data: { seq: number; stop: string }[] }>(
          `${CTB_BASE}/route-stop/CTB/${encodeURIComponent(params.route)}/inbound`,
          12000
        ).catch(() => ({ data: [] })),
      ]);

      // Check CTB route info to align direction with KMB's destTc
      const destNorm = normalizeStopName(params.destTc);
      const outIds = (outRes.data || []).sort((a, b) => a.seq - b.seq).map((r) => r.stop);
      const inIds = (inRes.data || []).sort((a, b) => a.seq - b.seq).map((r) => r.stop);
      const lastProbeIds = [outIds[outIds.length - 1], inIds[inIds.length - 1]].filter(
        Boolean
      ) as string[];
      const lastMeta = await fetchCtbStopsBatch(lastProbeIds);

      let candidateDirs: { dir: BoundDir; ids: string[] }[] = [
        { dir: 'O', ids: outIds },
        { dir: 'I', ids: inIds },
      ];
      if (destNorm.length >= 2) {
        const outLast = lastMeta.get(outIds[outIds.length - 1]);
        const inLast = lastMeta.get(inIds[inIds.length - 1]);
        const outMatch =
          outLast &&
          (normalizeStopName(outLast.nameTc).includes(destNorm.slice(0, 2)) ||
            destNorm.includes(normalizeStopName(outLast.nameTc).slice(0, 2)));
        const inMatch =
          inLast &&
          (normalizeStopName(inLast.nameTc).includes(destNorm.slice(0, 2)) ||
            destNorm.includes(normalizeStopName(inLast.nameTc).slice(0, 2)));
        if (outMatch && !inMatch) candidateDirs = [{ dir: 'O', ids: outIds }];
        else if (inMatch && !outMatch) candidateDirs = [{ dir: 'I', ids: inIds }];
      }

      const targetName = normalizeStopName(params.stopNameTc);
      let bestDist = 280;
      for (const { dir, ids } of candidateDirs) {
        if (ids.length === 0) continue;
        const metaMap = await fetchCtbStopsBatch(ids);
        for (const id of ids) {
          const m = metaMap.get(id);
          if (!m) continue;
          const dist = haversineMeters(params.stopLat, params.stopLng, m.lat, m.lng);
          const mNorm = normalizeStopName(m.nameTc);
          const nameHit =
            targetName.length >= 2 &&
            mNorm.length >= 2 &&
            (mNorm === targetName || mNorm.includes(targetName) || targetName.includes(mNorm));
          const eff = nameHit && dist < 450 ? dist * 0.35 : dist;
          if (eff < bestDist) {
            bestDist = eff;
            pair = { ctbStopId: m.stopId, ctbDir: dir };
          }
        }
      }
    } catch {
      pair = null;
    }
    await cacheSet(pairCacheKey, pair, TTL_7D);
  }

  if (!pair) return [];
  const ctbEtas = await fetchCtbStopEta(
    pair.ctbStopId,
    params.route,
    pair.ctbDir
  ).catch(() => []);
  return ctbEtas.filter((e) => e.minutes !== null);
}

export const HK_PRESET_LOCATIONS = [
  { name: '旺角（彌敦道）', lat: 22.3193, lng: 114.1694 },
  { name: '尖沙咀（天星碼頭）', lat: 22.2938, lng: 114.1688 },
  { name: '中環（交易廣場）', lat: 22.2836, lng: 114.1581 },
  { name: '銅鑼灣（崇光百貨）', lat: 22.2803, lng: 114.1849 },
  { name: '沙田市中心', lat: 22.3821, lng: 114.1879 },
  { name: '屯門市中心', lat: 22.3917, lng: 113.9765 },
  { name: '荃灣（如心廣場）', lat: 22.3688, lng: 114.1133 },
  { name: '觀塘（創紀之城）', lat: 22.3125, lng: 114.2255 },
];
