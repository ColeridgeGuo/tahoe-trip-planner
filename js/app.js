import { DESTINATIONS, DEFAULT_VEHICLE, CARTO_KEY, TOMTOM_WEB_KEY } from './config.js';
import { CC_URL, normalizeChain } from './normalize.js';
import { makeT } from './i18n.js';
import { account, gist } from './sync.js';
import { alerts } from './alerts.js';
import { FOOD } from './food.js';
import * as L from './logic.js';
import { shareQuery, parseShare, sharedDepart } from './share.js';
import * as SN from './snow.js';
import { seasonStats } from './season.js';
import { GRID, gridSum, gridPixels, gridBounds, snowSteps, SNOW_RGB, depthTileUrl, DEPTH_STEPS, radarTiles } from './snowmap.js';

const TZ = 'America/Los_Angeles';
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const store = {
  get(k, d) { try { const v = localStorage.getItem('tr.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('tr.' + k, JSON.stringify(v)); } catch { /* ignore */ } },
};

const S = {
  lang: store.get('lang', 'zh'),
  tu: store.get('tu', 'C'), // temperature unit
  lu: store.get('lu', 'imp'), // length system
  theme: store.get('theme', 'auto'), // auto follows the device
  vehicle: { ...DEFAULT_VEHICLE, ...store.get('vehicle', {}) },
  destId: store.get('dest', DESTINATIONS[0].id),
  direction: store.get('direction', 'out'),
  depart: 'now', // or { day, h }
  tab: (location.hash || '#verdict').slice(1),
  snowDay: null, // the day the snowfall forecast shows in detail (a day key); null: none open
  obsSt: 0, // which station the season record shows
  smap: 'f3', // the layer of the snow map: snowfall over 3 or 7 days, radar, snow depth
  snowLevel: 0, // which elevation the snowfall forecast shows: 0 top, 1 middle, 2 base
  data: null,
  ix: null,
  error: null,
  offline: false, // showing the last saved data because the network could not be reached
  chainLiveAt: null,
  camsLoaded: new Set(),
  alertErr: false, // the last attempt to save an alert failed
  mapShow: { traffic: false, inc: true, clos: false, cams: false, food: true, ...store.get('mapShow', {}) },
};
let t = makeT(S.lang);
const dest = () => DESTINATIONS.find((d) => d.id === S.destId) || DESTINATIONS[0];
// Another destination: its own data file is loaded, and what belonged to the last one is dropped.
function switchDest(id) { destroyMap(); setPref('destId', id); store.set('dest', id); S.data = null; S.chainLiveAt = null; S.camsLoaded.clear(); loadData(); }
const nm = (o) => (typeof o === 'string' ? o : o[S.lang] || o.en);
const TABS = ['verdict', 'roads', 'resort'];
if (S.tab === 'weather') S.tab = 'roads'; // an old link to the tab that is now a card there
if (!TABS.includes(S.tab)) S.tab = 'verdict';
// A saved destination that no longer exists would ask for a data file that is not there.
if (!DESTINATIONS.some((d) => d.id === S.destId)) S.destId = DESTINATIONS[0].id;
// A share link: show the view it describes, this once. The reader's own saved destination and direction are
// left alone, and the address is cleaned up so that a reload or a later change is not pulled back to the link.
const DEST_IDS = DESTINATIONS.map((d) => d.id);
const SHARED = parseShare(location.search, DEST_IDS);
if (SHARED) {
  if (SHARED.destId) S.destId = SHARED.destId;
  if (SHARED.direction) S.direction = SHARED.direction;
  if (SHARED.depart) S.depart = SHARED.depart;
  S.tab = 'verdict';
  try { history.replaceState(null, '', location.pathname); } catch { /* keep the address as it is */ }
}
let sharedCheck = !!SHARED?.depart; // the link's departure still has to be checked against the forecast
// A departure from a link, once the forecast is on hand: an hour that has gone by, or is beyond the
// forecast, shows "now" and says so.
function checkShared() {
  sharedCheck = false;
  const dep = sharedDepart(S.depart, S.ix.hours, Date.now());
  S.shareGone = dep !== S.depart;
  S.depart = dep;
}

// ---------- formatting ----------
const loc = () => (S.lang === 'zh' ? 'zh-CN' : 'en-US');
const minus = (s) => String(s).replace('-', '−');
const fT = (c) => (c == null ? '–' : minus(Math.round(S.tu === 'C' ? c : c * 1.8 + 32)) + (S.tu === 'C' ? '°C' : '°F'));
const fT0 = (c) => (c == null ? '–' : minus(Math.round(S.tu === 'C' ? c : c * 1.8 + 32)) + '°');
function fSnow(mm) {
  if (mm == null) return '–';
  const v = S.lu === 'imp' ? mm / 25.4 : mm / 10;
  const u = S.lu === 'imp' ? '″' : ' cm';
  if (v < 0.05) return '0' + u;
  return (v >= 10 ? Math.round(v) : v.toFixed(1)) + u;
}
// A change in depth: signed, and zero is "0" rather than a dash.
const fDelta = (mm) => (mm == null ? '–' : (mm > 0 ? '+' : mm < 0 ? '−' : '') + fSnow(Math.abs(mm)));
const fRain = (mm) => (mm == null ? '–' : S.lu === 'imp' ? (mm / 25.4).toFixed(2) + '″' : mm.toFixed(1) + ' mm');
const fElev = (m) => (m == null ? '–' : S.lu === 'imp' ? (Math.round((m * 3.28084) / 100) * 100).toLocaleString('en-US') + ' ft' : (Math.round(m / 50) * 50).toLocaleString('en-US') + ' m');
const fWind = (k) => (k == null ? '–' : S.lu === 'imp' ? Math.round(k / 1.609) + ' mph' : Math.round(k) + ' km/h');
const fDist = (km) => (S.lu === 'imp' ? Math.round(km / 1.609) + ' mi' : Math.round(km) + ' km');
function fDur(sec, short) {
  const m = Math.round(sec / 60);
  const h = Math.floor(m / 60);
  if (short) return `${h}:${String(m % 60).padStart(2, '0')}`;
  return S.lang === 'zh' ? `${h} 小时 ${m % 60} 分` : `${h} h ${m % 60} min`;
}
// Building an Intl formatter is slow and the week chart asks for several hundred dates per redraw, so each
// kind is built once per language.
const fmts = new Map();
const dtf = (kind, opts) => {
  const k = `${S.lang}|${kind}`;
  if (!fmts.has(k)) fmts.set(k, new Intl.DateTimeFormat(loc(), { timeZone: TZ, ...opts }));
  return fmts.get(k);
};
const fTime = (ms) => dtf('time', { hour: 'numeric', minute: '2-digit', hour12: S.lang !== 'zh' }).format(ms);
const fHour = (h) => (S.lang === 'zh' ? `${h}时` : `${h % 12 || 12}${h < 12 ? 'a' : 'p'}`);
const fDayMs = (ms) => dtf('day', { weekday: 'short', month: 'numeric', day: 'numeric' }).format(ms);
const dayMs = (day) => Date.parse(day + 'T12:00:00-08:00');
function fDay(day) {
  const today = L.dayKey(Date.now());
  if (day === today) return t('today');
  if (day === L.dayKey(Date.now() + 864e5)) return t('tomorrow');
  return fDayMs(dayMs(day));
}
const fDayFull = (day) => fDayMs(dayMs(day));
const fWhen = (ms) => `${fDay(L.dayKey(ms))} ${fTime(ms)}`;
function fAgo(ms) {
  const m = Math.max(0, Math.round((Date.now() - ms) / 6e4));
  if (m < 1) return t('justNow');
  return t('ago', { v: m < 90 ? `${m} ${t('min')}` : `${Math.round(m / 60)} ${t('hr')}` });
}
const ALERT_ZH = {
  'Winter Storm Warning': '冬季风暴警告', 'Winter Storm Watch': '冬季风暴监视', 'Winter Weather Advisory': '冬季天气提示', 'Blizzard Warning': '暴风雪警告',
  'Wind Advisory': '大风提示', 'High Wind Warning': '强风警告', 'High Wind Watch': '强风监视', 'Avalanche Warning': '雪崩警告', 'Avalanche Watch': '雪崩监视',
  'Lake Wind Advisory': '湖区大风提示', 'Freeze Warning': '冰冻警告', 'Dense Fog Advisory': '浓雾提示', 'Flood Watch': '洪水监视', 'Special Weather Statement': '特别天气声明',
  'Snow Squall Warning': '雪飑警告', 'Ice Storm Warning': '冰暴警告', 'Freezing Rain Advisory': '冻雨提示', 'Freezing Fog Advisory': '冻雾提示', 'Flood Warning': '洪水警告', 'Flood Advisory': '洪水提示',
  'Flash Flood Warning': '山洪警告', 'Flash Flood Watch': '山洪监视', 'Cold Weather Advisory': '低温提示', 'Extreme Cold Warning': '极寒警告', 'Extreme Cold Watch': '极寒监视', 'Frost Advisory': '霜冻提示',
  'Hazardous Weather Outlook': '灾害性天气展望',
};
const alertName = (e) => (S.lang === 'zh' && ALERT_ZH[e] ? `${ALERT_ZH[e]} (${e})` : e);

// ---------- data ----------
function departMs() {
  if (S.depart === 'now' || !S.ix) return Date.now();
  const h = S.ix.hours.find((x) => x.day === S.depart.day && x.h === S.depart.h);
  return h ? Math.max(h.ms, Date.now()) : Date.now();
}

// The hour picked, if it is still ahead: the departure a change alert can be set for.
function pickedHour() {
  if (S.depart === 'now' || !S.ix) return null;
  const h = S.ix.hours.find((x) => x.day === S.depart.day && x.h === S.depart.h);
  return h && h.ms > Date.now() ? h : null;
}

// The hours of a day that can still be left at: in the forecast and not gone by.
const openHours = (day) => S.ix.hours.filter((x) => x.day === day && x.ms + 36e5 > Date.now());
// The hour to show when a day is picked: the same hour as before if that day has it, otherwise the next one
// it has (today, when that hour has gone by) or its last (the final day, where the forecast stops early).
function hourOn(day, h) {
  const open = openHours(day);
  return (open.find((x) => x.h >= h) || open.at(-1))?.h ?? h;
}
// A picked departure that has gone by (the page was left open) is "now" from then on, and says so in the
// controls, instead of showing an hour that is no longer on offer.
function dropPastDepart() {
  if (S.depart !== 'now' && S.ix && !sharedCheck && !openHours(S.depart.day).some((x) => x.h === S.depart.h)) S.depart = 'now';
}

// "Live" only holds while the network is reachable; offline, say how old the reading is instead.
const liveTag = (at) => (S.offline ? fAgo(at || S.data.generatedAt) : t('liveTag'));

// One request per destination at a time: the timer, the tab coming back to the front and the network coming
// back can all ask at the same moment.
let loading = null;
function loadData() {
  const id = S.destId;
  if (loading?.id === id) return loading.p;
  const p = fetchData(id).finally(() => { if (loading?.p === p) loading = null; });
  loading = { id, p };
  return p;
}
// index.html starts the first request before the scripts have loaded (window.__boot); it is used once.
function firstFetch(id) {
  const boot = window.__boot;
  window.__boot = null;
  return boot?.id === id ? boot.p : null;
}
async function fetchData(id) {
  try {
    const r = await (firstFetch(id) || fetch(`data/${id}.json?ts=${Math.floor(Date.now() / 6e4)}`, { cache: 'no-store' }));
    if (!r.ok) throw new Error(r.status);
    const d = await r.json();
    if (id !== S.destId) return; // another destination was picked while this one was loading
    // Keep the chain control read straight from Caltrans only while it is newer than the file's own reading.
    // If those direct requests stop working, the scheduled refresh takes over instead of an old "live" one.
    const fileAt = d.status?.chain?.ok ? d.status.chain.at : 0;
    if (S.data && S.chainLiveAt && S.chainLiveAt >= fileAt) { d.chain = S.data.chain; d.status.chain = { ok: true, at: S.chainLiveAt }; }
    else S.chainLiveAt = null;
    S.data = d;
    S.ix = L.index(d);
    if (sharedCheck) checkShared();
    S.error = null;
    S.offline = r.headers.get('X-Offline-Copy') === '1'; // set by sw.js when it had to fall back to its saved copy
  } catch (e) {
    if (id !== S.destId) return;
    S.error = String(e.message || e);
    S.offline = !!S.data;
  }
  softRender();
  liveChain();
}

// Chain control straight from Caltrans (CORS-enabled), so the verdict is not limited by the scheduled refresh.
// The two district files are 150-220 KB each and Caltrans sends them uncompressed, so they are only asked
// for on the tabs that show chain control, and not while the reading on hand (the data file's, refreshed
// every 15 minutes, or the last one read here) is under LIVE_CHAIN_MS old. The refresh button always asks.
const LIVE_CHAIN_MS = 4 * 6e4;
let chainBusy = null;
let chainForce = false;
async function liveChain() {
  const force = chainForce;
  chainForce = false;
  if (!S.data || !['verdict', 'roads'].includes(S.tab) || document.hidden) return;
  const id = S.destId;
  const st = S.data.status?.chain;
  if (chainBusy === id || (!force && Date.now() - Math.max(S.chainLiveAt || 0, st?.ok ? st.at : 0) < LIVE_CHAIN_MS)) return;
  chainBusy = id;
  const f = dest().feeds;
  try {
    const parts = await Promise.all(f.ccDistricts.map(async (d) => {
      const r = await fetch(CC_URL(d), { cache: 'no-store' });
      if (!r.ok) throw new Error(r.status);
      return normalizeChain(await r.json(), f.chainHighways);
    }));
    if (id !== S.destId || !S.data) return; // the answer is for a destination that is no longer shown
    S.data.chain = parts.flat();
    S.chainLiveAt = Date.now();
    S.data.status.chain = { ok: true, at: S.chainLiveAt };
    softRender();
  } catch (e) {
    console.warn('live chain', e);
  } finally {
    if (chainBusy === id) chainBusy = null;
  }
}

// ---------- rendering ----------
// Inline SVG icons (Feather, MIT) so they render identically on every platform instead of as emoji.
const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const IC = {
  x: svg('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'),
  refresh: svg('<path d="M23 4v6h-6"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>'),
  share: svg('<path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="m16 6-4-4-4 4"/><path d="M12 2v13"/>'),
  settings: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>'),
};
const seg = (act, cur, opts) => `<div class="seg" role="group">${opts.map(([v, label, tip]) => `<button data-act="${act}" data-v="${v}" class="${v === cur ? 'on' : ''}" aria-pressed="${v === cur}"${tip ? ` data-tip="${tip}" aria-label="${tip}"` : ''}>${label}</button>`).join('')}</div>`;
const dot = (level) => `<span class="dot ${level}"></span>`;
// Collapsible section. Collapsed sections render without their body, so hidden images and streams never load.
const folded = new Set(store.get('folded', []));
// One icon per card, shown left of its title.
const CARD_IC = {
  basis: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  week: '<path d="M18 20V10M12 20V4M6 20v-6"/>',
  along: '<path d="M20 17.58A5 5 0 0 0 18 8h-1.26A8 8 0 1 0 4 16.25"/><path d="M8 16h.01M8 20h.01M12 18h.01M12 22h.01M16 16h.01M16 20h.01"/>',
  daily: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  hourly: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  wx: '<path d="M17.5 19a4.5 4.5 0 0 0 .5-8.97A6 6 0 0 0 6.34 11.5 3.75 3.75 0 0 0 7 19z"/>',
  map: '<path d="M1 6v16l7-4 8 4 7-4V2l-7 4-8-4-7 4z"/><path d="M8 2v16M16 6v16"/>',
  smap: '<path d="M1 6v16l7-4 8 4 7-4V2l-7 4-8-4-7 4z"/><path d="M8 2v16M16 6v16"/>',
  chain: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  past: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l-4 2"/>',
  inc: '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4M12 17h.01"/>',
  clos: '<circle cx="12" cy="12" r="10"/><path d="M4.93 4.93l14.14 14.14"/>',
  signs: '<rect x="2" y="3" width="20" height="12" rx="2"/><path d="M6 7h12M6 11h8M8 15v6M16 15v6"/>',
  alts: '<path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>',
  cams: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
  food: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3zm0 0v7"/>',
  wear: '<path d="M20.38 3.46L16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z"/>',
  snow: '<path d="M3 20h18"/><path d="M6 20v-6M10 20V8M14 20V4M18 20v-9"/>',
  snowDay: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  outlook: '<path d="M12 2v20M2 12h20M4.93 4.93l14.14 14.14M19.07 4.93L4.93 19.07"/>',
  obs: '<path d="M2 20h20M6 20V10M10 20V4M14 20v-8M18 20v-5"/>',
  rcams: '<path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2"/>',
  links: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6M10 14L21 3"/>',
};
function card(key, title, body, extra = '', cls = '') {
  const c = folded.has(key);
  const ic = CARD_IC[key.replace(/\d+$/, '')];
  return `<section class="card ${cls} ${c ? 'collapsed' : ''}" data-k="${key}"><h2 data-act="fold" data-v="${key}"><button class="fold" type="button" aria-expanded="${!c}"><span class="chev" aria-hidden="true"></span>${ic ? `<span class="cic">${svg(ic)}</span>` : ''}<span>${title}</span></button>${extra}</h2><div class="cbody">${c ? '' : body}</div></section>`;
}
// One button above the first card that folds or unfolds every card on the tab. Left out when the tab has a single card.
const foldAllBtn = (keys) => {
  const all = keys.every((k) => folded.has(k));
  return `<div class="foldall"><button class="ghost" data-act="foldAll" aria-expanded="${!all}"><span class="chev" aria-hidden="true"></span>${t(all ? 'unfoldAll' : 'foldAll')}</button></div>`;
};
function withFoldAll(html) {
  const keys = [...html.matchAll(/<section class="card [^>]*data-k="([^"]+)"/g)].map((x) => x[1]);
  return keys.length < 2 ? html : html.replace('<section class="card ', foldAllBtn(keys) + '<section class="card ');
}
const cardKeys = () => [...document.querySelectorAll('#main .card[data-k]')].map((x) => x.dataset.k);

function renderChrome() {
  document.documentElement.lang = S.lang === 'zh' ? 'zh-CN' : 'en';
  const d = dest();
  document.documentElement.dataset.theme = S.theme;
  const sub = `<span class="via">${esc(d.route.label)} · ${fDist(d.route.distanceKm)}</span>`;
  $('#title').innerHTML = `<span class="brand"><img class="logo" src="icon.svg" alt="" width="24" height="24">Tahoe Trip Planner</span><span class="where">` + (DESTINATIONS.length > 1
    ? `<select data-change="dest" aria-label="${t('dest')}">${DESTINATIONS.map((x) => `<option value="${x.id}" ${x.id === d.id ? 'selected' : ''}>${esc(nm(x.name))}</option>`).join('')}</select>${sub}`
    : `<strong>${esc(nm(d.name))}</strong>${sub}`) + '</span>';
  // Language, units and theme are set-once choices and live in the settings dialog.
  $('#toggles').innerHTML =
    `<button class="icon" data-act="refresh" data-tip="${t('tip.refresh')}" aria-label="${t('refresh')}">${IC.refresh}</button><button class="icon" data-act="settings" data-tip="${t('tip.settings')}" aria-label="${t('settings')}">${IC.settings}</button>`;
  $('#tabs').innerHTML = TABS.map((k) => `<a href="#${k}" class="${k === S.tab ? 'on' : ''}" ${k === S.tab ? 'aria-current="page"' : ''}>${t('tabs.' + k)}</a>`).join('');
  const st = S.data
    ? `${t('dataAt')} ${fAgo(S.data.generatedAt)}${S.chainLiveAt ? ` · ${t('chainLive')} ${S.offline ? '' : t('liveTag') + ' '}${fAgo(S.chainLiveAt)}` : ''}`
    : S.error ? `${t('loadFail')}: ${esc(S.error)}` : t('loading');
  $('#status').textContent = st;
  const off = $('#offline');
  off.hidden = !(S.offline && S.data);
  if (!off.hidden) off.textContent = t('offline', { when: fWhen(S.data.generatedAt), ago: fAgo(S.data.generatedAt) });
  $('#foot').textContent = t('srcs');
  if (S.tab !== 'resort') $('#snowsrc').textContent = ''; // the snow cards fill it in
  // TomTom requests used this month, as counted by the fetch script. Close to the allowance it also shows
  // as a banner, which can be put away for that month and level on this device.
  const q = S.data && L.quotaState(S.data.tomtom);
  const qv = q && { n: q.n.toLocaleString('en-US'), q: q.quota.toLocaleString('en-US'), p: Math.floor(q.pct * 100) };
  $('#quota').textContent = q ? [t('quota.used', qv), q.from ? t('quota.from', { d: `${+q.from.slice(5, 7)}/${+q.from.slice(8)}` }) : '', t('quota.ref')].filter(Boolean).join(' · ') : '';
  $('#quota').className = q?.lv === 2 ? 'over' : q?.lv === 1 ? 'warn' : '';
  const qw = $('#quotawarn');
  qw.hidden = !(q?.lv && store.get('quotaSeen', '') !== `${q.month}:${q.lv}`);
  qw.className = q?.lv === 2 ? 'over' : '';
  if (!qw.hidden) qw.innerHTML = `<span>${t(q.lv === 2 ? 'al.qOver' : 'al.qWarn', qv)}${t('al.qRef')}</span><button data-act="quotaSeen" data-v="${q.month}:${q.lv}">${t('quota.hide')}</button>`;
}

function render() {
  t = makeT(S.lang);
  alerts.context({ lang: S.lang, vehicle: S.vehicle });
  renderChrome();
  const m = $('#main');
  if (!S.data) { m.innerHTML = `<p class="muted pad">${S.error ? `${t('loadFail')}: ${esc(S.error)}` : t('loading')}</p>`; return; }
  dropPastDepart();
  // Keep the live map element across re-renders so tiles and the current view are not thrown away.
  const keep = MAP.map ? $('#map') : null;
  const skeep = SMAP.map ? $('#smap') : null;
  const view = viewState(m);
  m.innerHTML = withFoldAll({ verdict: viewVerdict, roads: viewRoads, resort: viewResort }[S.tab]());
  viewState(m, view);
  const slot = $('#map');
  if (slot && keep) { slot.replaceWith(keep); drawMap(); } else if (slot) initMap(); else destroyMap();
  const sslot = $('#smap');
  if (sslot && skeep) { sslot.replaceWith(skeep); drawSmap(); } else if (sslot) { destroySmap(); initSmap(); } else destroySmap();
}

// A redraw replaces the whole tab, and background refreshes redraw it every few minutes. What the reader had
// scrolled sideways (the hourly forecast, wide tables) and the lists they had opened are put back, as long as
// it is still the same tab of the same destination with the same parts.
const SCROLLERS = '.hours, .tablewrap, .chips';
function viewState(m, old) {
  const sc = [...m.querySelectorAll(SCROLLERS)];
  const dt = [...m.querySelectorAll('details')];
  if (!old) return { sig: m.dataset.view, left: sc.map((x) => x.scrollLeft), open: dt.map((x) => x.open) };
  m.dataset.view = `${S.tab}|${S.destId}`; // what is on the page from now on
  if (old.sig !== m.dataset.view || old.left.length !== sc.length || old.open.length !== dt.length) {
    // a new view: its row of chips starts with the picked one in sight
    for (const on of m.querySelectorAll('.chips .on')) { const row = on.parentElement; const x = on.offsetLeft - row.offsetLeft; if (x + on.offsetWidth > row.clientWidth) row.scrollLeft = x - 16; }
    return null;
  }
  sc.forEach((x, i) => { if (old.left[i]) x.scrollLeft = old.left[i]; });
  dt.forEach((x, i) => { x.open = old.open[i]; });
  return null;
}

// ----- map (Leaflet, loaded only when the roads tab needs it) -----
const MAP = { map: null, tiles: null, tileKind: null, flow: null, flowKind: null, overlay: null, route: null, routeId: null, loading: null };
const isDark = () => S.theme === 'dark' || (S.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
function loadLeaflet() {
  if (window.L) return Promise.resolve();
  return (MAP.loading ||= new Promise((res, rej) => {
    const css = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: 'js/vendor/leaflet.css' });
    const js = Object.assign(document.createElement('script'), { src: 'js/vendor/leaflet.js', onload: res, onerror: rej });
    document.head.append(css, js);
  }));
}
function destroyMap() {
  if (MAP.map) MAP.map.remove();
  MAP.map = MAP.tiles = MAP.tileKind = MAP.flow = MAP.flowKind = MAP.overlay = null;
}
async function initMap() {
  const el = $('#map');
  const id = S.destId;
  try {
    await loadLeaflet();
    if (MAP.routeId !== id) { MAP.route = (await import(`./routes/${id}.js`)).default; MAP.routeId = id; }
  } catch (e) {
    console.warn('map', e);
    if ($('#map')) $('#map').innerHTML = `<p class="muted pad">${t('mapFail')}</p>`;
    return;
  }
  if ($('#map') !== el || MAP.map || S.destId !== id) return; // page moved on while loading
  const LF = window.L;
  MAP.map = LF.map(el, { scrollWheelZoom: false, zoomSnap: 0.5 }).fitBounds(dest().route.mapFocus);
  MAP.map.attributionControl.setPrefix('');
  MAP.map.on('click', () => MAP.map.scrollWheelZoom.enable());
  el.addEventListener('mouseleave', () => MAP.map?.scrollWheelZoom.disable());
  MAP.overlay = LF.layerGroup().addTo(MAP.map);
  drawMap();
}
// The base map under both maps, redrawn when the colour scheme changes.
// Light: OpenStreetMap. Dark: CARTO dark tiles if a key is configured (they are watermarked without one),
// otherwise the same OSM tiles colour-inverted in CSS.
function baseTiles(M, kind) {
  if (M.tileKind === kind) return;
  const LF = window.L;
  M.tiles?.remove();
  const osm = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
  const cartoDark = kind === 'dark' && CARTO_KEY;
  M.tiles = (cartoDark
    ? LF.tileLayer(`https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png?key=${CARTO_KEY}`, { subdomains: 'abcd', maxZoom: 18, attribution: `${osm} © <a href="https://carto.com/attributions">CARTO</a>` })
    : LF.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: osm })
  ).addTo(M.map);
  M.map.getContainer().classList.toggle('invert', kind === 'dark' && !cartoDark);
  M.tileKind = kind;
}
function drawMap() {
  const LF = window.L;
  const { map, route } = MAP;
  if (!map || !S.data) return;
  map.invalidateSize();
  const kind = isDark() ? 'dark' : 'light';
  baseTiles(MAP, kind);
  // Live traffic flow (TomTom), drawn above the base map and below our own markers.
  const flowKind = S.mapShow.traffic && TOMTOM_WEB_KEY ? kind : null;
  if (MAP.flowKind !== flowKind) {
    MAP.flow?.remove();
    MAP.flow = flowKind && LF.tileLayer(`https://api.tomtom.com/traffic/map/4/tile/flow/${flowKind === 'dark' ? 'relative0-dark' : 'relative0'}/{z}/{x}/{y}.png?key=${TOMTOM_WEB_KEY}&tileSize=256`,
      { maxZoom: 18, zIndex: 5, opacity: 0.9, attribution: '© <a href="https://www.tomtom.com">TomTom</a>' }).addTo(map);
    MAP.flowKind = flowKind;
  }
  const g = MAP.overlay.clearLayers();
  const css = getComputedStyle(document.documentElement);
  const col = (lv) => css.getPropertyValue(lv >= 3 ? '--nogo' : lv >= 1 ? '--caution' : '--ok').trim();
  const r = dest().route;
  const on = L.onTrip(r, S.direction); // on one of the trip's roads, facing the way it travels there
  const pop = (title, lines) => `<b>${esc(title)}</b>${lines.filter(Boolean).map((x) => `<br>${x}`).join('')}`;
  const mark = (lat, lon, cls, label, html, z = 0) => LF.marker([lat, lon], { icon: LF.divIcon({ className: `mk ${cls}`, html: label, iconSize: null }), zIndexOffset: z }).bindPopup(html, { maxWidth: 260 }).addTo(g);

  // With traffic on, the flow colours are the road; keep our own line out of the way.
  if (!flowKind) LF.polyline(route, { color: css.getPropertyValue('--accent').trim(), weight: 4, opacity: 0.55 }).addTo(g);

  // Chain control: colour the stretch from each active checkpoint to the next one in the direction of travel.
  const nearest = (lat, lon) => { let b = 0, bd = Infinity; route.forEach(([a, o], i) => { const d = (a - lat) ** 2 + ((o - lon) * 0.78) ** 2; if (d < bd) { bd = d; b = i; } }); return b; };
  const cps = L.chainOn(S.data, r, S.direction).rows.map((c) => ({ ...c, i: nearest(c.lat, c.lon) })).sort((a, b) => (S.direction === 'out' ? a.i - b.i : b.i - a.i));
  cps.forEach((c, k) => {
    const next = cps[k + 1];
    if (c.level > 0 && next && next.i !== c.i) LF.polyline(route.slice(Math.min(c.i, next.i), Math.max(c.i, next.i) + 1), { color: col(c.level), weight: 7, opacity: 0.95 }).addTo(g);
  });
  for (const c of cps) {
    const name = c.name.replace(/\s*\((unselect|holding)[^)]*\)/i, '');
    const label = c.level === 4 ? '✕' : c.level > 0 ? 'R' + c.level : '';
    mark(c.lat, c.lon, `mk-cc ${c.level >= 3 ? 'nogo' : c.level > 0 ? 'caution' : 'ok'} ${c.level > 0 ? 'big' : ''}`, label,
      pop(name, [c.level > 0 ? esc(c.desc) : t('mapNone'), `<span class="muted">${c.elevFt ? fElev(c.elevFt / 3.28084) + ' · ' : ''}${esc(c.at)}</span>`]), c.level > 0 ? 500 : 0);
  }
  if (S.mapShow.inc) for (const x of L.incidentsFor(S.data, on)) mark(x.lat, x.lon, `mk-inc ${/collision|closure|sigalert|fatal|spin/i.test(x.type) ? 'caution' : ''}`, '!', pop(x.type, [esc(x.loc), x.time ? `<span class="muted">${fTime(x.time)} · ${esc(x.area)}</span>` : '', ...x.details.map(esc)]), 300);
  if (S.mapShow.clos) for (const k of S.data.closures) if (k.lat && !L.isRamp(k) && on(k)) mark(k.lat, k.lon, `mk-cl ${L.isFull(k) ? 'nogo' : ''}`, '', pop(`${k.from} → ${k.to}`, [esc(`${k.type} · ${k.work}`), `<span class="muted">${fWhen(k.start)} ${t('until')} ${k.end ? fWhen(k.end) : t('indefinite')}</span>`]), 100);
  if (S.mapShow.food) for (const x of foodNow()) mark(x.place.lat, x.place.lon, 'mk-food', '', pop(x.place.name, [esc([x.place.town, x.place.cuisine && nm(x.place.cuisine)].filter(Boolean).join(' · ')), `${t('food.arrive', { v: fTime(x.ms) })} · ${foodOpenText(x.open)}`, x.place.note ? esc(nm(x.place.note)) : '', `<a href="${esc(foodUrl(x.place))}" target="_blank" rel="noopener">Google Maps</a>`]), 200);
  if (S.mapShow.cams) S.data.cams.forEach((c) => mark(c.lat, c.lon, 'mk-cam', '', `<b>${esc(c.name)}</b><img class="popcam" alt="" src="${esc(c.img)}?t=${Math.floor(Date.now() / 3e5)}">`, 50));
}
// Places to eat on this route for the departure currently picked, in driving order.
function foodNow() {
  const d = dest();
  const dm = departMs();
  const dr = L.driveTime(S.data, d, dm, S.direction);
  return L.foodStops(S.data, d, FOOD, dm, S.direction, dr.hours, dr.stops);
}
const foodUrl = (p) => p.url || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${p.name} ${p.town || ''}`.trim())}`;
function foodOpenText(o) {
  if (o.state === 'unknown') return t('food.unknown');
  if (o.state === 'open') return t('food.open');
  if (o.state === 'closing') return t('food.closing', { n: Math.round(o.closeMin / 5) * 5 });
  return o.openMin != null && o.openMin <= 180 ? t('food.opensIn', { v: fGap(o.openMin) }) : t('food.closed');
}
const fGap = (min) => (min < 60 ? (S.lang === 'zh' ? `${min} 分钟` : `${min} min`) : fDur(min * 60));
const foodCls = (o) => (o.state === 'open' ? 'ok' : o.state === 'closing' ? 'caution' : 'na');
// Background refreshes must not reload live streams.
function softRender() {
  if (S.tab === 'resort' && S.camsLoaded.size) { renderChrome(); if (SMAP.map) loadGrid(); drawSmap(); return; } // the map still takes the new radar picture and a newer snowfall grid
  render();
}

// ----- verdict -----
function factorText(f) {
  const d = dest();
  const hw = d.route.label;
  const v = f.v;
  const where = (rows) => [...new Set(rows.map((r) => r.name))].slice(0, 2).join(', ');
  const need = f.need ? ' ' + t('m.' + f.need) : '';
  switch (f.key) {
    case 'chain': {
      if (!v) return t('m.' + f.msg);
      const top = v.max < 0 ? v.unknown : v.rows.filter((r) => r.level === v.max);
      // Name the road the strictest checkpoint is on (CA-267 rather than I-80 on the way to Northstar).
      const road = top.length && L.roadsOf(d.route).find((x) => x.highway === top[0].hw);
      return t('m.' + f.msg, { hw: road?.label || hw, n: v.max, where: esc(where(top)), st: esc([...new Set(top.map((r) => r.status || '?'))].slice(0, 2).join(', ')) }) + (f.live ? '' : ` <span class="muted">(${t('refOnly')})</span>`);
    }
    case 'closures':
      if (!v) return t('m.' + f.msg);
      return t('m.' + f.msg, { hw, n: v.full.length || L.mergeClosures(v.list).length, d: v.delay, where: esc(v.full.map((c) => `${c.from} → ${c.to}`).slice(0, 2).join('; ')) });
    case 'incidents':
      if (!v) return t('m.' + f.msg);
      return t('m.' + f.msg, { hw, n: v.all.length, s: v.serious.length, from: esc(nm((d.route.points.find((p) => p.role === 'foothill') || d.route.points[0]).name)) }) + (f.live ? '' : ` <span class="muted">(${t('refOnly')})</span>`);
    case 'snow':
      if (f.msg === 'snowPack') return t('m.snowPack', { h: v.pack.hours, total: fSnow(v.pack.mm), temp: fT(v.pack.temp), where: esc(nm(v.pack.stop.point.name)) }) + need;
      return t('m.' + f.msg, v?.stop ? { rate: fSnow(v.rate), where: esc(nm(v.stop.point.name)) } : {}) + need;
    case 'alerts':
      if (!Array.isArray(v) || !v.length) return t('m.' + f.msg);
      return v.map((a) => `<a href="${esc(a.url)}" target="_blank" rel="noopener">${esc(alertName(a.event))}</a> <span class="muted">${fWhen(a.onset)} – ${fWhen(a.ends)}${L.alertLevel(a.event) === 'ok' ? ' · ' + t('m.alertInfo') : ''}</span>`).join('<br>');
    case 'ice': return t('m.' + f.msg, { where: esc(nm(v.stop.point.name)), temp: fT(v.temp), hi: fT(v.warm), rain: fRain(v.rain) });
    case 'wind': return t('m.' + f.msg, { v: fWind(v) });
    case 'lift': return t('m.' + f.msg, { v: fWind(v.gust), day: fDay(v.day), lifts: nm(d.resort.windLifts) });
    case 'drive': {
      // the link to Google Maps for the live time is on the verdict card above
      if (f.msg === 'driveMaps') return t('m.driveMaps', { v: fDur(d.route.driveHours * 3600) });
      if (f.msg === 'driveDetour') return t('m.driveDetour', { v: fDur(v.detour), u: fDur(d.route.driveHours * 3600) });
      if (!v) return t('m.' + f.msg, { v: fDur(d.route.driveHours * 3600) });
      const dm = v.deltaMin;
      const cmp = dm == null ? '' : Math.abs(dm) < 5 ? t(v.vs === 'usual' ? 'm.driveSame' : 'm.driveFree') : t(`m.drive${dm > 0 ? 'More' : 'Less'}${v.vs === 'usual' ? 'Usual' : 'Free'}`, { d: Math.abs(dm) });
      // The drive time itself is on the verdict card above: here only how it compares. Without a comparison
      // (or when the two differ by nothing worth a sentence) the time is said after all.
      const only = dm == null || (dm < 0 && v.vs !== 'usual') ? '' : cmp.replace(/^[，,]\s*/, '');
      return (only ? only.charAt(0).toUpperCase() + only.slice(1) : t('m.' + f.msg, { v: fDur(v.sec) }) + cmp) + (v.snowMin ? ' ' + t('m.driveSnow', { a: v.snowMin[0], b: v.snowMin[1] }) : '');
    }
    case 'ev': return t('m.' + f.msg, { v: fT(v), climb: nm(d.route.climb) });
    case 'light': return t('m.' + f.msg, { where: esc(nm(v.at.point.name)), rise: v.rise ? fTime(v.rise) : '–', set: v.set ? fTime(v.set) : '–' });
    case 'fresh': return t('m.' + f.msg, { v: fAgo(Date.now() - v * 6e4).replace(/前$| ago$/, '') });
    default: return '';
  }
}

function viewVerdict() {
  const d = dest();
  const dm = departMs();
  const ev = L.evaluate(S.data, d, { departMs: dm, direction: S.direction, vehicle: S.vehicle });
  const day = L.dayKey(dm);
  const strip = L.departureStrip(S.data, d, S.ix, day, S.direction, Date.now(), S.vehicle);
  const pick = S.depart !== 'now';
  const ends = S.direction === 'out' ? [d.route.points[0], d.route.points.find((p) => p.id === d.route.townPoint)] : [d.route.points.find((p) => p.id === d.route.townPoint), d.route.points[0]];

  const controls = `<div class="controls">
    ${seg('direction', S.direction, [['out', t('out')], ['back', t('back')]])}
    ${seg('mode', pick ? 'pick' : 'now', [['now', t('now')], ['pick', t('pick')]])}
    ${pick ? `<span class="when"><select data-change="day" aria-label="${t('day')}">${S.ix.days.map((x) => `<option value="${x}" ${x === day ? 'selected' : ''}>${fDay(x)}${x === L.dayKey(Date.now()) || x === L.dayKey(Date.now() + 864e5) ? ' · ' + fDayFull(x) : ''}</option>`).join('')}</select>
    <select data-change="hour" aria-label="${t('stripTitle')}">${strip.filter((x) => !x.past).map((x) => `<option value="${x.h}" ${x.h === S.depart.h ? 'selected' : ''}>${x.h % 12 || 12} ${x.h < 12 ? 'am' : 'pm'}</option>`).join('')}</select></span>` : ''}
  </div>${S.shareGone ? `<p class="note">${t('shareGone')}</p>` : ''}`;

  // Change alert for this direction: the one that is on, and a button to watch the hour picked.
  const plan = alerts.plan(d.id, S.direction);
  const sel = pickedHour();
  const busy = alerts.status() === 'busy';
  const alertRow = plan || sel ? `<div class="alertrow">
    ${plan ? `${plan.departMs !== sel?.ms ? `<button class="tag ok link" data-act="alertGo">${t('al.on', { when: fWhen(plan.departMs) })} ›</button>` : `<span class="tag ok">${t('al.on', { when: fWhen(plan.departMs) })}</span>`}<button class="ghost" data-act="alertOff" ${busy ? 'disabled' : ''}>${t('al.off')}</button>` : ''}
    ${sel && plan?.departMs !== sel.ms ? `<button class="ghost" data-act="alertOn" ${busy ? 'disabled' : ''}>${t(plan ? 'al.move' : 'al.remind')}</button>` : ''}
    ${busy ? `<span class="muted">${t('al.saving')}</span>` : S.alertErr ? `<span class="tag bad">${t('al.failed')}</span>` : ''}</div>` : '';

  const hero = `<section class="hero ${ev.level}">
    <button class="share" data-act="share">${IC.share}<span>${t('share')}</span></button>
    <div class="route">${esc(nm(ends[0].name))} → ${esc(nm(ends[1].name))}</div>
    <h1>${t(ev.level)}</h1>
    <p>${t(ev.level + 'Sub')}</p>
    <div class="times"><span>${t('departAt')} <b>${fWhen(dm)}</b></span><span>${t('arriveAt')} <b>${fTime(ev.endMs)}</b></span>${ev.drive.src === 'fixed' ? '' : `<span>${t('driveLabel')} <b>${fDur(ev.drive.sec)}</b></span>`}${ev.drive.snowMin ? `<span>${t('snowLater', { a: ev.drive.snowMin[0], b: ev.drive.snowMin[1] })}</span>` : ''}<span><a href="${esc(L.mapsUrl(d, S.direction))}" target="_blank" rel="noopener">${t(d.driveTimes === 'maps' ? 'mapsLive' : 'mapsNav')}</a></span></div>
  </section>`;

  const order = { nogo: 0, caution: 1, ok: 2, info: 3 };
  // Whether the mountain road is driven in the dark: listed with the reasons, without changing the verdict.
  const sun = L.daylight(ev.stops, d.route);
  const light = sun ? [{ key: 'light', level: 'info', msg: !sun.dark.length ? 'lightDay' : sun.before ? 'lightBefore' : 'lightAfter', v: sun }] : [];
  // The lift wind risk is the resort tab's; it is a reason here only when lifts may actually stop, or when its
  // forecast is old (which can turn the verdict to caution, so it has to be seen).
  const all = [...ev.factors, ...light].filter((f) => f.msg !== 'lift_low' || f.staleAt).sort((a, b) => order[a.level] - order[b.level]);
  const row = (f) => {
    const tag = f.staleAt ? fAgo(f.staleAt) : ['chain', 'incidents'].includes(f.key) || f.msg === 'driveLive' || f.msg === 'driveDetour' ? liveTag(f.key === 'chain' && S.chainLiveAt) : f.msg === 'driveFc' ? t('fcTag') : ['snow', 'ice', 'alerts', 'wind', 'lift', 'ev'].includes(f.key) ? t('fcTag') : '';
    const link = { chain: '#roads', closures: '#roads', incidents: '#roads', snow: '#roads', ice: '#roads', lift: '#resort', drive: '#roads' }[f.key];
    return `<li class="${f.level}">${dot(f.level)}<div><div class="ft">${t('f.' + f.key)}${tag ? `<span class="tag">${tag}</span>` : ''}${link ? `<a class="more" href="${link}">›</a>` : ''}</div><div class="fm">${factorText(f)}${f.staleAt ? ` <span class="muted">${t('m.srcStale', { v: fAgo(f.staleAt) })}</span>` : ''}</div></div></li>`;
  };
  // What is fine is folded into one line, so the list is what needs a look. Stale data is never folded.
  // They sit where they were in the order: after what needs a look, before the notes that judge nothing.
  const fine = all.filter((f) => f.level === 'ok' && !f.staleAt && f.key !== 'lift');
  const list = (rows) => (rows.length ? `<ul class="factors">${rows.map(row).join('')}</ul>` : '');
  const look = all.filter((f) => !fine.includes(f) && f.level !== 'info');
  const factors = `${list(look)}${fine.length ? `<details class="fine"><summary>${dot('ok')}${t(look.length ? 'fineRest' : 'fineAll', { n: fine.length })}</summary>${list(fine)}</details>` : ''}${list(all.filter((f) => f.level === 'info'))}`;

  const along = `<div class="tablewrap"><table><thead><tr><th></th><th>${t('time')}</th><th>${t('temp')}</th><th>${t('snowRate')}</th><th>${t('snowLevel')}</th><th>${t('gust')}</th></tr></thead><tbody>${ev.stops.map((s) => `<tr>
      <th>${esc(nm(s.point.name))}<small>${fElev(s.elevM)}</small></th><td>${fTime(s.ms)}${L.sunDown(s.point.lat, s.point.lon, s.ms) ? `<span class="night" title="${t('nightTip')}" aria-label="${t('nightTip')}">${svg('<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>')}</span>` : ''}</td>${s.missing ? `<td colspan="4" class="muted">${t('noData')}</td>` : `<td>${fT0(s.temp)}</td><td class="${s.snow >= L.TH.snowHeavy ? 'bad' : s.snow >= L.TH.snowLight ? 'warn' : ''}">${s.snow > 0 ? fSnow(s.snow) + '/h' : s.qpf > 0.1 ? '🌧' : '–'}</td><td>${fElev(s.snowLevel)}</td><td>${fWind(s.gust)}</td>`}</tr>`).join('')}</tbody></table></div>`;

  return controls + alertRow + hero + card('basis', t('basis'), factors) + card('week', t('wkTitle'), folded.has('week') ? '' : weekHtml()) + card('along', t('alongTitle'), along);
}

// Week overview: one row of 24 bars per day for the direction picked. Colour is the forecast risk, bar height
// is the drive time for leaving at that hour. Today's row is taller, with the drive times written under it.
function weekHtml() {
  const d = dest();
  const now = Date.now();
  const town = d.route.points.find((p) => p.id === d.route.townPoint);
  const head = `<div class="wkrow wkhead" aria-hidden="true"><span></span><div class="wkbars">${Array.from({ length: 24 }, (_, h) => `<span>${h % 3 === 0 ? fHour(h) : ''}</span>`).join('')}</div></div>`;
  const block = (dir) => {
    const wk = L.weekOverview(S.data, d, S.ix, dir, now, S.vehicle);
    const span = wk.hi - wk.lo;
    const ends = dir === 'out' ? [d.route.points[0], town] : [town, d.route.points[0]];
    const today = L.dayKey(now);
    // under today's row, the drive time for leaving at every third hour, written out
    const times = (r) => (r.cells.some((c) => c.drive && !c.past) ? `<div class="wkrow wkdr" aria-hidden="true"><span></span><div class="wkbars">${r.cells.map((c) => `<span>${c.h % 3 === 0 && c.drive && !c.past ? fDur(c.drive.sec, true) : ''}</span>`).join('')}</div></div>` : '');
    const rows = wk.rows.map((r) => `<div class="wkrow${r.day === today ? ` today${d.driveTimes === 'maps' ? ' flat' : ''}` : ''}"><div class="wklab"><b>${fDay(r.day)}</b></div><div class="wkbars" role="group" aria-label="${fDay(r.day)}">${r.cells.map((c) => {
      if (c.none) return '<span></span>';
      const drive = c.drive && !c.past;
      const pct = drive ? Math.round(30 + 70 * (span > 60 ? (c.drive.sec - wk.lo) / span : 0.5)) : 30;
      const sel = S.direction === dir && (S.depart === 'now' ? r.day === today && c.h === L.hourOf(now) : S.depart.day === r.day && S.depart.h === c.h); // leaving now: this hour
      const tip = `${fDay(r.day)} ${fHour(c.h)}${drive ? ' · ' + fDur(c.drive.sec, true) : ''}`;
      return `<button data-act="wk" data-v="${dir}|${r.day}|${c.h}" class="${c.past ? 'past' : c.level}${c.heavy && !c.past ? ' heavy' : ''}${drive || d.driveTimes === 'maps' ? '' : ' nd'}${sel ? ' sel' : ''}" ${c.past ? 'disabled' : ''} title="${tip}" aria-label="${tip}"><i style="height:${pct}%"></i></button>`;
    }).join('')}</div></div>${r.day === today ? times(r) : ''}`).join('');
    return `<h3 class="wkdir">${t(dir)} · ${esc(nm(ends[0].name))} → ${esc(nm(ends[1].name))}${wk.lo == null ? '' : `<span>${t('driveLabel')} ${fDur(wk.lo, true)} – ${fDur(wk.hi, true)}</span>`}</h3><div class="wk">${head}${rows}</div>`;
  };
  return block(S.direction) + `<div class="legend"><span><i class="lg ok"></i>${t('wkOk')}</span><span><i class="lg caution"></i>${t('wkCaution')}</span><span><i class="lg caution heavy"></i>${t('wkHeavy')}</span><span><i class="lg nogo"></i>${t('wkNogo')}</span></div><details class="snote"><summary>${t('snowHow')}</summary><p class="note">${t(d.driveTimes === 'maps' ? 'wkHintMaps' : 'wkHint')}</p></details>`;
}

// Weather on the road right now, a card on the roads tab: for each place you drive through (in driving order)
// the temperature and what is falling this hour, the snow of the last 24 hours (what may still lie on the
// road) and of the next 24. From the NWS forecast, the one the verdict uses; the hours gone by are the ones
// the fetch script kept. The weather of a trip at the hour you pass is the verdict tab's, the mountain the
// resort tab's.
function wxCard() {
  const d = dest();
  const pts = d.route.points.filter((p) => p.role !== 'resort' && p.role !== 'origin' && S.data.weather[p.id]);
  if (!pts.length) return '';
  const now = Math.round((Date.now() - S.data.t0) / 36e5);
  const val = (w, f, i) => (i >= 0 ? w[f][i] : w[f + 'Past']?.[w[f + 'Past'].length + i]) ?? null;
  const sum = (w, a, b) => { let s = 0; let n = 0; for (let i = a; i < b; i++) { const v = val(w, 'snow', i); if (v != null) { s += v; n++; } } return n >= 12 ? s : null; };
  const cls = (mm) => (mm >= L.TH.snowHeavy * 6 ? 'bad' : mm >= 25.4 ? 'warn' : '');
  const rows = pts.map((p) => {
    const w = S.data.weather[p.id];
    const temp = val(w, 'temp', now);
    const sn = val(w, 'snow', now) || 0;
    const rain = !sn && (val(w, 'qpf', now) || 0) > 0.1;
    const [past, next] = [sum(w, now - 24, now), sum(w, now, now + 24)];
    const cell = (v) => `<td class="${v == null ? '' : cls(v)}">${v == null ? '–' : v >= 2.5 ? fSnow(v) : '0'}</td>`;
    return `<tr><th>${esc(nm(p.name))}<small>${fElev(w.elevM)}</small></th><td><b class="${temp != null && temp <= 0 ? 'ice' : ''}">${fT0(temp)}</b> ${sn >= 0.3 ? `🌨 ${fSnow(sn)}/h` : rain ? '🌧' : ''}</td>${cell(past)}${cell(next)}</tr>`;
  }).join('');
  return card('wx', t('wxTitle'), `<div class="tablewrap"><table class="daily wxnow"><thead><tr><th></th><th>${t('wxNow')}</th><th>${t('wxPast')}</th><th>${t('wxNext')}</th></tr></thead><tbody>${rows}</tbody></table></div><p class="note">${t('wxNote')}</p>`, `<span class="tag">${t('fcTag')}</span>`);
}

// ----- roads -----
// The hourly record of real chain control over the last few days (data/past-<destination>.json, cut by the
// fetch script from the season's record), read when the card that shows it is open.
// One file per destination; a destination whose record has not started yet has none (404) and shows "no data".
const HIST = { id: null, data: null, at: 0, loading: null };
function loadHistory() {
  const id = S.destId;
  if (HIST.id !== id) Object.assign(HIST, { id, data: null, at: 0, loading: null });
  if (HIST.loading || Date.now() - HIST.at < 10 * 6e4) return;
  const done = (j) => { if (HIST.id !== id) return; HIST.data = j; HIST.at = Date.now(); HIST.loading = null; if (S.tab === 'roads' && S.data) softRender(); };
  HIST.loading = fetch(`data/${L.pastFile(dest())}.json?ts=${Math.floor(Date.now() / 6e4)}`, { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : r.status === 404 ? { rows: [] } : Promise.reject(new Error(r.status))))
    .then(done, (e) => { console.warn('history', e); if (HIST.id === id) { HIST.loading = null; HIST.at = Date.now() - 9 * 6e4; if (!HIST.data) done({ rows: [] }); } });
}
const chainWord = (lv) => (lv >= 4 ? t('pastClosed') : lv > 0 ? `R${lv}` : t('mapNone'));
function pastHtml() {
  loadHistory(); // and again once it is ten minutes old
  if (!HIST.data) return `<p class="muted">${t('loading')}</p>`;
  const p = L.chainPast(HIST.data, S.direction);
  if (!p.since) return `<p class="muted">${t('noData')}</p>`;
  const cls = (lv) => (lv == null ? 'na' : lv >= 3 ? 'nogo' : lv > 0 ? 'caution' : 'ok');
  const bars = p.cells.map((c) => {
    const tip = `${fDay(c.day)} ${fHour(c.h)} · ${c.level == null ? t('noData') : chainWord(c.level)}`;
    return `<span class="${cls(c.level)}${c.h === 0 ? ' newday' : ''}" title="${tip}" aria-label="${tip}"><i style="height:${c.level == null ? 100 : [22, 60, 100, 100, 100][c.level]}%"></i></span>`;
  }).join('');
  const ticks = p.cells.map((c) => `<span>${c.h % 6 === 0 ? fHour(c.h) : ''}</span>`).join('');
  const days = p.cells.map((c, i) => `<span>${c.h === 0 || i === 0 ? fDay(c.day) : ''}</span>`).join('');
  const s = p.since;
  const sum = s.open ? t('pastAll', { lv: chainWord(s.level) }) : s.fromStart ? t('pastFrom', { lv: chainWord(s.level), when: fWhen(s.t) }) : t(s.level > 0 ? 'pastSince' : 'pastClear', { lv: chainWord(s.level), when: fWhen(s.t), n: s.hours });
  return `<p class="pastsum"><b>${sum}</b></p><div class="past"><div class="pastrow days" aria-hidden="true">${days}</div><div class="pastrow bars" role="img" aria-label="${sum}">${bars}</div><div class="pastrow ticks" aria-hidden="true">${ticks}</div></div>
    <div class="legend"><span><i class="lg ok"></i>${t('mapNone')}</span><span><i class="lg caution"></i>R1 / R2</span><span><i class="lg nogo"></i>${t('mapClosed')}</span><span><i class="lg na"></i>${t('noData')}</span></div><p class="note">${t('pastNote')}</p>`;
}
// Cameras at one spot: the same name but for a number at the end, within a kilometre of each other.
const camSite = (x) => x.name.replace(/\s*\d+$/, '').trim();
const camSet = (x) => S.data.cams.filter((y) => camSite(y) === camSite(x) && Math.abs(y.lat - x.lat) < 0.01 && Math.abs(y.lon - x.lon) < 0.012);
const CAM_LOW_FT = 3000; // roadside cameras below this are folded away on the roads tab
const rBadge = (lv, status) => `<span class="badge ${lv <= 0 ? (lv < 0 ? 'na' : 'ok') : lv >= 3 ? 'nogo' : 'caution'}">${lv === 4 ? 'CLOSED' : lv < 0 ? esc(status || '?') : 'R' + lv}</span>`;
function viewRoads() {
  const d = dest();
  const r = d.route;
  const dir = S.direction === 'out' ? r.outboundDir : r.returnDir;
  const on = L.onTrip(r, S.direction);
  const roads = L.roadsOf(r);
  const c = L.chainOn(S.data, r, S.direction);
  const dirLabel = t(dir === 'East' ? 'east' : 'west');
  const dirSeg = `<div class="controls">${seg('direction', S.direction, [['out', `${t('out')} · ${t(r.outboundDir === 'East' ? 'east' : 'west')}`], ['back', `${t('back')} · ${t(r.returnDir === 'East' ? 'east' : 'west')}`]])}</div>`;
  const lay = (k, label) => `<button data-act="mapLayer" data-v="${k}" class="${S.mapShow[k] ? 'on' : ''}" aria-pressed="${S.mapShow[k]}">${label}</button>`;
  const mapHtml = `<div class="chips">${TOMTOM_WEB_KEY ? lay('traffic', t('mapTraffic')) : ''}${lay('inc', t('mapInc'))}${lay('clos', t('mapClos'))}${lay('cams', t('mapCams'))}${FOOD.length ? lay('food', t('mapFood')) : ''}</div><div id="map"></div>
    <div class="legend"><span><i class="lg ok"></i>${t('mapNone')}</span><span><i class="lg caution"></i>R1 / R2</span><span><i class="lg nogo"></i>${t('mapClosed')}</span></div>${S.mapShow.traffic && TOMTOM_WEB_KEY ? `<p class="note">${t('mapTrafficNote')}</p>` : ''}<p class="note">${t('mapNote')}<span class="finep"> ${t('mapWheel')}</span></p>`;
  // When a checkpoint last changed, as Caltrans writes it ("2026-11-20 11:06"), without the year.
  const chainAt = (at) => String(at).replace(/^\d{4}-(\d\d)-(\d\d) /, (_, m, dd) => `${+m}/${+dd} `);
  const chainList = `<ul class="rows">${c.rows.map((x) => `<li>${rBadge(x.level, x.status)}<div><b>${x.hw !== r.highway ? esc(roads.find((k) => k.highway === x.hw)?.label || x.hw) + ' · ' : ''}${esc(x.name.replace(/\s*\((unselect|holding)[^)]*\)/i, ''))}</b><small>${x.elevFt ? fElev(x.elevFt / 3.28084) + ' · ' : ''}${esc(chainAt(x.at))}</small>${x.level !== 0 ? `<p>${esc(x.desc)}</p>` : ''}</div></li>`).join('') || `<li class="muted">${t('noData')}</li>`}</ul>`;
  // With no control anywhere the list is a dozen rows of R0: one line says so, the rows are a tap away.
  const chain = c.rows.length > 1 && c.rows.every((x) => x.level === 0)
    ? `<ul class="rows"><li>${rBadge(0, '')}<div><b>${t('chainAllClear', { n: c.rows.length })}</b></div></li></ul><details><summary>${t('chainShowAll')}</summary>${chainList}</details>`
    : chainList;

  const alts = `<ul class="rows">${r.alternates.map((a) => {
    const x = L.altChain(S.data, a, S.direction);
    const txt = x.max < 0 ? t('altNA') : x.max === 0 ? t('altNone') : x.max >= 4 ? t('altClosed') : t('altMax', { n: x.max });
    // The strictest checkpoints first, each named with its road when that is not the alternate's main highway.
    const names = [...x.active].sort((p, q) => q.level - p.level).map((k) => (k.hw === a.highway ? '' : k.hw.replace('SR-', 'CA-') + ' ') + k.name);
    return `<li>${rBadge(x.max, '')}<div><b>${esc(nm(a.label))}</b><small>${txt}${names.length ? ' · ' + esc([...new Set(names)].slice(0, 3).join(', ')) : ''}</small></div></li>`;
  }).join('')}</ul>`;

  // What the electronic signs facing this direction show: the messages about the road first, the rest folded away.
  const sg = L.signsFor(S.data, r, S.direction);
  const sgRow = (x) => `<li><span class="badge ${x.matters ? 'caution' : 'na'}">${esc((roads.find((k) => k.highway === x.hw)?.label || x.hw).replace(/^[A-Z]+-/, ''))}</span><div><b>${esc(x.name)}</b>${x.place ? `<small>${esc(x.place)}</small>` : ''}<p class="signmsg">${x.pages.map((pg) => pg.map(esc).join(' / ')).join('<br>')}</p></div></li>`;
  const sgTop = sg.filter((x) => x.matters);
  const sgRest = sg.filter((x) => !x.matters);
  // With nothing about the road on any sign the card is its heading and a word; the slogans and what the card
  // is stay a tap away. The age of the data is the footer's, unless this source failed (the red tag).
  const sgMore = sgRest.length ? `<details><summary>${t('signMore', { n: sgRest.length })}</summary><ul class="rows">${sgRest.map(sgRow).join('')}</ul></details>` : '';
  const signs = `${sgTop.length ? `<ul class="rows">${sgTop.map(sgRow).join('')}</ul>` : ''}${sgMore}<details class="snote"><summary>${t('signWhat')}</summary><p class="note">${t('signNote')}</p></details>`;
  const signCard = S.data.status.signs ? card('signs', t('signTitle'), signs, `${sgTop.length ? '' : `<span class="tag">${t('signNoneTag')}</span>`}${S.data.status.signs.ok === false ? `<span class="tag bad">${S.data.status.signs.dataAt ? t('srcStaleTag', { v: fAgo(S.data.status.signs.dataAt) }) : t('loadFail')}</span>` : ''}`) : '';

  const now = Date.now();
  const clRow = (k) => `<li><span class="badge ${L.isFull(k) ? 'nogo' : k.start <= now ? 'caution' : 'na'}">${k.start <= now ? t('activeNow') : t('upcoming')}</span><div><b>${esc(k.from)} → ${esc(k.to)}</b>
    <small>${L.isRamp(k) ? esc(k.facility) + ' · ' : ''}${esc(k.type)} · ${esc(k.work)} · ${esc(k.dir)}</small><small>${fWhen(k.start)} ${t('until')} ${k.end ? fWhen(k.end) : t('indefinite')}${k.delayMin ? ' · ' + t('delay', { d: k.delayMin }) : ''}${k.total && k.lanes > 0 ? ' · ' + t('lanesOf', { a: k.lanes, b: k.total }) : ''}</small>${k.repeat > 1 ? `<small>${t('closRepeat', { n: k.repeat, end: fWhen(k.lastEnd) })}</small>` : ''}</div></li>`;
  // The mountain section first (stable, so each group stays in time order): it is the part with no way round.
  // One row per job: Caltrans cuts a stretch into pieces and logs night work once a night (L.mergeClosures).
  // Whether a piece is on the mountain section is settled before merging, so a stretch that runs up into it counts.
  const closAll = S.data.closures.filter(on).map((k) => ({ ...k, mtn: L.onMountain(r, k) }));
  const closDir = [...L.mergeClosures(closAll.filter((k) => !L.isRamp(k))), ...L.mergeClosures(closAll.filter(L.isRamp))].sort((a, b) => b.mtn - a.mtn);
  const soon = closDir.filter((k) => !L.isRamp(k) && k.start < now + 48 * 36e5);
  const later = closDir.filter((k) => L.isRamp(k) || k.start >= now + 48 * 36e5);
  // Shown at once: the mountain section, and a full closure wherever it is. Lane closures down in the valley
  // (night roadwork around Sacramento, a dozen at a time) are folded away: there are ways round them and their
  // delay is in the drive time.
  const top = soon.filter((k) => k.mtn || L.isFull(k));
  const valley = soon.filter((k) => !top.includes(k));
  const more = (key, list) => (list.length ? `<details><summary>${t(key, { n: list.length })}</summary><ul class="rows">${list.map(clRow).join('')}</ul></details>` : '');
  const clos = closDir.length
    ? `<ul class="rows">${top.map(clRow).join('') || `<li class="muted">${t(valley.length ? 'closNoneMtn' : 'closNone48')}</li>`}</ul>${more('closValley', valley)}${more('closMore', later)}`
    : `<p class="muted">${t('closNone')}</p>`;

  const incDir = L.incidentsFor(S.data, on);
  const inc = incDir.length
    ? `<ul class="rows">${incDir.map((x) => `<li><span class="badge ${L.isSerious(x) && L.onMountain(r, x) ? 'caution' : 'na'}">${x.time ? fTime(x.time) : ''}</span><div><b>${esc(x.type)}</b><small>${esc(x.loc)}${x.desc ? ' · ' + esc(x.desc) : ''} · ${esc(x.area)}</small>${x.details.length ? `<p>${x.details.map(esc).join('<br>')}</p>` : ''}</div></li>`).join('')}</ul>`
    : '';

  const bust = Math.floor(Date.now() / 3e5);
  // The cameras up where it snows are shown at once; the ones below CAM_LOW_FT (nine around Placerville on
  // US-50) are folded away, unless that would leave none. Their pictures load when the list is opened.
  // Two lenses on one pole ("Wrights Lake 1" and "2") are one picture here; the other is a tap away in the dialog.
  const camFirst = S.data.cams.filter((x) => camSet(x)[0] === x);
  const camBtn = (x) => { const n = camSet(x).length; return `<button class="cam" data-act="cam" data-v="${S.data.cams.indexOf(x)}"><img loading="lazy" alt="${esc(x.name)}" src="${esc(x.img)}?t=${bust}"><span>${esc(n > 1 ? camSite(x) : x.name)}<small>${[x.elevFt ? fElev(x.elevFt / 3.28084) : '', n > 1 ? t('camViews', { n }) : ''].filter(Boolean).join(' · ')}</small></span></button>`; };
  const camHigh = camFirst.filter((x) => !(x.elevFt < CAM_LOW_FT));
  const camLow = camHigh.length ? camFirst.filter((x) => x.elevFt < CAM_LOW_FT) : [];
  const cams = `<p class="note">${t('camHint')}</p><div class="cams">${(camHigh.length ? camHigh : camFirst).map(camBtn).join('')}</div>${camLow.length ? `<details><summary>${t('camLow', { n: camLow.length, v: fElev(CAM_LOW_FT / 3.28084) })}</summary><div class="cams">${camLow.map(camBtn).join('')}</div></details>` : ''}`;

  // Places to eat, in the order this direction passes them, timed for the departure picked on the first tab.
  const stops = foodNow();
  // With a long list: a heading per town in driving order, and a switch to hide what will be shut on arrival.
  const many = stops.length > 6;
  const anyOpen = stops.some((x) => ['open', 'closing'].includes(x.open.state));
  const shown = many && S.foodOpenOnly && anyOpen ? stops.filter((x) => ['open', 'closing'].includes(x.open.state)) : stops;
  const legs = [];
  for (const x of shown) {
    const k = x.place.town;
    if (legs.at(-1)?.k !== k) legs.push({ k, title: k, rows: [] });
    legs.at(-1).rows.push(x);
  }
  // Under a town heading the town is not said again on every row. A note several rows of a list share ("not by
  // the freeway…") is written once under the list, and those rows carry a mark.
  const foodRows = (rows, town) => {
    const notes = rows.map((x) => (x.place.note ? nm(x.place.note) : ''));
    const shared = [...new Set(notes.filter((n, i) => n && notes.indexOf(n) !== i))];
    const mark = (n) => (shared.length > 1 ? '*'.repeat(shared.indexOf(n) + 1) : '*');
    return `<ul class="rows">${rows.map((x, i) => `<li><span class="badge ${foodCls(x.open)}">${fTime(x.ms)}</span><div><b><a href="${esc(foodUrl(x.place))}" target="_blank" rel="noopener">${esc(x.place.name)}</a>${shared.includes(notes[i]) ? ` <span class="muted">${mark(notes[i])}</span>` : ''}</b>
    <small>${esc([town ? '' : x.place.town, x.place.cuisine && nm(x.place.cuisine)].filter(Boolean).join(' · '))}</small><small>${foodOpenText(x.open)}</small>${notes[i] && !shared.includes(notes[i]) ? `<p>${esc(notes[i])}</p>` : ''}</div></li>`).join('')}</ul>${shared.map((n) => `<p class="note">${mark(n)} ${esc(n)}</p>`).join('')}`;
  };
  const foodList = (list) => (many ? legs.map((g) => `<h3 class="leg">${esc(g.title)} · ${g.rows.length}</h3>${foodRows(g.rows, true)}`).join('') : foodRows(list));
  // Leaving in the small hours every place is shut on arrival: one line says so and the list is folded.
  const noneOpen = !anyOpen;
  const food = noneOpen
    ? `<p class="muted">${t('food.noneOpen')}</p><details><summary>${t('food.showAll', { n: stops.length })}</summary>${foodList(shown)}</details><p class="note">${t('food.note')}</p>`
    : (many ? `<div class="chips"><button data-act="foodOpen" class="${S.foodOpenOnly ? 'on' : ''}" aria-pressed="${!!S.foodOpenOnly}">${t('food.openOnly')}</button></div>` : '') +
    (shown.length ? foodList(shown) : `<p class="muted">${t('food.noneOpen')}</p>`) + `<p class="note">${t('food.note')}</p>`;
  const foodCard = stops.length ? card('food', t('food.title'), food, `<span class="tag">${S.depart === 'now' ? t('food.fromNow') : t('food.from', { when: fWhen(departMs()) })}</span>`) : '';

  // A failed source shows how old its carried-over data is, or "failed" when there is none.
  const st = (k) => { const s = S.data.status[k]; return s?.ok === false ? `<span class="tag bad">${s.dataAt ? t('srcStaleTag', { v: fAgo(s.dataAt) }) : t('loadFail')}</span>` : ''; };
  // The map as the overview, then by how much each one can change the trip: what can stop you, the ways round, the nice-to-haves.
  return dirSeg + card('map', `${r.label} ${t('mapTitle')}`, mapHtml) +
    card('chain', `${roads.map((k) => k.label).join(' + ')} ${t('chainTitle')}`, chain, `${S.chainLiveAt ? `<span class="tag">${liveTag(S.chainLiveAt)}</span>` : ''}${st('chain')}`) + card('past', `${roads.map((k) => k.label).join(' + ')} ${roads.length > 1 ? t(S.direction) : dirLabel} · ${t('pastTitle')}`, folded.has('past') ? '' : pastHtml()) + signCard + card('inc', t('incTitle'), inc, `${incDir.length ? '' : `<span class="tag">${t('incNoneTag')}</span>`}${st('incidents')}`, incDir.length ? '' : 'bare') + card('clos', t('closTitle'), clos, st('closures')) +
    wxCard() + card('alts', t('altTitle'), alts) + card('cams', t('camTitle'), cams, st('cams')) + foodCard + `<p class="note pad0">${t('srcTextNote')}</p>`;
}

// ----- resort -----
// Snowfall for the next 15 days at the resort picked at the top of the page (data/snow.json, which holds every resort, written by the fetch script once an hour;
// js/snow.js says how it is worked out). Read when the resort tab is shown and again once it is ten minutes
// old. When the file is missing or has not been renewed for SNOW_STALE_MS (the fetch script was refused by
// Open-Meteo, whose daily limit is counted per address and GitHub's are shared), the page asks Open-Meteo
// itself, from the reader's own address, and works the forecast out here; the NWS forecast then joins only
// for the resort on screen, the one whose data file is loaded.
const SNOW_STALE_MS = 4 * 36e5;
const ENS_STALE_MS = 12 * 36e5; // an older ensemble is left out: ranges and chances go back to the models' spread
const SNOW = { data: null, at: 0, loading: null, direct: false, failed: false };
function loadSnow() {
  if (SNOW.loading || Date.now() - SNOW.at < 10 * 6e4) return;
  const done = (j, direct) => { SNOW.data = j; SNOW.direct = direct; SNOW.failed = !j; SNOW.at = Date.now(); SNOW.loading = null; if (S.tab === 'resort' && S.data) softRender(); };
  const fresh = (j) => j?.at && Date.now() - j.at < SNOW_STALE_MS;
  const direct = (last) => fetch(SN.omUrl(DESTINATIONS)).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status)))).then((j) => SN.buildSnow(j, DESTINATIONS, S.data ? { [S.destId]: S.data } : {}, Date.now(), last));
  SNOW.loading = fetch(`data/snow.json?ts=${Math.floor(Date.now() / 6e4)}`, { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null), () => null)
    .then((file) => {
      if (fresh(file)) return done(file, false);
      if (SNOW.direct && fresh(SNOW.data)) return done(SNOW.data, true); // the page's own answer is still good
      return direct(file || SNOW.data).then((j) => done(j, true), (e) => { console.warn('snow', e); done(file || SNOW.data, SNOW.direct && !file); });
    });
}
// A depth as a bare number in the reader's unit, for tight places; the unit is said once beside the chart.
const fSnowN = (mm) => { const v = S.lu === 'imp' ? mm / 25.4 : mm / 10; return v < 0.05 ? '0' : v >= 10 ? String(Math.round(v)) : v.toFixed(1); };
const snowWd = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short' });
const snowOpacity = (d) => (d < 5 ? 1 : d < 10 ? 0.6 : 0.35);
// The season so far at the stations (data/season.json, written by the fetch script a few times a day): read
// when the resort tab first needs it and again when it is half a day old. Missing or unreadable, the card
// simply goes without it.
// ----- snow map (resort tab): where snow is forecast to fall, the radar now, the snow on the ground -----
const SMAP = { map: null, tiles: null, tileKind: null, layer: null, layerKey: null, marks: null };
const SGRID = { data: null, at: 0, loading: null };
function loadGrid() {
  if (SGRID.loading || Date.now() - SGRID.at < 30 * 6e4) return;
  SGRID.loading = fetch(`data/snowmap.json?ts=${Math.floor(Date.now() / 36e5)}`, { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((j) => { const had = SGRID.data; SGRID.data = j?.days ? j : SGRID.data; SGRID.at = Date.now(); SGRID.loading = null; if (SGRID.data !== had && S.tab === 'resort' && S.data) { SMAP.map ? (drawSmap(), smapFoot()) : softRender(); } });
}
function destroySmap() {
  if (SMAP.map) SMAP.map.remove();
  SMAP.map = SMAP.tiles = SMAP.tileKind = SMAP.layer = SMAP.layerKey = SMAP.marks = null;
}
async function initSmap() {
  const el = $('#smap');
  try { await loadLeaflet(); } catch (e) {
    console.warn('snow map', e);
    if ($('#smap')) $('#smap').innerHTML = `<p class="muted pad">${t('mapFail')}</p>`;
    return;
  }
  if ($('#smap') !== el || SMAP.map) return; // page moved on while loading
  const LF = window.L;
  SMAP.map = LF.map(el, { scrollWheelZoom: false, zoomSnap: 0.5, minZoom: 7, maxZoom: 12, maxBounds: [[36.8, -123.2], [41, -117.4]] }).fitBounds(gridBounds(GRID), { padding: [0, 0] });
  SMAP.map.attributionControl.setPrefix('');
  SMAP.map.on('click', () => SMAP.map.scrollWheelZoom.enable());
  el.addEventListener('mouseleave', () => SMAP.map?.scrollWheelZoom.disable());
  SMAP.map.createPane('wx').style.zIndex = 250; // radar and depth pictures: above the base map, outside its dark-mode filter
  SMAP.marks = LF.layerGroup().addTo(SMAP.map);
  drawSmap();
}
// The days of the grid file the snowfall layer adds up: from today (the file may have been made yesterday).
function gridSpan() {
  const f = SGRID.data;
  if (!f) return null;
  const from = Math.max(0, Math.round((Date.parse(L.dayKey(Date.now())) - Date.parse(f.d0)) / 864e5));
  const span = S.smap === 'f7' ? 7 : 3;
  return from + span <= f.days.length ? { from, span } : null; // too old to cover the days asked for
}
function drawSmap() {
  const LF = window.L;
  const { map } = SMAP;
  if (!map) return;
  map.invalidateSize();
  baseTiles(SMAP, isDark() ? 'dark' : 'light');
  const snowing = S.smap === 'f3' || S.smap === 'f7';
  const key = snowing ? `${S.smap}:${S.lu}:${SGRID.data?.at}:${L.dayKey(Date.now())}` : `${S.smap}:${Math.floor(Date.now() / 3e5)}`;
  if (SMAP.layerKey !== key) {
    SMAP.layer?.remove();
    SMAP.layer = null;
    const sp = gridSpan();
    if (snowing && sp) {
      const f = SGRID.data;
      const px = gridPixels(f, gridSum(f, sp.from, sp.span), snowSteps(S.lu === 'imp'));
      const cv = Object.assign(document.createElement('canvas'), { width: px.w, height: px.h });
      cv.getContext('2d').putImageData(new ImageData(px.data, px.w, px.h), 0, 0);
      SMAP.layer = LF.imageOverlay(cv.toDataURL(), gridBounds(f), { opacity: 0.62, attribution: '<a href="https://open-meteo.com/">Open-Meteo</a> · NOAA NBM' });
    } else if (S.smap === 'radar') {
      SMAP.layer = LF.tileLayer(radarTiles(), { pane: 'wx', opacity: 0.7, maxZoom: 12, attribution: 'NOAA MRMS · <a href="https://mesonet.agron.iastate.edu/">IEM</a>' });
    } else if (S.smap === 'depth') {
      SMAP.layer = LF.tileLayer('', { pane: 'wx', opacity: 0.62, maxZoom: 12, attribution: '<a href="https://www.nohrsc.noaa.gov/">NOAA NOHRSC</a>' });
      SMAP.layer.getTileUrl = (c) => depthTileUrl(c.z, c.x, c.y);
    }
    SMAP.layer?.addTo(map);
    SMAP.layerKey = key;
  }
  // the three resorts, the one picked at the top of the page marked out
  const g = SMAP.marks.clearLayers();
  for (const d of DESTINATIONS) {
    const p = d.route.points.find((x) => x.id === d.resort.summitPoint);
    if (!p) continue;
    const name = nm(d.name);
    LF.marker([p.lat, p.lon], { icon: LF.divIcon({ className: `smk ${d.id === S.destId ? 'on' : ''}`, html: `<i></i><span>${esc(name)}</span>`, iconSize: null }), interactive: false, keyboard: false, zIndexOffset: d.id === S.destId ? 100 : 0 }).addTo(g);
  }
}
// What is under the map: the key to the colours and one line on what the layer is.
function smapFootHtml() {
  const sw = (c, label) => `<span><i style="background:${c}"></i>${label}</span>`;
  const num = (mm) => { const v = S.lu === 'imp' ? mm / 25.4 : mm / 10; return v < 1 ? String(+v.toFixed(1)) : String(Math.round(v)); };
  const unit = S.lu === 'imp' ? t('snowIn') : t('snowCm');
  if (S.smap === 'radar') return `<div class="smkey"><span>${t('smWeak')}</span><i class="ramp"></i><span>${t('smStrong')}</span></div><p class="note">${t('smRadarNote')}</p>`;
  if (S.smap === 'depth') return `<div class="smkey">${DEPTH_STEPS.map((x) => sw(x.hex, `${num(x.mm)}+`)).join('')}<span class="u">${unit}</span></div><p class="note">${t('smDepthNote')}</p>`;
  const f = SGRID.data;
  if (!f) return `<p class="note">${t(SGRID.loading ? 'loading' : 'smNone')}</p>`;
  if (!gridSpan()) return `<p class="note">${t('smOld')}</p>`;
  return `<div class="smkey">${snowSteps(S.lu === 'imp').map((mm, k) => sw(`rgb(${SNOW_RGB[k].join(',')})`, `${num(mm)}+`)).join('')}<span class="u">${unit}</span></div><p class="note">${t('smFcstNote', { v: fAgo(f.at) })}</p>`;
}
function smapFoot() { const el = $('#smapfoot'); if (el) el.innerHTML = smapFootHtml(); }
function smapCard() {
  loadGrid();
  const opts = [['f3', t('smF3')], ['f7', t('smF7')], ['radar', t('smRadar')], ['depth', t('smDepth')]];
  return card('smap', t('smTitle'), `<div class="chips">${opts.map(([k, label]) => `<button data-act="smap" data-v="${k}" class="${S.smap === k ? 'on' : ''}" aria-pressed="${S.smap === k}">${label}</button>`).join('')}</div><div id="smap"></div><div id="smapfoot">${smapFootHtml()}</div>`);
}

const SEASON = { data: null, at: 0, loading: null };
function loadSeason() {
  if (SEASON.loading || Date.now() - SEASON.at < 30 * 6e4) return;
  SEASON.loading = fetch(`data/season.json?ts=${Math.floor(Date.now() / 36e5)}`, { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null) // no network, or a body that does not read: try again later
    .then((j) => { const had = SEASON.data; SEASON.data = j?.stations ? j : SEASON.data; SEASON.at = Date.now(); SEASON.loading = null; if (SEASON.data !== had && S.tab === 'resort' && S.data) softRender(); });
}
// One station's record under the readings: how much the depth rose over the last days and the season, the
// snowpack against past years, the last seven days as bars and the depth since October as a line.
function seasonHtml(d) {
  loadSeason();
  const list = (d.resort.snotel || []).filter((x) => SEASON.data?.stations?.[x.id]);
  if (!list.length) return '';
  const cfg = list[Math.min(S.obsSt, list.length - 1)];
  const st = SEASON.data.stations[cfg.id];
  const x = seasonStats(st);
  if (!x) return '';
  const chips = list.length > 1 ? `<div class="chips">${list.map((c, k) => `<button data-act="obsSt" data-v="${k}" class="${c === cfg ? 'on' : ''}">${esc(c.name)}</button>`).join('')}</div>` : '';
  const tiles = `<div class="ssum seas">${[[t('seas3'), fSnow(x.new3)], [t('seas7'), fSnow(x.new7)], [t('seasTotal'), fSnow(x.total)], [t('seasPct'), x.pct == null ? '–' : `${Math.round(x.pct * 100)}%`]].map(([a, b]) => `<div><small>${a}</small><b>${b}</b></div>`).join('')}</div>`;
  const top = Math.max(50, ...x.rises.map((r) => r.mm || 0));
  const narrow = dtf('narrow', { weekday: 'narrow' });
  const dom = dtf('dom', { day: 'numeric' });
  const bars = `<div class="sbars seab">${x.rises.map((r) => `<div class="sb" title="${fDayFull(r.day)}: ${r.mm == null ? '–' : fSnow(r.mm)}"><span class="sv">${r.mm >= 2.5 ? fSnowN(r.mm) : ''}</span><div class="sbar">${r.mm == null ? '' : `<i style="height:${Math.round((r.mm / top) * 100)}%"></i>`}</div><span class="sd">${narrow.format(dayMs(r.day))}</span><span class="sdd">${dom.format(dayMs(r.day)).replace(/\D/g, '')}</span></div>`).join('')}</div>`;
  // the depth since 1 October: one point a day, gaps bridged, a tick at each month
  const n = st.depth.length;
  const hi = Math.max(250, ...st.depth.map((v) => v || 0));
  const [W, H] = [300, 64];
  let lastV = 0;
  const pts = st.depth.map((v, i) => { if (v != null) lastV = v; return `${((i / Math.max(1, n - 1)) * W).toFixed(1)},${(H - (lastV / hi) * H).toFixed(1)}`; });
  const months = [];
  for (let i = 0; i < n; i++) { const dt = new Date(Date.parse(st.d0) + i * 864e5); if (dt.getUTCDate() === 1) months.push([i, dt.getUTCMonth() + 1]); }
  const line = `<div class="seal"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${t('seasLine')}"><polygon points="0,${H} ${pts.join(' ')} ${W},${H}"/><polyline points="${pts.join(' ')}"/></svg><span class="max">${fSnow(hi)}</span>
    <div class="mo">${months.map(([i, m]) => `<span style="left:${((i / Math.max(1, n - 1)) * 100).toFixed(1)}%"${i > n * 0.9 ? ' class="end"' : ''}>${S.lang === 'zh' ? `${m}月` : ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]}</span>`).join('')}</div></div>`;
  return `<div class="seasn"><h3 class="sub">${t('seasTitle')}</h3>${chips}${tiles}<h3 class="sub">${t('seasBars', { unit: S.lu === 'imp' ? t('snowIn') : t('snowCm') })}</h3>${bars}<h3 class="sub">${t('seasLine')}</h3>${line}<details class="snote"><summary>${t('seasHow', { when: fDayFull(x.day) })}</summary><p class="note">${t('seasNote', { swe: x.swe == null ? '–' : fRain(x.swe), med: x.med == null ? '–' : fRain(x.med) })}</p></details></div>`;
}
// One day of the snowfall forecast in detail, a card of its own under the chart: the day in three parts, the day's figures,
// the powder score and, inside the first week, hour by hour. A file from before the parts were kept
// (`y.parts` missing) shows nothing.
const stars = (n) => `<span class="pstars" aria-label="${n}/5">${'★'.repeat(n)}<i>${'★'.repeat(5 - n)}</i></span>`;
function snowDayPanel(r, k, li, view, pw, d) {
  const y = r.days[k];
  if (!y?.parts || y.snow[li] == null) return '';
  const lv = r.levels[li];
  const fPct = (p) => (p < 0.05 ? '<5%' : p > 0.95 ? '>95%' : `${Math.round(p * 20) * 5}%`);
  const big = S.lu === 'imp' ? `${Math.round(SN.SNOW_BIG / 25.4)}″` : `${Math.round(SN.SNOW_BIG / 10)} cm`;
  const one = S.lu === 'imp' ? '1″' : '2.5 cm';
  const e = SN.ensDay(view, k, [SN.SNOW_DAY, SN.SNOW_BIG]);
  const lo = e ? Math.min(e.lo, y.snow[li]) : y.lo[li];
  const hi = e ? Math.max(e.hi, y.snow[li]) : y.hi[li];
  const pow = !pw ? '' : `<p class="spow">${pw.stars ? `${stars(pw.stars)} <b>${t('pow.s' + pw.stars)}</b>` : `<b class="muted">${t('pow.none')}</b>`}<span>${t('pow.fresh', { v: fSnow(pw.fresh) })}${pw.why.map((w) => ` · ${t('pow.' + w)}`).join('')}</span></p>`;
  const parts = `<div class="ssum sparts">${y.parts[li].map((v, p) => `<div class="${p === 1 ? 'lift' : ''}"><small>${t('sdPart' + p)}</small><b>${fSnow(v)}</b><em>${t('sdHours' + p)}</em></div>`).join('')}</div>`;
  const ratio = y.swe?.[li] >= 1 && y.snow[li] >= SN.SNOW_DAY ? Math.round(y.snow[li] / y.swe[li]) : null;
  // wind-hold risk, rain and clothing come from the NWS forecast for the top, which reaches seven days
  const ski = L.skiDays(S.data, d, S.ix).find((x) => x.day === y.day && x.n >= 3);
  const mtn = L.daily(S.data, S.ix, d.resort.summitPoint, 8, 16).find((m) => m.day === y.day && m.n >= 3);
  const facts = [
    [t('sdTotal'), `${fSnow(y.snow[li])}${lo != null && hi - lo >= 5 ? ` <small>${fSnowN(lo)}–${fSnow(hi)}</small>` : ''}`],
    e && [t('sdChance'), `≥${one} ${fPct(e.p[0])} <small>≥${big} ${fPct(e.p[1])}</small>`],
    y.tHi?.[li] != null && [t('hiLo'), `${fT0(y.tHi[li])} / ${fT0(y.tLo[li])}`],
    y.gust != null && [t('sdGust'), `${fWind(y.gust)}${y.wind != null ? ` <small>${t('sdWind', { v: fWind(y.wind) })}</small>` : ''}`],
    y.sl && [t('snowLevel'), y.sl[1] - y.sl[0] < 150 ? fElev(y.sl[0]) : `${fElev(y.sl[0]).replace(/ \w+$/, '')}–${fElev(y.sl[1])}`],
    ratio && [t('ratio'), `${ratio}:1 <small>${t(ratio >= 12 ? 'pow.dry' : ratio < 8 ? 'pow.wet' : 'sdMid')}</small>`],
    y.cloud != null && [t('sdCloud'), `${Math.round(y.cloud / 5) * 5}%`],
    ski?.lift && [t('liftRisk'), `<span class="badge ${ski.lift.level === 'high' ? 'nogo' : ski.lift.level === 'mod' ? 'caution' : 'ok'}">${t(ski.lift.level)}</span>`],
  ].filter(Boolean);
  // what to wear up there that day: the layers, hands, face and lens, from the feels-like low, the gusts and the snow
  const wear = (ski?.rain ? `<p class="swear rain">${t(ski.rain === 'all' ? 'rainAll' : 'rainBase')}</p>` : '')
    + (mtn ? `<p class="swear"><b>${t('wearTitle')}</b>${L.clothing(mtn).map((w) => t('w.' + w)).join(' · ')}</p>` : '');
  const dl = `<dl class="sfacts">${facts.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl>`;
  // hour by hour, where the file has the day's hours through to midnight
  const hr = r.hourly;
  const js = (hr?.wind ? hr.water : []).map((_, j) => j).filter((j) => L.dayKey(hr.t0 + j * 36e5) === y.day && hr.temp[li][j] != null);
  let hourly = `<p class="note">${t('sdFar')}</p>`;
  if (js.length && L.hourOf(hr.t0 + js.at(-1) * 36e5) === 23) {
    const top = Math.max(10, ...js.map((j) => hr.snow[li][j] || 0));
    hourly = `<div class="hours shours">${js.map((j) => {
      const h = L.hourOf(hr.t0 + j * 36e5);
      const sn = hr.snow[li][j] || 0;
      const sl = hr.sl[j];
      const night = h < 6 || h >= 18;
      const c = hr.cloud[j];
      const sky = sn >= 0.3 ? '🌨' : (hr.water[j] || 0) > 0.1 ? '🌧' : c == null ? '' : c < 25 ? (night ? '🌙' : '☀️') : c < 65 && !night ? '⛅' : '☁️';
      return `<div class="hcol ${night ? 'night' : ''} ${h === SN.PARTS[0] || h === SN.PARTS[1] ? 'newday' : ''}">
      <div class="hh">${fHour(h)}</div><div class="hk">${sky}</div>
      <div class="ht">${fT0(hr.temp[li][j])}</div><div class="hf">${fT0(SN.feels(hr.temp[li][j], hr.wind[j]))}</div>
      <div class="hbar"><i style="height:${Math.round((sn / top) * 100)}%"></i></div>
      <div class="hs">${sn >= 0.3 ? fSnow(sn).replace(' cm', '') : ''}</div>
      <div class="hl ${sl != null && sl <= lv.elevM ? 'below' : ''}">${sl == null ? '' : S.lu === 'imp' ? (sl * 3.28084 / 1000).toFixed(1) + 'k' : Math.round(sl / 10) * 10}</div>
      <div class="hg">${hr.gust[j] == null ? '' : Math.round(S.lu === 'imp' ? hr.gust[j] / 1.609 : hr.gust[j])}</div>
    </div>`;
    }).join('')}</div>
    <div class="legend"><span>${t('temp')}</span><span>${t('sdFeels')}</span><span class="k snow">${t('snow')} (${S.lu === 'imp' ? 'in' : 'cm'}/h)</span><span>${t('snowLevel')} (${S.lu === 'imp' ? '×1000 ft' : 'm'})</span><span>${t('gust')} (${S.lu === 'imp' ? 'mph' : 'km/h'})</span></div>`;
  }
  // its own card under the chart, named after the day
  return card('snowDay', `${k === 0 ? `${t('today')} · ` : ''}${fDayFull(y.day)} · ${t('lv.' + lv.id)} ${fElev(lv.elevM)}`, `<div class="sday">${pow}${parts}${dl}${wear}${hourly}</div>`);
}
function snowCards(d) {
  loadSnow();
  // From today on: a file from before midnight still begins with yesterday (SN.fromToday).
  const r = SN.fromToday(SNOW.data?.resorts?.[d.id]);
  if (!r) $('#snowsrc').textContent = '';
  if (!r) {
    // Without the snowfall forecast the days cannot be opened; what the NWS forecast says about the top
    // (gusts, wind-hold risk, rain, what to wear) is listed here instead, once the forecast has failed.
    const wait = !(SNOW.failed || SNOW.data);
    const mtn = L.daily(S.data, S.ix, d.resort.summitPoint, 8, 16).filter((m) => m.n >= 3);
    const nws = wait ? '' : `<div class="tablewrap"><table class="daily"><thead><tr><th>${t('day')}</th><th>${t('gust')}</th><th>${t('liftRisk')}</th></tr></thead><tbody>${L.skiDays(S.data, d, S.ix).filter((x) => x.n >= 3).map((x) => `<tr>
      <th>${fDay(x.day)}${x.rain ? `<small class="rain">${t(x.rain === 'all' ? 'rainAll' : 'rainBase')}</small>` : ''}</th><td>${fWind(x.gust)}</td><td>${x.lift ? `<span class="badge ${x.lift.level === 'high' ? 'nogo' : x.lift.level === 'mod' ? 'caution' : 'ok'}">${t(x.lift.level)}</span>` : '–'}</td></tr>`).join('')}</tbody></table></div>
      <ul class="wear">${mtn.map((m) => `<li><b>${fDay(m.day)}</b><p>${L.clothing(m).map((k) => t('w.' + k)).join(' · ')}</p></li>`).join('')}</ul>`;
    return [card('snow', t('snowTitle'), `<p class="muted">${wait ? t('loading') : t('snowNone')}</p>${nws}`), ''];
  }
  const li = S.snowLevel;
  const WIN = [[0, 5], [5, 10], [10, 15]];
  // the resort picked at the top of the page: the three stretches of days as totals
  // With the ensemble on hand (data/snow.json carries it; the page's own fallback does not), ranges are
  // the middle 80 % of its members and each stretch says the chance of SNOW_BIG or more. Without it, the
  // lowest and highest model as before.
  const ens = SNOW.data.ens;
  const view = ens?.at && Date.now() - ens.at < ENS_STALE_MS ? SN.ensView(ens.resorts?.[d.id], r, li) : null;
  const big = S.lu === 'imp' ? `${Math.round(SN.SNOW_BIG / 25.4)}″` : `${Math.round(SN.SNOW_BIG / 10)} cm`;
  const one = S.lu === 'imp' ? '1″' : '2.5 cm';
  const fPct = (p) => (p < 0.05 ? '<5%' : p > 0.95 ? '>95%' : `${Math.round(p * 20) * 5}%`);
  // a range that always holds the figure shown beside it
  const span = (v, e, lo, hi) => (e ? [Math.min(e.lo, v), Math.max(e.hi, v)] : [lo, hi]);
  const cell = (w, e, first) => {
    if (w.total == null) return '–';
    const [lo, hi] = span(w.total, e, w.lo, w.hi);
    return first || lo == null || hi - lo < 5 ? fSnow(w.total) : `${fSnowN(lo)}–${fSnow(hi)}`;
  };
  const sums = `<div class="ssum">${WIN.map(([a, b], k) => {
    const e = SN.ensWindow(view, a, b, [SN.SNOW_BIG]);
    return `<div class="${k ? '' : 'first'}"><small>${t('snowD' + (k + 1))}</small><b>${cell(SN.snowWindow(r, li, a, b), e, !k)}</b>${e ? `<em>≥${big} ${fPct(e.p[0])}</em>` : ''}</div>`;
  }).join('')}</div>`;
  // one sentence: the largest snow of the next ten days, or that there is none
  const st = SN.snowStory(r, li);
  const lvName = t('lv.' + r.levels[li].id);
  let story;
  if (!st) story = t('snowStory.none', { lv: lvName, v: one });
  else {
    const e = SN.ensWindow(view, st.from, st.to + 1, [SN.SNOW_BIG]);
    const [lo, hi] = e ? span(st.total, e) : [];
    const day = (k) => fDay(r.days[k].day);
    story = t('snowStory.snow', { when: st.from === st.to ? day(st.from) : t('snowStory.to', { a: day(st.from), b: day(st.to) }), lv: lvName, v: fSnow(st.total) })
      + (e && hi - lo >= 5 ? t('snowStory.range', { lo: fSnowN(lo), hi: fSnow(hi) }) : '')
      + (e ? t('snowStory.chance', { v: big, p: fPct(e.p[0]) }) : '')
      + (st.wet ? t('snowStory.wet') : '') + t('snowStory.end');
  }
  story = `<p class="sstory">${story}</p>`;
  const chips = `<div class="chips">${r.levels.map((l, k) => `<button data-act="snowLevel" data-v="${k}" class="${k === li ? 'on' : ''}">${t('lv.' + l.id)} ${fElev(l.elevM)}</button>`).join('')}</div>`;
  // this resort: one bar a day, with the lowest and highest model as a thin line
  const top = Math.max(25, ...r.days.map((y) => (y.snow[li] || 0) * 1.5));
  const pct = (v) => Math.min(100, Math.round((v / top) * 100));
  const narrow = dtf('narrow', { weekday: 'narrow' });
  const dom = dtf('dom', { day: 'numeric' });
  const sel = r.days.findIndex((y) => y.day === S.snowDay); // -1: no day open
  const pw = r.days.map((_, k) => SN.powder(r, k, li));
  const bars = `<div class="sbars">${r.days.map((y, k) => {
    const v = y.snow[li];
    const ms = dayMs(y.day);
    const wd = snowWd.format(ms);
    const kind = SN.dayKind(y, li);
    const e = v == null ? null : SN.ensDay(view, k, [SN.SNOW_DAY]);
    const [lo, hi] = v == null ? [] : span(v, e, y.lo[li], y.hi[li]);
    const chance = e && e.p[0] >= 0.1 ? Math.round(e.p[0] * 20) * 5 : 0;
    return `<div role="button" tabindex="0" data-act="snowDay" data-v="${y.day}" aria-pressed="${k === sel}" class="sb ${k === sel ? 'sel' : ''} ${k === 0 ? 'now' : ''} ${k === 5 || k === 10 ? 'cut' : ''} ${wd === 'Sat' || wd === 'Sun' ? 'we' : ''}" title="${fDayFull(y.day)}: ${v == null ? '–' : `${fSnow(v)} (${fSnow(lo)}–${fSnow(hi)})`}${kind === 'mix' || kind === 'rain' ? ` · ${t('snowK.' + kind)}` : ''}${e ? ` · ≥${one} ${fPct(e.p[0])}` : ''}">
      ${pw.some(Boolean) ? `<span class="sq">${pw[k]?.stars >= 3 ? `${pw[k].stars}★` : ''}</span>` : ''}<span class="sv ${kind || ''}">${v == null ? '' : v >= 2.5 ? fSnowN(v) : kind === 'rain' ? '🌧' : ''}</span>
      <div class="sbar">${v == null ? '' : `<i class="${kind || ''}" style="height:${pct(v)}%;opacity:${snowOpacity(k)}"></i>${(e || y.n > 1) && hi - lo >= 5 ? `<u style="bottom:${pct(lo)}%;height:${Math.max(0, pct(hi) - pct(lo))}%"></u>` : ''}`}</div>
      <span class="sd">${(k === 0 && t('snowToday')) || narrow.format(ms)}</span><span class="sdd">${dom.format(ms).replace(/\D/g, '')}</span>${view ? `<span class="sp">${chance || ''}</span>` : ''}</div>`;
  }).join('')}</div>
  <div class="legend skey"><span><i class="snow"></i>${t('snowK.snow', { v: big })}</span><span><i class="big"></i>${t('snowK.big', { v: big })}</span><span><i class="mix"></i>${t('snowK.mix')}</span>${pw.some(Boolean) ? `<span class="tap">${t('snowTap')}</span>` : ''}</div>`;
  const used = SN.SNOW_MODELS.filter((m) => r.models[m.id]).map((m) => m.name).join(', ');
  const stale = Date.now() - SNOW.data.at > SNOW_STALE_MS;
  const note = `<details class="snote"><summary>${t('snowHow')}</summary><p class="note">${t('snowNote', { unit: S.lu === 'imp' ? t('snowIn') : t('snowCm') })}${t(view ? 'snowNoteEns' : 'snowNoteModels', { n: view?.n, v: one })}${t('snowNoteEnd')}${pw.some(Boolean) ? t('powNote') : ''} ${t('liftNote', { dest: esc(nm(d.name)) })} ${t('rainNote')}</p></details>`;
  // Which models and where they come from goes in the page footer, with the other sources.
  $('#snowsrc').innerHTML = `${t('snowSrc', { models: used, when: fWhen(SNOW.data.at) })} <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo.com</a> (CC BY 4.0)`;
  const tag = stale ? `<span class="tag bad">${t('srcStaleTag', { v: fAgo(SNOW.data.at) })}</span>` : '';
  return [card('snow', `${esc(nm(d.name))} · ${t('snowTitle')}`, chips + story + sums + bars + note, tag), sel < 0 ? '' : snowDayPanel(r, sel, li, view, pw[sel], d)];
}
function viewResort() {
  const d = dest();
  const cams = `<div class="rcams">${d.resort.cams.map((c, i) => `<figure>${S.camsLoaded.has(i)
    ? `<iframe src="${esc(c.embed)}" title="${esc(nm(c.name))}" allow="autoplay; fullscreen" allowfullscreen loading="lazy"></iframe>`
    : `<button class="load" data-act="rcam" data-v="${i}">▶ ${t('camLoad')}</button>`}<figcaption>${esc(nm(c.name))}</figcaption></figure>`).join('')}</div>`;
  const k = d.resort.links;
  const links = `<div class="links"><a href="${k.lifts}" target="_blank" rel="noopener">${t('lifts')} ↗</a><a href="${k.snow}" target="_blank" rel="noopener">${t('snowReport')} ↗</a><a href="${k.cams}" target="_blank" rel="noopener">${t('allCams')} ↗</a></div>`;
  // Measured snow at the SNOTEL stations nearby, next to the forecast above.
  const sn = S.data.snotel?.stations || [];
  const snAt = Math.max(0, ...sn.map((x) => x.at || 0));
  const cfg = (id) => (d.resort.snotel || []).find((x) => x.id === id);
  const obs = snAt ? `<div class="tablewrap"><table class="daily"><thead><tr><th>${t('obsStation')}</th><th>${t('obsDepth')}</th><th>${t('obs24')}</th><th>${t('obs48')}</th><th>${t('obsWater')}</th><th>${t('temp')}</th></tr></thead><tbody>${sn.filter((x) => x.at && cfg(x.id)).map((x) => `<tr>
    <th>${esc(cfg(x.id).name)}<small>${esc(nm(cfg(x.id).where))} · ${fElev(cfg(x.id).elevFt / 3.28084)}</small></th><td>${fSnow(x.depth)}</td><td>${fDelta(x.d24)}</td><td>${fDelta(x.d48)}</td><td>${x.water24 == null ? '–' : fRain(Math.max(0, x.water24))}</td><td>${fT0(x.temp)}</td></tr>`).join('')}</tbody></table></div><p class="note">${t('obsNote', { when: fWhen(snAt) })}</p>` : `<p class="muted">${t('obsNone')}</p>`;
  const stObs = S.data.status.snotel;
  const obsCard = (d.resort.snotel || []).length ? card('obs', `${t('obsTitle')} · SNOTEL`, obs + (folded.has('obs') ? '' : seasonHtml(d)), stObs?.ok === false ? `<span class="tag bad">${stObs.dataAt ? t('srcStaleTag', { v: fAgo(stObs.dataAt) }) : t('loadFail')}</span>` : '') : '';
  // Everything about the mountain: the forecast (a day opens with its snow, wind, wind-hold risk and what to
  // wear), what the stations measured, the cameras.
  const [snow, day] = snowCards(d);
  return snow + day + smapCard() + obsCard + card('rcams', t('resortCams'), cams) + card('links', t('official'), links);
}

// ----- dialogs -----
// A token typed but not yet saved. Kept so that redrawing the dialog, or closing it by a click outside, does not lose it.
let tokenDraft = '';
// Every dialog closes the same way: the × pinned to its top right corner, a click outside, or Escape.
const dhead = (title) => `<div class="dhead"><h2>${title}</h2><button class="icon" aria-label="${t('close')}">${IC.x}</button></div>`;
// Closing the settings with such a token asks first, inside the dialog, whether to save it.
let closeAsk = false;
function closeDlg() {
  const d = $('#dlg');
  if (!d.querySelector('#token') || !tokenDraft.trim()) return d.close();
  closeAsk = true;
  openSettings();
  d.querySelector('.confirm').scrollIntoView({ block: 'nearest' });
}
function openSettings() {
  const v = S.vehicle;
  const chk = (k, label) => `<label class="chk"><input type="checkbox" data-change="veh" data-v="${k}" ${v[k] ? 'checked' : ''}>${label}</label>`;
  $('#dlg').innerHTML = `<form method="dialog">${dhead(t('settings'))}
    <h3>${t('theme')}</h3>${seg('themeSet', S.theme, [['auto', t('th.auto')], ['light', t('th.light')], ['dark', t('th.dark')]])}
    <h3>${t('lang')}</h3>${seg('lang', S.lang, [['zh', '中', t('tip.zh')], ['en', 'EN', t('tip.en')]])}
    <h3>${t('units')}</h3><div class="segs">${seg('tu', S.tu, [['C', '°C', t('tip.C')], ['F', '°F', t('tip.F')]])}${seg('lu', S.lu, [['imp', 'in·ft', t('tip.imp')], ['met', 'cm·m', t('tip.met')]])}</div>
    <h3>${t('vehicle')}</h3>${seg('drive', v.drive, [['awd', t('awd')], ['2wd', t('twd')]])}<div class="chks">${chk('snowTires', t('snowTires'))}${chk('chains', t('chains'))}${chk('ev', t('ev'))}</div>
    <h3>${t('syncTitle')}</h3><p class="note">${t('syncHelp')} <a href="https://github.com/settings/tokens/new?scopes=gist&description=Tahoe%20Trip%20Planner" target="_blank" rel="noopener">${t('makeToken')} ↗</a></p>
    ${account.hasToken() ? `<p><span class="tag ${account.status()}">${t('sync.' + account.status())}</span> <button type="button" class="ghost" data-act="disconnect">${t('disconnect')}</button></p>${account.status() === 'err' ? `<p class="note">${syncWhy()}</p>` : ''}`
      : `<div class="add"><input id="token" type="password" autocomplete="off" placeholder="${t('tokenPh')}" value="${esc(tokenDraft)}"><button type="button" data-act="connect">${t('save')}</button></div>`}
    <h3>${t('al.title')}</h3><p class="note">${t('al.help')}</p>${alertSettings()}
    ${closeAsk && !account.hasToken() ? `<div class="confirm" role="alert"><p>${t('unsaved')}</p><button type="button" data-act="connect">${t('save')}</button><button type="button" class="ghost" data-act="discard">${t('discard')}</button></div>`
      : ''}</form>`;
  if (!$('#dlg').open) $('#dlg').showModal();
}
// Why the sync failed, in words: the token was rejected, lacks the gist permission, or GitHub was unreachable.
function syncWhy() {
  const e = account.error();
  const code = +(/GitHub (\d+)/.exec(e) || [])[1];
  return `${t(code === 401 ? 'syncWhy.token' : code === 403 || code === 404 ? 'syncWhy.scope' : code ? 'syncWhy.github' : 'syncWhy.net')} <span class="muted">(${esc(e)})</span>`;
}
function alertSettings() {
  const why = alerts.blocker();
  if (why !== 'ok') return `<p><span class="tag bad">${t({ unsupported: 'al.unsupported', denied: 'al.denied', token: 'al.needToken' }[why])}</span></p>`;
  const id = gist.id();
  // On GitHub Pages the repository is known from the address, so the secrets page can be linked directly.
  const m = /^([^.]+)\.github\.io$/.exec(location.hostname);
  const repo = m && location.pathname.split('/')[1];
  return `<p><span class="tag ok">${t(alerts.enabled() ? 'al.thisOn' : 'al.ready')}</span> <button type="button" class="ghost" data-act="alertTest">${t('al.test')}</button></p>
    ${id ? `<p class="note">${t('al.secret')}${repo ? ` <a href="https://github.com/${m[1]}/${repo}/settings/secrets/actions/new" target="_blank" rel="noopener">${t('al.openSecrets')} ↗</a>` : ''}</p>
    <div class="add"><input id="gistId" readonly value="${esc(id)}" aria-label="ALERT_GIST_ID"><button type="button" data-act="alertCopy">${t('al.copy')}</button></div>` : ''}`;
}
function openCam(i) {
  const c = S.data.cams[i];
  const set = camSet(c);
  stopLive();
  $('#dlg').innerHTML = `<form method="dialog" class="camdlg">${dhead(`${esc(c.name)} <small>${esc(c.place)}</small>`)}<div id="camView"><img alt="${esc(c.name)}" src="${esc(c.img)}?t=${Date.now()}"></div>
    <p class="note" id="camMsg" role="status" hidden></p>
    ${set.length > 1 ? `<div class="chips">${set.map((x) => `<button type="button" data-act="cam" data-v="${S.data.cams.indexOf(x)}" class="${x === c ? 'on' : ''}" aria-pressed="${x === c}">${esc(x.name)}</button>`).join('')}</div>` : ''}
    <div class="links">${c.stream ? `<button type="button" id="camLive" data-act="camLive" data-v="${i}">▶ ${t('openStream')}</button>` : ''}</div></form>`;
  if (!$('#dlg').open) $('#dlg').showModal();
}

// Live stream of a roadside camera, played inside the camera dialog.
// Caltrans serves the streams from several servers and any single request (the playlist or a piece of video)
// is refused with 403 about one time in three, whichever camera it is. Opening the address in a new tab gave
// the browser's error page whenever the first request was the unlucky one, so the stream is played here with
// a player that simply asks again. hls.js is used where the browser can run it; iPhones play it natively.
// A refusal carries no CORS header, so the player cannot tell it from a stream that does not exist; it gives
// up when nothing is playing after LIVE_WAIT_MS and the still picture comes back with a button to try again.
const LIVE_WAIT_MS = 25000;
const LIVE = { hls: null, loading: null, timer: 0, run: 0 };
const LIVE_RETRY = { maxNumRetry: 6, retryDelayMs: 300, maxRetryDelayMs: 1500, backoff: 'linear', shouldRetry: (cfg, n) => n < cfg.maxNumRetry };
const livePolicy = (ms) => ({ default: { maxTimeToFirstByteMs: 10000, maxLoadTimeMs: ms, timeoutRetry: { maxNumRetry: 2, retryDelayMs: 0, maxRetryDelayMs: 0 }, errorRetry: LIVE_RETRY } });
function loadHls() {
  if (window.Hls) return Promise.resolve();
  return (LIVE.loading ||= new Promise((res, rej) => {
    document.head.append(Object.assign(document.createElement('script'), { src: 'js/vendor/hls.light.min.js', onload: res, onerror: () => { LIVE.loading = null; rej(); } }));
  }));
}
function stopLive() {
  LIVE.run++;
  clearTimeout(LIVE.timer);
  LIVE.hls?.destroy();
  LIVE.hls = null;
  const v = $('#camView video');
  if (v) { v.pause(); v.removeAttribute('src'); v.load(); }
}
async function playLive(i) {
  const c = S.data.cams[i];
  const view = $('#camView');
  const msg = $('#camMsg');
  const btn = $('#camLive');
  if (!c?.stream || !view) return;
  stopLive();
  const run = LIVE.run;
  const say = (k) => { msg.textContent = k ? t(k) : ''; msg.hidden = !k; };
  // Back to the still picture, with the button offering another try.
  const fail = () => {
    if (run !== LIVE.run) return;
    stopLive();
    view.innerHTML = `<img alt="${esc(c.name)}" src="${esc(c.img)}?t=${Date.now()}">`;
    say('streamFail');
    btn.hidden = false;
    btn.textContent = `▶ ${t('streamRetry')}`;
  };
  btn.hidden = true;
  say('streamWait');
  view.innerHTML = `<video controls autoplay muted playsinline poster="${esc(c.img)}"></video>`;
  const video = view.firstChild;
  const giveUp = setTimeout(fail, LIVE_WAIT_MS);
  video.addEventListener('playing', () => { clearTimeout(giveUp); if (run === LIVE.run) say(''); });
  await loadHls().catch(() => {});
  if (run !== LIVE.run) return;
  if (window.Hls?.isSupported()) {
    const hls = (LIVE.hls = new window.Hls({ manifestLoadPolicy: livePolicy(20000), playlistLoadPolicy: livePolicy(20000), fragLoadPolicy: livePolicy(60000) }));
    hls.on(window.Hls.Events.ERROR, (_, d) => { if (d.fatal) fail(); });
    hls.loadSource(c.stream);
    hls.attachMedia(video);
  } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
    let tries = 0;
    video.addEventListener('error', () => {
      if (run !== LIVE.run) return;
      if (++tries > LIVE_RETRY.maxNumRetry) return fail();
      LIVE.timer = setTimeout(() => { video.src = c.stream; video.play().catch(() => {}); }, 400);
    });
    video.src = c.stream;
  } else fail();
}
$('#dlg').addEventListener('close', stopLive);
$('#dlg').addEventListener('input', (e) => { if (e.target.id === 'token') tokenDraft = e.target.value; });
// A click outside a dialog closes it. The dialog element covers only its own box, so a click that
// lands on it but outside that box is on the backdrop. The press must start outside too, so dragging the
// video's controls out of the box and letting go there does not close it.
let dlgDownOutside = false;
const outsideDlg = (e) => {
  const d = $('#dlg');
  if (e.target !== d) return false;
  const r = d.getBoundingClientRect();
  return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
};
$('#dlg').addEventListener('pointerdown', (e) => { dlgDownOutside = outsideDlg(e); });
$('#dlg').addEventListener('click', (e) => { if (dlgDownOutside && outsideDlg(e)) closeDlg(); dlgDownOutside = false; });
// Escape and the dialog's own close button go the same way.
$('#dlg').addEventListener('cancel', (e) => { e.preventDefault(); closeDlg(); });
$('#dlg').addEventListener('submit', (e) => { e.preventDefault(); closeDlg(); });
$('#dlg').addEventListener('close', () => { closeAsk = false; });

// ---------- sharing ----------
// A link to the view on the verdict tab, from the button in the corner of the verdict card. Phones and tablets hand it to the system share sheet; elsewhere it
// is copied, which is what a share sheet on a computer mostly ends in anyway.
function shareView(btn) {
  const d = dest();
  const url = `${location.origin}${location.pathname}?${shareQuery(S)}`;
  const text = [nm(d.name), t(S.direction), S.depart === 'now' ? '' : `${fDayFull(S.depart.day)} ${fHour(S.depart.h)}`].filter(Boolean).join(' · ');
  const done = (k) => {
    const label = btn.querySelector('span');
    if (!label) return;
    label.textContent = t(k);
    setTimeout(() => { if (label.isConnected) label.textContent = t('share'); }, 2500);
  };
  const copy = () => copyText(url).then(() => done('shareCopied'), () => done('shareFail'));
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    navigator.share({ title: 'Tahoe Trip Planner', text, url }).catch((e) => { if (e?.name !== 'AbortError') copy(); }); // closing the sheet is not a failure
  } else copy();
}
// The clipboard API needs a secure page and permission; the old selection-based copy covers the rest.
async function copyText(s) {
  try { await navigator.clipboard.writeText(s); return; } catch { /* fall through */ }
  const ta = Object.assign(document.createElement('textarea'), { value: s, readOnly: true });
  ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.append(ta);
  ta.select();
  const ok = document.execCommand('copy');
  ta.remove();
  if (!ok) throw new Error('copy');
}

// ---------- events ----------
const setPref = (k, v) => { S[k] = v; store.set(k, v); };
// Enter or Space on something that is a button by role only (a day of the snowfall chart).
document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[role="button"][data-act]')) { e.preventDefault(); e.target.click(); }
});
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const v = b.dataset.v;
  if (b.dataset.act === 'share') return shareView(b);
  S.shareGone = false; // the note about an expired link has been seen once the reader does anything
  switch (b.dataset.act) {
    // These three live in the settings dialog, which is redrawn in place.
    case 'lang': case 'tu': case 'lu': setPref(b.dataset.act, v); if (b.closest('#dlg')) { t = makeT(S.lang); openSettings(); } break;
    case 'themeSet': setPref('theme', v); t = makeT(S.lang); openSettings(); break;
    case 'direction': setPref('direction', v); break;
    case 'mode': { // the next full hour, which after 23:00 is midnight tomorrow
      const next = Date.now() + 36e5;
      S.depart = v === 'now' ? 'now' : { day: L.dayKey(next), h: L.hourOf(next) };
      break;
    }
    case 'wk': { const [dir, day, h] = v.split('|'); setPref('direction', dir); S.depart = { day, h: +h }; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    case 'hour': S.depart = { day: S.depart === 'now' ? L.dayKey(Date.now()) : S.depart.day, h: +v }; break;
    case 'alertGo': { const ms = alerts.plan(S.destId, S.direction)?.departMs; if (ms) S.depart = { day: L.dayKey(ms), h: L.hourOf(ms) }; break; } // the watched departure, from the green tag
    case 'snowLevel': S.snowLevel = +v; break;
    case 'obsSt': S.obsSt = +v; break;
    case 'smap': S.smap = v; break;
    case 'snowDay': S.snowDay = S.snowDay === v ? null : v; break; // a second tap closes it
    case 'quotaSeen': store.set('quotaSeen', b.dataset.v); renderChrome(); return;
    case 'refresh': b.classList.add('spin'); chainForce = true; loadData(); if (account.hasToken()) account.sync(); return;
    case 'settings': t = makeT(S.lang); return openSettings();
    case 'cam': return openCam(+v);
    case 'camLive': return playLive(+v);
    case 'rcam': S.camsLoaded.add(+v); break;
    case 'foodOpen': S.foodOpenOnly = !S.foodOpenOnly; break;
    case 'mapLayer': S.mapShow[v] = !S.mapShow[v]; store.set('mapShow', S.mapShow); break;
    case 'fold': {
      const sec = b.closest('.card');
      const open = folded.has(v);
      open ? folded.delete(v) : folded.add(v);
      store.set('folded', [...folded]);
      sec.classList.toggle('collapsed', !open);
      sec.querySelector('.fold').setAttribute('aria-expanded', open);
      const body = sec.querySelector('.cbody');
      if (!open && v === 'rcams') { S.camsLoaded.clear(); body.innerHTML = ''; } // stop the streams
      if (!open && v === 'map') { destroyMap(); body.innerHTML = ''; }
      if (!open && v === 'smap') { destroySmap(); body.innerHTML = ''; }
      if (open && !body.innerHTML.trim()) break; // was rendered collapsed: build it now
      const fa = $('.foldall'); // keep the fold-all button in step without a full render
      if (fa) fa.outerHTML = foldAllBtn(cardKeys());
      return;
    }
    case 'foldAll': { // unfolds only when every card is already folded
      const keys = cardKeys();
      const open = keys.every((k) => folded.has(k));
      for (const k of keys) open ? folded.delete(k) : folded.add(k);
      store.set('folded', [...folded]);
      if (!open) S.camsLoaded.clear(); // stop the streams
      break;
    }
    case 'drive': S.vehicle.drive = v; store.set('vehicle', S.vehicle); openSettings(); break;
    case 'connect': { const tok = $('#token').value; if (tok.trim()) { const ask = closeAsk; tokenDraft = ''; closeAsk = false; account.connect(tok).then(() => (ask && account.status() !== 'err' ? $('#dlg').close() : openSettings())); } return; }
    case 'discard': tokenDraft = ''; closeAsk = false; $('#dlg').close(); return;
    case 'disconnect': account.disconnect(); return openSettings();
    case 'alertOn': { // asks for notification permission, so it has to start inside this tap
      const h = pickedHour();
      if (!h) break;
      if (alerts.blocker() !== 'ok') return openSettings();
      S.alertErr = false;
      alerts.set(S.destId, S.direction, { departMs: h.ms }, { lang: S.lang, vehicle: S.vehicle }).catch(() => { S.alertErr = true; }).finally(() => { if (alerts.blocker() !== 'ok') openSettings(); render(); });
      return;
    }
    case 'alertOff': S.alertErr = false; alerts.clear(S.destId, S.direction).catch(() => { S.alertErr = true; }).finally(render); return;
    case 'alertTest': alerts.test(t('al.testTitle'), t('al.testBody')).catch(() => openSettings()); return;
    case 'alertCopy': $('#gistId').select(); copyText($('#gistId').value).then(() => { b.textContent = t('al.copied'); }, () => {}); return;
    default: return;
  }
  render();
});
document.addEventListener('change', (e) => {
  const el = e.target.closest('[data-change]');
  if (!el) return;
  S.shareGone = false;
  switch (el.dataset.change) {
    case 'day': S.depart = { day: el.value, h: hourOn(el.value, S.depart === 'now' ? 8 : S.depart.h) }; break;
    case 'hour': S.depart = { day: S.depart === 'now' ? L.dayKey(Date.now()) : S.depart.day, h: +el.value }; break;
    case 'dest': switchDest(el.value); break;
    case 'veh': S.vehicle[el.dataset.v] = el.checked; store.set('vehicle', S.vehicle); break;
    default: return;
  }
  render();
});
window.addEventListener('hashchange', () => {
  let k = location.hash.slice(1);
  if (k === 'weather') k = 'roads'; // an old link to the tab that is now a card there
  if (TABS.includes(k)) { S.tab = k; render(); window.scrollTo(0, 0); liveChain(); }
});
account.subscribe(() => { if ($('#dlg').open && $('#token') == null && $('#dlg h3')) openSettings(); });
alerts.subscribe(() => { if (S.tab === 'verdict' && S.data) softRender(); });
// The same link, while the page is already open: a tapped alert (sw.js) asks for the view of its departure.
function openView(url) {
  const v = parseShare(new URL(url, location.href).search, DEST_IDS);
  if (!v) return;
  const moved = v.destId && v.destId !== S.destId;
  if (moved) { destroyMap(); S.destId = v.destId; S.data = null; S.ix = null; S.chainLiveAt = null; S.camsLoaded.clear(); }
  if (v.direction) S.direction = v.direction;
  S.shareGone = false;
  // The forecast on hand may be an old one (the page was asleep) that does not reach the hour asked for yet:
  // the departure is settled here only when that forecast has the hour, otherwise by the load started below.
  if (v.depart) { S.depart = v.depart; sharedCheck = true; if (S.ix?.hours.some((x) => x.day === v.depart.day && x.h === v.depart.h)) checkShared(); }
  S.tab = 'verdict';
  // The tabs are links to #name and follow hashchange: keep the address on the tab now shown, or the tab
  // that was open before could not be reached again with one tap.
  try { history.replaceState(null, '', location.pathname + '#verdict'); } catch { /* keep the address as it is */ }
  render();
  window.scrollTo(0, 0);
  loadData();
}
// The view a tapped alert left for this page (see sw.js), taken once and only while it is fresh.
const OPEN_KEY = new URL('__open', location.href).href;
const OPEN_FRESH_MS = 2 * 6e4;
async function takeOpen() {
  try {
    const hit = await caches.match(OPEN_KEY);
    if (!hit) return null;
    for (const k of await caches.keys()) await (await caches.open(k)).delete(OPEN_KEY);
    const { url, at } = await hit.json();
    return Date.now() - at < OPEN_FRESH_MS ? url : null;
  } catch { return null; }
}
const openPending = () => takeOpen().then((url) => { if (url) openView(url); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { loadData(); if (account.hasToken()) account.sync(); alerts.refresh(); openPending(); } });
setInterval(() => { if (!document.hidden) loadData(); }, 5 * 6e4);
// If the device switches to the scheme that was pinned by hand, go back to following the device.
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
  if (S.theme === (e.matches ? 'dark' : 'light')) { setPref('theme', 'auto'); renderChrome(); }
  drawMap();
  drawSmap();
});

window.addEventListener('online', () => { loadData(); if (account.hasToken()) account.sync(); });
if ('serviceWorker' in navigator) {
  // On the very first visit the worker takes over after the data was already fetched; fetch once more so a copy is saved.
  // A request still on its way was sent before the worker took over and is not saved, so wait for it first.
  navigator.serviceWorker.addEventListener('controllerchange', () => Promise.resolve(loading?.p).then(() => loadData()));
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.type === 'open') { takeOpen(); openView(e.data.url); } });
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('offline', e));
}

render();
loadData();
openPending();
if (account.hasToken()) account.sync().then(() => alerts.refresh());
