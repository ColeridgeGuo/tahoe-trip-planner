// Opens the page in a real browser and walks every tab of every destination, in both languages, on a quiet
// day and in a storm, failing on any script error or empty tab. The unit tests cover the decisions; this
// covers js/app.js, where one slip in a template leaves a blank page.
// Run: node test/ui/smoke.mjs   (needs Playwright with Chromium; CI installs it, see .github/workflows/test.yml)
// Nothing leaves the machine: the site's files are answered from disk, the data from fixtures built here, and
// every other request (map tiles, cameras, Caltrans) is refused.
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { DESTINATIONS } from '../../js/config.js';
import { makeData, chainRow } from '../helpers.mjs';
import { SNOW_MODELS, buildSnow, buildEns } from '../../js/snow.js';
import { seasonStart } from '../../js/season.js';
import { avyFile } from '../../js/avalanche.js';
import { GRID, gridFile } from '../../js/snowmap.js';
const dayKeyNow = () => new Date(Date.now() - 8 * 36e5).toISOString().slice(0, 10);

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = new URL('../../', import.meta.url);
const SITE = 'https://tahoe.test/';
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', webmanifest: 'application/manifest+json' };
const H = 36e5;
const TABS = ['verdict', 'roads', 'resort'];

// A data file as the fetch script writes it, starting at the current hour. `storm` fills in everything that
// only shows in bad weather: snow, chain control, a closure, an incident, an alert, signs, a thaw and rain.
function fixture(dest, storm) {
  const now = Date.now();
  const t0 = Math.floor(now / H) * H;
  const r = dest.route;
  const d = makeData({}, r);
  Object.assign(d, { generatedAt: now, t0 });
  for (const k of Object.keys(d.status)) d.status[k].at = now;
  for (const p of r.points) Object.assign(d.weather[p.id], { at: now, office: 'STO', updated: new Date(now).toISOString(), elevM: p.role === 'resort' ? 2600 : 1500, snowPast: new Array(72).fill(0), tempPast: new Array(72).fill(3), qpfPast: new Array(72).fill(0) });
  d.chain = d.chain.map((c, i) => ({ ...c, lat: r.points[3].lat + i * 0.01, lon: r.points[3].lon + i * 0.01, desc: '', at: 'now', elevFt: 6000 }));
  d.status.signs = { ok: true, at: now };
  d.signs = [{ hw: r.highway, dir: r.outboundDir, name: 'Test sign', place: 'Somewhere', lat: r.points[2].lat, lon: r.points[2].lon, pages: [['DO NOT DRINK', 'AND DRIVE']] }];
  d.status.snotel = { ok: true, at: now };
  d.snotel = { at: now, stations: (dest.resort.snotel || []).map((s) => ({ id: s.id, at: now, depth: 500, d24: 50, d48: 80, water24: 5, temp: -2 })) };
  d.cams = [{ name: 'Test cam', place: 'Somewhere', lat: r.points[3].lat, lon: r.points[3].lon, elevFt: 6000, img: 'https://cams.test/a.jpg', stream: '' }];
  if (dest.driveTimes === 'tomtom') {
    const pts = (n, step) => Array.from({ length: n }, (_, i) => ({ ms: t0 + H + i * step * H, sec: 13500 + (i % 5) * 300, noTrafficSec: 13000, stops: null, at: now }));
    const one = { sec: 13800, noTrafficSec: 13000, historicSec: 13500, km: 335, legs: [], stops: null };
    d.drive = { at: now, out: one, back: one, hourlyAt: now, hourly: { out: pts(24, 1), back: pts(24, 1) }, longAt: now, long: { out: pts(70, 2).map((x) => ({ ...x, ms: x.ms + 24 * H })), back: pts(70, 2).map((x) => ({ ...x, ms: x.ms + 24 * H })) } };
    d.status.drive = { ok: true, at: now };
    d.tomtom = { day: '2026-11-29', n: 70, month: '2026-11', monthN: 16500, from: '2026-11-18', quota: 20000 };
  }
  if (!storm) return d;
  for (const id of r.mountainPoints) {
    const w = d.weather[id];
    for (let i = 0; i < 168; i++) { w.temp[i] = i % 24 < 12 ? -4 : 3; w.snow[i] = i < 30 ? 8 : i > 100 && i < 110 ? 60 : 0; w.qpf[i] = i < 30 ? 1 : i > 60 && i < 66 ? 2 : 0; w.gust[i] = 90; }
  }
  for (const id of [dest.resort.summitPoint, dest.resort.basePoint]) { const w = d.weather[id]; for (let i = 0; i < 168; i++) { w.qpf[i] = 1; w.snow[i] = i < 48 ? 10 : 0; w.snowLevel[i] = i < 48 ? 1000 : i < 96 ? 2000 : 3500; w.gust[i] = 100; } }
  d.weather[dest.resort.basePoint].elevM = 1900;
  d.chain = [...d.chain, { ...chainRow(2, r.outboundDir, r.highway), lat: r.points[3].lat, lon: r.points[3].lon, desc: 'Chains required', at: 'now' }, { ...chainRow(-1, r.returnDir, r.highway), lat: r.points[4].lat, lon: r.points[4].lon, desc: 'Holding', at: 'now' }];
  d.closures = [{ hw: r.highway, from: 'A', to: 'B', place: 'P', lat: r.points[3].lat, lon: r.points[3].lon, endLat: r.points[4].lat, endLon: r.points[4].lon, dir: r.outboundDir, type: 'Full', work: 'Avalanche control', facility: 'Mainline', start: now - H, end: now + 5 * H, delayMin: 20, lanes: 2, total: 2, onSite: true }];
  d.incidents = [{ id: '1', time: now - 6e5, type: 'Traffic Collision', loc: 'Here', desc: 'There', hw: r.highway, dir: r.outboundDir, area: 'Area', lat: r.points[3].lat, lon: r.points[3].lon, details: ['One', 'Two'] }];
  d.alerts = [{ id: 'a', event: 'Winter Storm Warning', severity: 'Severe', headline: 'x', onset: now - H, ends: now + 30 * H, desc: 'x', url: 'https://forecast.weather.gov/' }, { id: 'b', event: 'Snow Squall Warning', severity: 'Severe', headline: 'x', onset: now, ends: now + 2 * H, desc: 'x', url: 'https://forecast.weather.gov/' }];
  d.signs.push({ hw: r.highway, dir: r.outboundDir, name: 'Chain sign', place: 'Up the hill', lat: r.points[3].lat, lon: r.points[3].lon, pages: [['CHAINS REQUIRED', '5 MILES AHEAD'], ['TRAFFIC HELD']] });
  fail(d, 'incidents', now - 2 * H);
  return d;
}
function fail(d, key, dataAt) { d.status[key] = { ok: false, error: 'HTTP 503', at: Date.now(), dataAt }; }

// data/snow.json as the fetch script writes it, from a made-up Open-Meteo answer: snow on some days, rain at
// the bottom, and the shorter models running out as they do.
function snowFile() {
  const now = Date.now();
  const t0 = Math.floor(now / 864e5) * 864e5;
  const n = 16 * 24;
  const place = () => {
    const hourly = { time: Array.from({ length: n }, (_, i) => (t0 + i * H) / 1000) };
    SNOW_MODELS.filter((m) => m.om).forEach((m, k) => {
      const len = [49, 265, n, n, 229, 169][k] ?? n;
      const arr = (f) => Array.from({ length: n }, (_, i) => (i < len ? f(i) : null));
      hourly[`temperature_2m_${m.om}`] = arr((i) => (i % 48 < 24 ? -6 : -1));
      hourly[`precipitation_${m.om}`] = arr((i) => (i % 72 < 20 ? 1 + k : 0));
      hourly[`freezing_level_height_${m.om}`] = arr(() => (k % 2 ? 2600 : null));
    });
    return { hourly };
  };
  // the ensemble: 20 members, each a little wetter than the last, a day shorter than the models
  const members = () => {
    const hourly = { time: Array.from({ length: n }, (_, i) => (t0 + i * H) / 1000) };
    for (let m = 0; m < 20; m++) {
      const tag = m ? `_member${String(m).padStart(2, '0')}` : '';
      hourly[`temperature_2m${tag}`] = Array.from({ length: n }, (_, i) => (i < 349 ? (i % 48 < 24 ? -6 : -1) : null));
      hourly[`precipitation${tag}`] = Array.from({ length: n }, (_, i) => (i < 349 ? (i % 72 < 20 ? m / 5 : 0) : null));
    }
    return { hourly };
  };
  return { ...buildSnow(DESTINATIONS.map(place), DESTINATIONS, {}, now), ens: buildEns(DESTINATIONS.map(members), DESTINATIONS, now), status: { ok: true, at: now } };
}

const past = () => ({ v: 1, rows: Array.from({ length: 60 }, (_, i) => ({ t: Math.floor(Date.now() / H) * H - (59 - i) * H, e: i > 40 ? 2 : 0, w: i % 7 ? 0 : null })) });

const browser = await chromium.launch();
const problems = [];
let views = 0;
// data/season.json as the fetch script writes it: every station of every resort, snow building since October.
function seasonFile() {
  const now = Date.now();
  const d0 = seasonStart(now), n = Math.round((now - Date.parse(d0)) / 864e5);
  const depth = Array.from({ length: n }, (_, i) => (i < 20 ? 0 : (i - 20) * 12 + (i % 5) * 30));
  const st = { d0, depth, swe: depth.map((v) => Math.round(v / 4)), med: depth.map((v) => Math.round(v / 3)) };
  return { at: now, stations: Object.fromEntries(DESTINATIONS.flatMap((x) => (x.resort.snotel || []).map((s) => [s.id, st]))) };
}

for (const storm of [false, true]) {
  for (const lang of ['zh', 'en']) {
    const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 402, height: 874 } });
    await ctx.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin + '/' !== SITE) return route.abort();
      const path = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      const data = /^data\/(past-)?([a-z]+)\.json$/.exec(path);
      if (path === 'data/snow.json') return route.fulfill({ contentType: TYPES.json, body: JSON.stringify(snowFile()) });
      if (path === 'data/avalanche.json') return route.fulfill({ contentType: TYPES.json, body: JSON.stringify(avyFile({ published_time: new Date().toISOString(), danger: [{ valid_day: 'current', upper: 3, middle: 2, lower: 1 }, { valid_day: 'tomorrow', upper: 4, middle: 3, lower: 2 }], forecast_avalanche_problems: [{ rank: 1, name: 'Wind Slab', likelihood: 'very likely', size: ['1', '2'] }] })) });
      if (path === 'data/snowmap.json') return route.fulfill({ contentType: TYPES.json, body: JSON.stringify(gridFile(new Array(GRID.rows * GRID.cols).fill(0).map((_, i) => ({ daily: { time: [dayKeyNow()], snowfall_sum: [i % 40, 3, 0, 0, 0, 0, 0] } })))) });
      if (path === 'data/season.json') return route.fulfill({ contentType: TYPES.json, body: JSON.stringify(seasonFile()) });
      if (data) {
        const dest = DESTINATIONS.find((x) => x.id === data[2]);
        if (!dest) return route.fulfill({ status: 404, body: '' });
        return route.fulfill({ contentType: TYPES.json, body: JSON.stringify(data[1] ? past() : fixture(dest, storm)) });
      }
      try { return route.fulfill({ contentType: TYPES[path.split('.').pop()] || 'application/octet-stream', body: await readFile(new URL(path, ROOT)) }); }
      catch { return route.fulfill({ status: 404, body: '' }); }
    });
    await ctx.addInitScript((l) => { localStorage.setItem('tr.lang', JSON.stringify(l)); localStorage.setItem('tr.folded', '[]'); }, lang);
    const page = await ctx.newPage();
    let where = 'start';
    const bad = (msg) => problems.push(`[${storm ? 'storm' : 'quiet'} ${lang} ${where}] ${msg}`);
    page.on('pageerror', (e) => bad(`script error: ${e.message}`));
    // Requests refused on purpose (tiles, cameras) log "Failed to load resource"; anything else is a problem.
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR_/.test(m.text())) bad(`console: ${m.text()}`); });
    for (const dest of DESTINATIONS) {
      for (const dir of ['out', 'back']) {
        where = `${dest.id} ${dir}`;
        await page.goto(`${SITE}?resort=${dest.id}&dir=${dir}`);
        await page.waitForSelector('#main .card');
        for (const tab of TABS) {
          where = `${dest.id} ${dir} #${tab}`;
          await page.evaluate((k) => { location.hash = k; }, tab);
          await page.waitForFunction((k) => document.querySelector('#tabs a.on')?.getAttribute('href') === '#' + k, tab);
          if (tab === 'roads') await page.waitForSelector('#map.leaflet-container .mk'); // the map is drawn after its library loads
          if (tab === 'resort') await page.waitForSelector('.sbars .sbar i'), await page.waitForSelector('.sbars .sp:not(:empty)'), await page.waitForSelector('.seal polyline'), await page.waitForSelector('#smap.leaflet-container'), await page.waitForSelector('#smapfoot .smkey'), await page.waitForSelector('.avyt .avy.l3'); // the snowfall forecast and the season are their own files
          const cards = await page.locator('#main .card').count();
          const text = await page.locator('#main').innerText();
          if (!cards) bad('no cards');
          // A wording key that does not exist is shown as the key itself ("m.iceMelt"), an unset value as "undefined".
          const raw = text.match(/\b(?:[a-z]+\.)+[a-zA-Z]+\d*\b(?<!\.gov|\.com|\.org)|undefined|NaN|\[object/g);
          if (raw) bad(`unfinished text: ${[...new Set(raw)].slice(0, 5).join(', ')}`);
          views++;
        }
        // The controls on the first tab: pick a time, another day, an hour on the week chart, the settings, fold all.
        where = `${dest.id} ${dir} controls`;
        await page.evaluate(() => { location.hash = 'verdict'; });
        await page.click('[data-act="mode"][data-v="pick"]');
        await page.selectOption('select[data-change="day"]', { index: 3 });
        await page.locator('.wkbars button:not([disabled])').nth(30).click();
        await page.click('[data-act="settings"]');
        await page.keyboard.press('Escape');
        await page.click('[data-act="foldAll"]');
        await page.click('[data-act="foldAll"]');
        // The snowfall forecast on the resort tab: another elevation.
        where = `${dest.id} ${dir} snow`;
        await page.evaluate(() => { location.hash = 'resort'; });
        await page.click('[data-act="snowLevel"][data-v="2"]');
        await page.waitForSelector('[data-act="snowLevel"][data-v="2"].on');
        // a day in detail: its three parts, its figures and, inside the first week, its hours
        await page.click('.sbars .sb:nth-child(3)');
        await page.waitForSelector('.sday .sparts b');
        await page.waitForSelector('.sbars .sb:nth-child(3).sel');
        await page.waitForSelector('.sday .shours .hcol:nth-child(24)');
        await page.click('.sbars .sb:nth-child(12)');
        await page.waitForSelector('.sbars .sb:nth-child(12).sel');
        await page.waitForSelector('.sday .sfacts dd');
        await page.click('.sbars .sb:nth-child(12)'); // a second tap closes it
        await page.waitForSelector('.sday', { state: 'detached' });
      }
    }
    await ctx.close();
  }
}
await browser.close();
if (problems.length) {
  console.error(`${problems.length} problem(s):\n${[...new Set(problems)].join('\n')}`);
  process.exit(1);
}
console.log(`page smoke test: ${views} views, no problems`);
