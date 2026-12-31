import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, '../public/hk-fares.json');
const SOURCE_URL = 'https://hkbus.github.io/hk-bus-crawling/routeFareList.min.json';

async function main() {
  console.log('Fetching latest HK official fare & timetable index...');
  const res = await fetch(SOURCE_URL);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const raw = await res.json();

  const routes = [];
  const jointSet = new Set();

  for (const [k, v] of Object.entries(raw.routeList || {})) {
    const cos = v.co || [];
    if (!cos.some((c) => c === 'kmb' || c === 'lwb' || c === 'ctb' || c === 'gmb')) {
      continue;
    }
    const parts = k.split('+');
    const routeNum = v.route || parts[0] || '';
    if (!routeNum) continue;

    if (cos.includes('kmb') && cos.includes('ctb')) {
      jointSet.add(routeNum.toUpperCase());
    }

    routes.push([
      routeNum,
      cos,
      v.bound || {},
      String(v.serviceType || parts[1] || '1'),
      v.gtfsId || '',
      v.dest?.zh || '',
      v.fares || null,
      v.faresHoliday || null,
      v.freq || null,
      v.jt || null,
    ]);
  }

  const output = {
    v: 1,
    u: Date.now(),
    h: raw.holidays || [],
    d: raw.serviceDayMap || {},
    j: Array.from(jointSet).sort(),
    r: routes,
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  const json = JSON.stringify(output);
  fs.writeFileSync(OUT_PATH, json, 'utf8');
  console.log(
    `Saved ${OUT_PATH}: ${routes.length} routes, ${jointSet.size} true joint KMB+CTB routes (${Math.round(json.length / 1024)} KB)`
  );
}

main().catch((err) => {
  console.error('Failed to update hk-fares.json:', err.message);
  process.exit(1);
});
