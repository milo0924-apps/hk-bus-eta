import type { UnifiedRoute } from '../types/transit';

const LOCAL_FARES_URL = '/hk-fares.json';
const FALLBACK_REMOTE_URL =
  'https://hkbus.github.io/hk-bus-crawling/routeFareList.min.json';

/**
 * Compact tuple format stored in /hk-fares.json:
 * [route, co[], boundMap, serviceType, gtfsId, destZh, fares, faresHoliday, freq, jt]
 */
type CompactRouteTuple = [
  string,
  string[],
  Record<string, string>,
  string,
  string,
  string,
  string[] | null,
  string[] | null,
  Record<string, Record<string, [string, string] | null>> | null,
  string | null,
];

interface SlimRouteRecord {
  r: string;
  co: string[];
  b: Record<string, string>;
  st: string;
  gtfsId: string;
  destZh: string;
  fares: string[] | null;
  faresHoliday: string[] | null;
  freq: Record<string, Record<string, [string, string] | null>> | null;
  jt: string | null;
}

interface SlimFareDataset {
  holidays: string[];
  serviceDayMap: Record<string, string[]>;
  jointRoutes: Set<string>;
  routes: SlimRouteRecord[];
}

export interface TimetableSlot {
  start: string;
  end: string | null;
  headwayMin: number | null;
}

export interface TimetableDayGroup {
  dayCode: string;
  label: string;
  isToday: boolean;
  firstBus: string;
  lastBus: string;
  slots: TimetableSlot[];
}

export type ServiceStatus =
  | 'in_service'
  | 'before_first'
  | 'after_last'
  | 'no_service_today'
  | 'unknown';

export interface RouteFareSchedule {
  fullFare: string | null;
  stopFares: string[];
  isHolidayFare: boolean;
  journeyTimeMin: number | null;
  todayFirstBus: string | null;
  todayLastBus: string | null;
  serviceStatus: ServiceStatus;
  serviceStatusMessage: string;
  timetableGroups: TimetableDayGroup[];
}

let datasetPromise: Promise<SlimFareDataset | null> | null = null;
let routeIndex: Map<string, SlimRouteRecord[]> | null = null;

function buildIndex(ds: SlimFareDataset): Map<string, SlimRouteRecord[]> {
  const map = new Map<string, SlimRouteRecord[]>();
  for (const rec of ds.routes) {
    const key = rec.r.toUpperCase();
    const list = map.get(key) || [];
    list.push(rec);
    map.set(key, list);
  }
  return map;
}

function parseBundledCompact(raw: {
  h?: string[];
  d?: Record<string, string[]>;
  j?: string[];
  r?: CompactRouteTuple[];
}): SlimFareDataset {
  const routes: SlimRouteRecord[] = (raw.r || []).map((t) => ({
    r: t[0],
    co: t[1],
    b: t[2],
    st: t[3],
    gtfsId: t[4],
    destZh: t[5],
    fares: t[6],
    faresHoliday: t[7],
    freq: t[8],
    jt: t[9],
  }));
  return {
    holidays: raw.h || [],
    serviceDayMap: raw.d || {},
    jointRoutes: new Set((raw.j || []).map((x) => x.toUpperCase())),
    routes,
  };
}

export async function ensureFareDatasetLoaded(): Promise<SlimFareDataset | null> {
  if (datasetPromise) return datasetPromise;

  datasetPromise = (async () => {
    // 1. Primary: Instant bundled local asset (/hk-fares.json inside APK & Vercel CDN)
    try {
      const res = await fetch(LOCAL_FARES_URL);
      if (res.ok) {
        const raw = await res.json();
        const ds = parseBundledCompact(raw);
        routeIndex = buildIndex(ds);
        return ds;
      }
    } catch {
      // Fall through to remote fallback (e.g., Node SSR test context)
    }

    // 2. Fallback: Remote HK open data
    try {
      const res = await fetch(FALLBACK_REMOTE_URL);
      if (!res.ok) return null;
      const raw = (await res.json()) as {
        holidays?: string[];
        serviceDayMap?: Record<string, string[]>;
        routeList?: Record<
          string,
          {
            route?: string;
            co?: string[];
            bound?: Record<string, string>;
            serviceType?: string;
            gtfsId?: string;
            dest?: { zh?: string };
            fares?: string[] | null;
            faresHoliday?: string[] | null;
            freq?: Record<string, Record<string, [string, string] | null>> | null;
            jt?: string | null;
          }
        >;
      };
      const routes: SlimRouteRecord[] = [];
      const jointRoutes = new Set<string>();
      for (const [k, v] of Object.entries(raw.routeList || {})) {
        const cos = v.co || [];
        if (!cos.some((c) => c === 'kmb' || c === 'lwb' || c === 'ctb' || c === 'gmb')) {
          continue;
        }
        const parts = k.split('+');
        const routeNum = v.route || parts[0] || '';
        if (!routeNum) continue;
        if (cos.includes('kmb') && cos.includes('ctb')) {
          jointRoutes.add(routeNum.toUpperCase());
        }
        routes.push({
          r: routeNum,
          co: cos,
          b: v.bound || {},
          st: String(v.serviceType || parts[1] || '1'),
          gtfsId: v.gtfsId || '',
          destZh: v.dest?.zh || '',
          fares: v.fares || null,
          faresHoliday: v.faresHoliday || null,
          freq: v.freq || null,
          jt: v.jt || null,
        });
      }
      const ds: SlimFareDataset = {
        holidays: raw.holidays || [],
        serviceDayMap: raw.serviceDayMap || {},
        jointRoutes,
        routes,
      };
      routeIndex = buildIndex(ds);
      return ds;
    } catch {
      datasetPromise = null;
      return null;
    }
  })();

  return datasetPromise;
}

export async function getTrueJointRoutesSet(): Promise<Set<string>> {
  const ds = await ensureFareDatasetLoaded();
  return ds?.jointRoutes ?? new Set<string>();
}

function getHongKongNow(): {
  dayIdx: number;
  yyyymmdd: string;
  minutesSinceMidnight: number;
} {
  const now = new Date();
  const hkMs = now.getTime() + (now.getTimezoneOffset() + 480) * 60000;
  const hk = new Date(hkMs);
  const y = hk.getFullYear();
  const m = String(hk.getMonth() + 1).padStart(2, '0');
  const d = String(hk.getDate()).padStart(2, '0');
  return {
    dayIdx: hk.getDay(),
    yyyymmdd: `${y}${m}${d}`,
    minutesSinceMidnight: hk.getHours() * 60 + hk.getMinutes(),
  };
}

function parseHhmmToMinutes(hhmm: string): number {
  const clean = hhmm.trim();
  if (clean.length < 4) return 0;
  const h = parseInt(clean.slice(0, 2), 10) || 0;
  const m = parseInt(clean.slice(2, 4), 10) || 0;
  return h * 60 + m;
}

function formatHhmm(hhmm: string): string {
  const clean = hhmm.trim();
  if (clean.length < 4) return clean;
  let h = parseInt(clean.slice(0, 2), 10) || 0;
  const m = clean.slice(2, 4);
  if (h >= 24) h -= 24;
  return `${String(h).padStart(2, '0')}:${m}`;
}

function formatDayMaskLabel(mask: string[] | undefined): string {
  if (!mask || mask.length !== 7) return '指定日子';
  const [sun, mon, tue, wed, thu, fri, sat] = mask.map((x) => x === '1');
  const allWeekdays = mon && tue && wed && thu && fri;
  if (allWeekdays && sat && sun) return '每日';
  if (allWeekdays && sat && !sun) return '星期一至六';
  if (allWeekdays && !sat && !sun) return '星期一至五';
  if (!allWeekdays && sat && !sun && !mon && !tue && !wed && !thu && !fri)
    return '星期六';
  if (!allWeekdays && !sat && sun && !mon && !tue && !wed && !thu && !fri)
    return '星期日及公眾假期';
  if (!allWeekdays && sat && sun && !mon && !tue && !wed && !thu && !fri)
    return '星期六、日及公眾假期';

  const names = ['日', '一', '二', '三', '四', '五', '六'];
  const active = names.filter((_, i) => mask[i] === '1');
  return active.length > 0 ? `星期${active.join('、')}` : '指定日子';
}

function normZh(s: string): string {
  return s.replace(/[\s()（）\-·]/g, '');
}

function matchSlimRecord(
  route: UnifiedRoute,
  candidates: SlimRouteRecord[],
  gmbRouteId?: number,
  gmbRouteSeq?: number,
  activeDestTc?: string
): SlimRouteRecord | null {
  if (candidates.length === 0) return null;

  if (route.co === 'GMB') {
    const byGtfs = gmbRouteId
      ? candidates.filter((c) => c.gtfsId === String(gmbRouteId))
      : [];
    const pool =
      byGtfs.length > 0 ? byGtfs : candidates.filter((c) => c.co.includes('gmb'));
    if (pool.length === 0) return null;
    if (activeDestTc) {
      const target = normZh(activeDestTc);
      const destHit = pool.find(
        (c) => normZh(c.destZh) === target || normZh(c.destZh).includes(target)
      );
      if (destHit) return destHit;
    }
    const wantBound = gmbRouteSeq === 2 ? 'I' : 'O';
    return pool.find((c) => c.b.gmb === wantBound) || pool[0];
  }

  const coKey = route.co === 'CTB' ? 'ctb' : 'kmb';
  const sameCo = candidates.filter((c) => c.co.includes(coKey));
  if (sameCo.length === 0) return null;

  const exact = sameCo.find(
    (c) => c.b[coKey] === route.bound && c.st === route.serviceType
  );
  if (exact) return exact;

  const targetDest = normZh(activeDestTc || route.destTc);
  const byDest = sameCo.find(
    (c) =>
      normZh(c.destZh) === targetDest ||
      normZh(c.destZh).includes(targetDest) ||
      targetDest.includes(normZh(c.destZh))
  );
  if (byDest) return byDest;

  return sameCo.find((c) => c.b[coKey] === route.bound) || sameCo[0];
}

export async function getRouteFareAndSchedule(
  route: UnifiedRoute,
  options?: {
    gmbRouteId?: number;
    gmbRouteSeq?: number;
    activeDestTc?: string;
  }
): Promise<RouteFareSchedule | null> {
  const ds = await ensureFareDatasetLoaded();
  if (!ds || !routeIndex) return null;

  const candidates = routeIndex.get(route.route.toUpperCase()) || [];
  const rec = matchSlimRecord(
    route,
    candidates,
    options?.gmbRouteId ?? route.gmbRouteId,
    options?.gmbRouteSeq ?? route.gmbRouteSeq,
    options?.activeDestTc
  );
  if (!rec) return null;

  const hkNow = getHongKongNow();
  const isHoliday = ds.holidays.includes(hkNow.yyyymmdd);
  const effectiveDayIdx = isHoliday ? 0 : hkNow.dayIdx;

  const useHolidayFare =
    (isHoliday || hkNow.dayIdx === 0) &&
    Array.isArray(rec.faresHoliday) &&
    rec.faresHoliday.length > 0;
  const rawFares = (useHolidayFare ? rec.faresHoliday : rec.fares) || [];
  const stopFares = rawFares.map((f) => (f ? String(f) : ''));
  const fullFare = stopFares.find((f) => f && f !== '0') || stopFares[0] || null;

  const timetableGroups: TimetableDayGroup[] = [];
  let todayMinStart = Number.POSITIVE_INFINITY;
  let todayMaxEnd = Number.NEGATIVE_INFINITY;
  let todayFirstStr: string | null = null;
  let todayLastStr: string | null = null;
  let hasTodayGroup = false;

  if (rec.freq) {
    for (const [dayCode, slotMap] of Object.entries(rec.freq)) {
      const mask = ds.serviceDayMap[dayCode];
      const isToday = Boolean(mask && mask[effectiveDayIdx] === '1');

      const entries = Object.entries(slotMap || {}).sort(
        ([a], [b]) => parseHhmmToMinutes(a) - parseHhmmToMinutes(b)
      );
      if (entries.length === 0) continue;

      const slots: TimetableSlot[] = [];
      let groupFirstMin = Number.POSITIVE_INFINITY;
      let groupLastMin = Number.NEGATIVE_INFINITY;
      let groupFirstStr = '';
      let groupLastStr = '';

      for (const [startHhmm, val] of entries) {
        const sMin = parseHhmmToMinutes(startHhmm);
        const endHhmm = val?.[0] || null;
        const headSec = val?.[1] ? parseInt(val[1], 10) : null;
        let eMin = endHhmm ? parseHhmmToMinutes(endHhmm) : sMin;
        if (endHhmm && eMin < sMin) {
          eMin += 1440;
        }
        if (sMin < groupFirstMin) {
          groupFirstMin = sMin;
          groupFirstStr = formatHhmm(startHhmm);
        }
        if (eMin > groupLastMin) {
          groupLastMin = eMin;
          groupLastStr = formatHhmm(endHhmm || startHhmm);
        }
        slots.push({
          start: formatHhmm(startHhmm),
          end: endHhmm ? formatHhmm(endHhmm) : null,
          headwayMin: headSec && headSec > 0 ? Math.round(headSec / 60) : null,
        });
      }

      if (isToday) {
        hasTodayGroup = true;
        if (groupFirstMin < todayMinStart) {
          todayMinStart = groupFirstMin;
          todayFirstStr = groupFirstStr;
        }
        if (groupLastMin > todayMaxEnd) {
          todayMaxEnd = groupLastMin;
          todayLastStr = groupLastStr;
        }
      }

      timetableGroups.push({
        dayCode,
        label: formatDayMaskLabel(mask),
        isToday,
        firstBus: groupFirstStr,
        lastBus: groupLastStr,
        slots,
      });
    }
  }

  timetableGroups.sort((a, b) => (a.isToday === b.isToday ? 0 : a.isToday ? -1 : 1));

  let serviceStatus: ServiceStatus = 'unknown';
  let serviceStatusMessage = '';

  if (timetableGroups.length > 0) {
    if (!hasTodayGroup) {
      serviceStatus = 'no_service_today';
      serviceStatusMessage = '今日不設服務（此路線只於指定日子行駛）';
    } else {
      const nowMin = hkNow.minutesSinceMidnight;
      const inRegularWindow = nowMin >= todayMinStart && nowMin <= todayMaxEnd + 15;
      const inAfterMidnightWindow =
        todayMaxEnd >= 1440 && nowMin + 1440 <= todayMaxEnd + 15;

      if (inRegularWindow || inAfterMidnightWindow) {
        serviceStatus = 'in_service';
        serviceStatusMessage = `服務中 · 首班 ${todayFirstStr} · 尾班 ${todayLastStr}`;
      } else if (nowMin < todayMinStart) {
        serviceStatus = 'before_first';
        serviceStatusMessage = `尚未開出首班車（今日首班車 ${todayFirstStr}）`;
      } else {
        serviceStatus = 'after_last';
        serviceStatusMessage = `已過今日尾班車時間（尾班車 ${todayLastStr}），現時已無班次`;
      }
    }
  }

  return {
    fullFare,
    stopFares,
    isHolidayFare: useHolidayFare,
    journeyTimeMin: rec.jt ? parseInt(rec.jt, 10) || null : null,
    todayFirstBus: todayFirstStr,
    todayLastBus: todayLastStr,
    serviceStatus,
    serviceStatusMessage,
    timetableGroups,
  };
}
