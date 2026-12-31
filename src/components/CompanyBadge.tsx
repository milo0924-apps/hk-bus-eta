import type { BusCompany, EtaEntry, GmbRegion } from '../types/transit';

export function getCompanyLabel(co: BusCompany): string {
  switch (co) {
    case 'KMB':
      return '九巴';
    case 'LWB':
      return '龍運';
    case 'CTB':
      return '城巴';
    case 'GMB':
      return '小巴';
  }
}

export function getGmbRegionLabel(region?: GmbRegion): string {
  switch (region) {
    case 'HKI':
      return '港島';
    case 'KLN':
      return '九龍';
    case 'NT':
      return '新界';
    default:
      return '';
  }
}

export function CompanyBadge({
  co,
  isJoint,
  gmbRegion,
  compact = false,
}: {
  co: BusCompany;
  isJoint?: boolean;
  gmbRegion?: GmbRegion;
  compact?: boolean;
}) {
  const sizeCls = compact
    ? 'text-[10px] px-1.5 py-0.5 leading-none'
    : 'text-[11px] px-2 py-0.5 leading-tight';

  if (isJoint && (co === 'KMB' || co === 'CTB')) {
    return (
      <span className="inline-flex items-center gap-1">
        <span
          className={`inline-flex items-center rounded font-bold tracking-wide bg-red-600 text-white ${sizeCls}`}
        >
          九巴
        </span>
        <span
          className={`inline-flex items-center rounded font-bold tracking-wide bg-amber-400 text-slate-950 ${sizeCls}`}
        >
          城巴
        </span>
        {!compact && (
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 font-medium dark:text-indigo-300 text-indigo-700">
            聯營
          </span>
        )}
      </span>
    );
  }

  const colorMap: Record<BusCompany, string> = {
    KMB: 'bg-red-600 text-white',
    LWB: 'bg-orange-500 text-white',
    CTB: 'bg-amber-400 text-slate-950',
    GMB: 'bg-emerald-600 text-white',
  };

  return (
    <span className="inline-flex items-center gap-1">
      <span
        className={`inline-flex items-center rounded font-bold tracking-wide ${colorMap[co]} ${sizeCls}`}
      >
        {getCompanyLabel(co)}
      </span>
      {co === 'GMB' && gmbRegion && (
        <span
          className={`inline-flex items-center rounded font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 ${sizeCls}`}
        >
          {getGmbRegionLabel(gmbRegion)}
        </span>
      )}
    </span>
  );
}

export function formatClockTime(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('zh-HK', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function EtaRow({
  entry,
  showCompany,
  showRemarks,
  primary = false,
}: {
  entry: EtaEntry;
  showCompany?: boolean;
  showRemarks?: boolean;
  primary?: boolean;
}) {
  const isArriving = entry.minutes !== null && entry.minutes <= 1;
  const clock = formatClockTime(entry.etaIso);

  return (
    <div
      className={`flex items-center justify-between gap-2 ${
        primary ? 'py-1' : 'py-0.5'
      }`}
    >
      <div className="flex items-center gap-2 min-w-0">
        {entry.minutes !== null ? (
          <div className="flex items-baseline gap-1.5 tabular-nums">
            {isArriving ? (
              <span
                className={`inline-flex items-center gap-1.5 font-extrabold text-emerald-600 dark:text-emerald-400 ${
                  primary ? 'text-lg' : 'text-sm'
                }`}
              >
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                </span>
                即將抵達
              </span>
            ) : (
              <>
                <span
                  className={`font-extrabold ${
                    primary
                      ? 'text-xl text-amber-600 dark:text-amber-400'
                      : 'text-sm text-slate-800 dark:text-slate-200'
                  }`}
                >
                  {entry.minutes}
                </span>
                <span
                  className={`font-medium ${
                    primary
                      ? 'text-xs text-slate-500 dark:text-slate-400'
                      : 'text-xs text-slate-500 dark:text-slate-400'
                  }`}
                >
                  分鐘
                </span>
              </>
            )}
            {clock && (
              <span className="text-xs text-slate-400 dark:text-slate-500 font-mono">
                {clock}
              </span>
            )}
          </div>
        ) : (
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {entry.remarkTc || '暫無班次資料'}
          </span>
        )}
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {showRemarks && entry.minutes !== null && entry.remarkTc && (
          <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 max-w-[110px] truncate">
            {entry.remarkTc}
          </span>
        )}
        {showCompany && <CompanyBadge co={entry.co} compact />}
      </div>
    </div>
  );
}
