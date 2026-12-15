// Snowfall for the next 15 days at each resort, from several weather models. Pure: no DOM, no network.
// Used by the fetch script (which writes data/snow.json) and by the page when that file is missing or old.
//
// The models are read through Open-Meteo (https://open-meteo.com, CC BY 4.0, free for non-commercial use,
// no key). Its own `snowfall` is the precipitation times a fixed 7:1 whatever the temperature, and one grid
// cell gives the top and the bottom of a mountain the same precipitation, so neither is used as is. From
// each model only the water (mm per hour), the temperature and the freezing level are taken, and the snow
// is worked out here for three elevations of each resort:
//   1. temperature at the elevation: the model's, moved along a fixed lapse rate;
//   2. rain or snow: the snow level is taken 300 m under the freezing level (the model's own, or where the
//      model has none, the height at which the lapse rate reaches 0 °C); precipitation turns from rain to
//      snow across 300 m centred on it;
//   3. snow-to-water ratio from the temperature at the elevation: 7:1 at freezing, 11:1 at -5 °C, 15:1 at
//      -10 °C, never above 16:1 (Sierra snow is on the wet side);
//   4. a factor per model for terrain, 1 until measured snow says otherwise (TERRAIN).
// The figures are starting values taken from general practice, not yet checked against the SNOTEL stations.
import { dayKey, hourOf } from './logic.js';

const H = 36e5;
export const SNOW_DAYS = 15;
export const SNOW_HOURS = 168; // hour by hour for the first week; further out an hour means nothing
export const LAPSE = 6 / 1000; // °C per metre
const SL_UNDER = 300; // snow level this far under the freezing level, m
const SL_BAND = 300; // rain turns to snow across this much height, m
// A day in three parts, by the Pacific hour: before the lifts open, while they run, after they close.
export const PARTS = [8, 16];

// `om` is the model's name at Open-Meteo. `nws` is the National Weather Service grid forecast the rest of
// the app already fetches (forecaster-edited, 7 days); it joins as one more model.
export const SNOW_MODELS = [
  { id: 'hrrr', om: 'gfs_hrrr', name: 'HRRR' },
  { id: 'nbm', om: 'ncep_nbm_conus', name: 'NBM' },
  { id: 'nws', name: 'NWS' },
  { id: 'ecmwf', om: 'ecmwf_ifs025', name: 'ECMWF' },
  { id: 'gfs', om: 'gfs_seamless', name: 'GFS' },
  { id: 'gem', om: 'gem_seamless', name: 'GEM' },
  { id: 'icon', om: 'icon_seamless', name: 'ICON' },
];
export const TERRAIN = { hrrr: 1, nbm: 1, nws: 1, ecmwf: 1, gfs: 1, gem: 1, icon: 1 };
// How much each model counts on day `d` (0 = today). The high-resolution and bias-corrected ones lead at
// first; from the second week only the global models reach that far.
export function weight(id, d) {
  if (id === 'hrrr') return 3;
  if (id === 'nbm' || id === 'nws') return d < 7 ? 3 : 2;
  if (id === 'ecmwf') return d < 2 ? 2 : 3;
  if (id === 'gfs') return d < 2 ? 1 : 2;
  return 1;
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const r1 = (v) => Math.round(v * 10) / 10;
export const ratio = (tC) => clamp(7 - 0.8 * tC, 5, 16);
// Share of the precipitation that falls as snow at `elev`, given the snow level.
export const snowShare = (elev, snowLevel) => clamp((elev - (snowLevel - SL_BAND / 2)) / SL_BAND, 0, 1);
// One hour of one model at one elevation: mm of new snow (depth), mm of water that falls as snow (swe) and as rain, the
// temperature there, and the snow level.
//   q mm of water, t °C at `at` metres, fl the model's freezing level or sl its snow level (either may be null)
export function hourAt(elev, { q, t, at, fl, sl }) {
  const temp = t + (at - elev) * LAPSE;
  const level = sl ?? (fl ?? at + t / LAPSE) - SL_UNDER;
  const share = snowShare(elev, level);
  return { snow: (q || 0) * share * ratio(temp), swe: (q || 0) * share, rain: (q || 0) * (1 - share), temp, level, q: q || 0 };
}

// The elevations of a resort, top first.
export const levelsOf = (dest) => ['top', 'mid', 'base'].map((id) => ({ id, elevM: dest.resort.elev[id] }));

// One request for every resort and model: hourly, 16 days, at each resort's top elevation.
export function omUrl(dests) {
  const pt = (d) => d.route.points.find((p) => p.id === d.resort.summitPoint);
  const q = new URLSearchParams({
    latitude: dests.map((d) => pt(d).lat).join(','),
    longitude: dests.map((d) => pt(d).lon).join(','),
    elevation: dests.map((d) => d.resort.elev.top).join(','),
    hourly: 'temperature_2m,precipitation,freezing_level_height,wind_speed_10m,wind_gusts_10m,cloud_cover',
    models: SNOW_MODELS.filter((m) => m.om).map((m) => m.om).join(','),
    forecast_days: '16',
    timeformat: 'unixtime',
    timezone: 'GMT',
  });
  return `https://api.open-meteo.com/v1/forecast?${q.toString().replaceAll('%2C', ',')}`;
}

// A model's forecast as hourly arrays from `t0`: { t0, at (m), temp, qpf, fl?, sl?, wind?, gust? (km/h), cloud? (%) }.
// Open-Meteo answers with one object per place (a bare object when there is one place), each field named
// `<variable>_<model>`; a model that does not have a variable sends nulls.
export function omSeries(json, dests) {
  const list = Array.isArray(json) ? json : [json];
  if (list.length !== dests.length || list.some((x) => !x?.hourly?.time?.length)) throw new Error('unexpected answer from Open-Meteo');
  const out = {};
  dests.forEach((d, i) => {
    const h = list[i].hourly;
    const at = d.resort.elev.top;
    out[d.id] = {};
    for (const m of SNOW_MODELS) {
      if (!m.om) continue;
      const temp = h[`temperature_2m_${m.om}`];
      const qpf = h[`precipitation_${m.om}`];
      const fl = h[`freezing_level_height_${m.om}`];
      if (!temp || !qpf || !temp.some((v) => v != null)) continue;
      out[d.id][m.id] = { t0: h.time[0] * 1000, at, temp, qpf, fl: fl?.some((v) => v != null) ? fl : null, wind: h[`wind_speed_10m_${m.om}`] || null, gust: h[`wind_gusts_10m_${m.om}`] || null, cloud: h[`cloud_cover_${m.om}`] || null };
    }
  });
  return out;
}
// The NWS grid forecast of a destination's summit point (from its data file) in the same shape.
export function nwsSeries(data, dest) {
  const w = data?.weather?.[dest.resort.summitPoint];
  if (!w?.temp || !w.qpf || w.elevM == null) return null;
  return { t0: data.t0, at: w.elevM, temp: w.temp, qpf: w.qpf, sl: w.snowLevel || null, wind: w.wind || null, gust: w.gust || null, cloud: w.sky || null };
}

function weightedMedian(pairs) {
  const p = pairs.filter((x) => x.w > 0).sort((a, b) => a.v - b.v);
  const total = p.reduce((s, x) => s + x.w, 0);
  let acc = 0;
  for (let i = 0; i < p.length; i++) {
    acc += p[i].w;
    if (acc > total / 2) return p[i].v;
    if (acc === total / 2) return (p[i].v + p[i + 1].v) / 2;
  }
  return null;
}
const weightedMean = (pairs) => {
  const p = pairs.filter((x) => x.w > 0 && x.v != null);
  const total = p.reduce((s, x) => s + x.w, 0);
  return total ? p.reduce((s, x) => s + x.v * x.w, 0) / total : null;
};

// The forecast of one resort from its models' series ({ id: series }).
//   days[d]   { day: 'YYYY-MM-DD' (Pacific), snow: [top, mid, base] mm, lo, hi: the same from the lowest and
//               highest model, rain and swe: [top, mid, base] mm of water that falls as rain and as snow, n: models that cover
//               the day }. Today counts from the current hour; what fell earlier in the day is goneToday().
//   models    { id: [[top, mid, base] | null per day] }: null where the model does not cover the whole day
//             and, from the hours of the day: parts [level][before the lifts, lift hours, after] mm of snow
//             (PARTS), tHi and tLo [level] °C, gust (the day's highest, km/h), wind and cloud (mean over
//             the lift hours, or the whole day where it has none left; km/h and %), sl [lowest, highest] m
//   hourly    the next SNOW_HOURS hours: snow[level][h] mm, temp[level][h] °C, water[h] mm of precipitation,
//             sl[h] snow level m, wind[h] and gust[h] km/h, cloud[h] %
// A day's figure is the weighted median of the models' totals for it, so one model far from the others
// does not move it. The hourly figures are the weighted mean, scaled so that each day adds up to its total.
export function resortSnow(dest, series, nowMs = Date.now()) {
  const levels = levelsOf(dest);
  const t0 = Math.floor(nowMs / H) * H;
  const hours = [];
  const dayList = [];
  for (let ms = t0; dayList.length <= SNOW_DAYS; ms += H) {
    const day = dayKey(ms);
    if (dayList.at(-1) !== day) dayList.push(day);
    if (dayList.length <= SNOW_DAYS) hours.push({ ms, d: dayList.length - 1 });
  }
  dayList.length = SNOW_DAYS;
  const ids = SNOW_MODELS.map((m) => m.id).filter((id) => series[id]);
  // per model: per hour, per level
  const perHour = {};
  const models = {};
  const rains = {}; // like models, but mm of water falling as rain
  const swes = {}; // and mm of water falling as snow
  for (const id of ids) {
    const s = series[id];
    const k = TERRAIN[id] ?? 1;
    perHour[id] = hours.map(({ ms }) => {
      const i = Math.round((ms - s.t0) / H);
      const t = s.temp[i];
      const q = s.qpf[i];
      if (i < 0 || t == null || q == null) return null;
      const src = { q: q * k, t, at: s.at, fl: s.fl?.[i], sl: s.sl?.[i] };
      return Object.assign(levels.map((l) => hourAt(l.elevM, src)), { wind: s.wind?.[i] ?? null, gust: s.gust?.[i] ?? null, cloud: s.cloud?.[i] ?? null });
    });
    models[id] = dayList.map((_, d) => {
      const hs = perHour[id].filter((_, j) => hours[j].d === d);
      return hs.length && hs.every(Boolean) ? levels.map((_, li) => r1(hs.reduce((sum, h) => sum + h[li].snow, 0))) : null;
    });
    rains[id] = dayList.map((_, d) => {
      const hs = perHour[id].filter((_, j) => hours[j].d === d);
      return hs.length && hs.every(Boolean) ? levels.map((_, li) => hs.reduce((sum, h) => sum + h[li].rain, 0)) : null;
    });
    swes[id] = dayList.map((_, d) => {
      const hs = perHour[id].filter((_, j) => hours[j].d === d);
      return hs.length && hs.every(Boolean) ? levels.map((_, li) => hs.reduce((sum, h) => sum + h[li].swe, 0)) : null;
    });
  }
  const days = dayList.map((day, d) => {
    const have = ids.filter((id) => models[id][d] && weight(id, d) > 0);
    const at = (li, f) => (have.length ? r1(f(have.map((id) => ({ v: models[id][d][li], w: weight(id, d) })))) : null);
    return {
      day,
      snow: levels.map((_, li) => at(li, weightedMedian)),
      lo: levels.map((_, li) => at(li, (p) => Math.min(...p.map((x) => x.v)))),
      hi: levels.map((_, li) => at(li, (p) => Math.max(...p.map((x) => x.v)))),
      rain: levels.map((_, li) => (have.length ? r1(weightedMedian(have.map((id) => ({ v: rains[id][d][li], w: weight(id, d) })))) : null)),
      swe: levels.map((_, li) => (have.length ? r1(weightedMedian(have.map((id) => ({ v: swes[id][d][li], w: weight(id, d) })))) : null)),
      n: have.length,
    };
  });
  // Hour by hour: the weighted mean of the models, the snow scaled so that each day adds up to its total.
  const mean = (j, f) => weightedMean(ids.map((id) => ({ v: perHour[id][j] ? f(perHour[id][j]) : null, w: weight(id, hours[j].d) })));
  const raw = levels.map((_, li) => hours.map((_, j) => mean(j, (h) => h[li].snow)));
  const daySum = raw.map((row) => dayList.map((_, d) => row.reduce((s, x, j) => s + (hours[j].d === d ? x || 0 : 0), 0)));
  const snowAll = raw.map((row, li) => row.map((v, j) => {
    if (v == null) return null;
    const d = hours[j].d;
    const want = days[d].snow[li];
    return daySum[li][d] > 0 && want != null ? (v * want) / daySum[li][d] : v;
  }));
  const tempAll = levels.map((_, li) => hours.map((_, j) => mean(j, (h) => h[li].temp)));
  const slAll = hours.map((_, j) => mean(j, (h) => h[0].level));
  const windAll = hours.map((_, j) => mean(j, (h) => h.wind));
  const gustAll = hours.map((_, j) => mean(j, (h) => h.gust));
  const cloudAll = hours.map((_, j) => mean(j, (h) => h.cloud));
  // each day from its hours
  const part = hours.map(({ ms }) => { const h = hourOf(ms); return h < PARTS[0] ? 0 : h < PARTS[1] ? 1 : 2; });
  const of = (arr, d, keep = () => true) => arr.filter((v, j) => hours[j].d === d && v != null && keep(j));
  const avg = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);
  days.forEach((y, d) => {
    if (!y.n) return;
    const lift = (arr) => { const a = of(arr, d, (j) => part[j] === 1); return avg(a.length ? a : of(arr, d)); };
    const int = (v) => (v == null ? null : Math.round(v));
    y.parts = levels.map((_, li) => [0, 1, 2].map((p) => r1(of(snowAll[li], d, (j) => part[j] === p).reduce((s, v) => s + v, 0))));
    y.tHi = levels.map((_, li) => { const a = of(tempAll[li], d); return a.length ? r1(Math.max(...a)) : null; });
    y.tLo = levels.map((_, li) => { const a = of(tempAll[li], d); return a.length ? r1(Math.min(...a)) : null; });
    const g = of(gustAll, d);
    y.gust = g.length ? Math.round(Math.max(...g)) : null;
    y.wind = int(lift(windAll));
    y.cloud = int(lift(cloudAll));
    const sl = of(slAll, d);
    y.sl = sl.length ? [Math.round(Math.min(...sl) / 10) * 10, Math.round(Math.max(...sl) / 10) * 10] : null;
  });
  const cut = (a) => a.slice(0, SNOW_HOURS);
  const rnd = (v) => (v == null ? null : r1(v));
  return {
    levels,
    days,
    models,
    hourly: {
      t0,
      snow: snowAll.map((row) => cut(row).map(rnd)),
      temp: tempAll.map((row) => cut(row).map(rnd)),
      water: cut(hours).map((_, j) => rnd(mean(j, (h) => h[0].q))),
      sl: cut(slAll).map((v) => (v == null ? null : Math.round(v / 10) * 10)),
      wind: cut(windAll).map((v) => (v == null ? null : Math.round(v))),
      gust: cut(gustAll).map((v) => (v == null ? null : Math.round(v))),
      cloud: cut(cloudAll).map((v) => (v == null ? null : Math.round(v))),
    },
  };
}

// The whole file: { at, resorts: { id: resortSnow } }. `nws` maps a destination id to its data file (or to
// nothing, where the NWS forecast is not on hand).
// The snow that counts toward today's powder score and is already behind the forecast, which begins at the
// current hour: yesterday from the lifts' closing and today up to the hour the new forecast starts, as the
// files before had it hour by hour. Each file hands the hours gone by on to the next (`past`), so an evening
// that passes across several fetches is still whole the next morning.
//   past    { t0, snow: [level][hour] } mm, the PAST_HOURS before this forecast's first (0 before yesterday's closing)
//   before  { day, mm: [top, mid, base], eve }: of those, what counts for the first day (up to today's
//           closing) and, in `eve`, what has fallen since: this evening so far, which is tomorrow's
// Null without a last file.
const PAST_HOURS = 33; // from yesterday's closing to the end of today, with an hour to spare
export function carryBefore(prev, r) {
  const ph = prev?.hourly;
  if (!ph?.snow || !r?.days?.length) return null;
  const t0 = r.hourly.t0;
  // Hours are sorted by the Pacific calendar, not by counting back, so a day of 23 or 25 hours is right too.
  const day = r.days[0].day;
  const yday = dayKey(t0 - (hourOf(t0) + 12) * H);
  const from = t0 - PAST_HOURS * H;
  const at = (src, li, ms) => { const j = Math.round((ms - src.t0) / H); return j >= 0 ? src.snow[li]?.[j] : undefined; };
  const kind = Array.from({ length: PAST_HOURS }, (_, k) => {
    const ms = from + k * H;
    const [d, h] = [dayKey(ms), hourOf(ms)];
    return (d === yday && h >= PARTS[1]) || (d === day && h < PARTS[1]) ? 'mm' : d === day ? 'eve' : null;
  });
  const snow = r.levels.map((_, li) => kind.map((kd, k) => {
    const ms = from + k * H;
    return (kd && (ms < ph.t0 ? prev.past && at(prev.past, li, ms) : at(ph, li, ms))) || 0;
  }));
  const sum = (kd) => snow.map((row) => r1(row.reduce((s, v, k) => s + (kind[k] === kd ? v : 0), 0)));
  const [mm, eve] = [sum('mm'), sum('eve')];
  return { past: { t0: from, snow }, before: { day: r.days[0].day, mm, eve } };
}

// The snow of today that is already behind the forecast, so that today's bar can show the whole day and not
// only the hours left (late in the evening that is next to nothing, however much fell): the hours of the
// first day in `past`, each as the last forecast made before it had it.
//   { mm: [top, mid, base], parts: [level][before the lifts, lift hours, after] } in mm; null when there is
// nothing: no `past` (the first file, or the page's own answer without a file), a file read the day after
// it was written (fromToday: the forecast then holds today whole), or a dry day so far.
export function goneToday(r) {
  const p = r?.past;
  const day = r?.days?.[0]?.day;
  if (!p?.snow || !day || !r.hourly) return null;
  const parts = r.levels.map(() => [0, 0, 0]);
  for (let k = 0; k < (p.snow[0]?.length || 0); k++) {
    const ms = p.t0 + k * H;
    if (ms >= r.hourly.t0 || dayKey(ms) !== day) continue;
    const h = hourOf(ms);
    const pi = h < PARTS[0] ? 0 : h < PARTS[1] ? 1 : 2;
    parts.forEach((row, li) => { row[pi] += p.snow[li]?.[k] || 0; });
  }
  const mm = parts.map((row) => r1(row[0] + row[1] + row[2]));
  return mm.some((v) => v > 0) ? { mm, parts: parts.map((row) => row.map(r1)) } : null;
}

// `last` is the file this one replaces, for carryBefore.
export function buildSnow(json, dests, nws = {}, nowMs = Date.now(), last = null) {
  const om = omSeries(json, dests);
  const resorts = {};
  for (const d of dests) {
    const n = nwsSeries(nws[d.id], d);
    resorts[d.id] = resortSnow(d, { ...om[d.id], ...(n ? { nws: n } : {}) }, nowMs);
    Object.assign(resorts[d.id], carryBefore(last?.resorts?.[d.id], resorts[d.id]));
  }
  return { at: nowMs, resorts };
}

// Totals for a run of days at one level: { total, lo, hi } in mm. lo and hi come from the models that
// cover every day of the run (null with fewer than two of them); total is null if a day has no figure or
// the forecast stops short of the run's last day (a file from yesterday has 14 days left).
export function snowWindow(r, li, from, to) {
  const days = r.days.slice(from, to);
  if (days.length < to - from || days.some((d) => d.snow[li] == null)) return { total: null, lo: null, hi: null };
  const total = r1(days.reduce((s, d) => s + d.snow[li], 0));
  const sums = Object.values(r.models).map((m) => m.slice(from, to)).filter((m) => m.length === days.length && m.every(Boolean)).map((m) => m.reduce((s, x) => s + x[li], 0));
  return sums.length < 2 ? { total, lo: null, hi: null } : { total, lo: r1(Math.min(...sums, total)), hi: r1(Math.max(...sums, total)) };
}

// A resort's forecast as it stands on the day it is read: a file made before midnight (Pacific) still starts
// with yesterday, so the days gone by are dropped, here and in every model, and the first day is today again.
// Null when no day is left or the file is missing.
export function fromToday(r, nowMs = Date.now()) {
  const skip = r ? r.days.findIndex((d) => d.day === dayKey(nowMs)) : -1;
  if (skip < 0) return null;
  if (!skip) return r;
  // the evening of the last day dropped still counts toward today's powder score
  // (what is left of it in the forecast, and what had already fallen when the file was written)
  const gone = (li) => (r.past?.snow[li] || []).reduce((t, v, k) => { const ms = r.past.t0 + k * H; return t + (dayKey(ms) === r.days[skip - 1].day && hourOf(ms) >= PARTS[1] ? v : 0); }, 0);
  const before = { day: r.days[skip].day, mm: r.levels.map((_, li) => r1((r.days[skip - 1].parts?.[li][2] ?? 0) + gone(li))) };
  return { ...r, before, days: r.days.slice(skip), models: Object.fromEntries(Object.entries(r.models).map(([id, m]) => [id, m.slice(skip)])) };
}

// What kind of day it is at one level, for the colour of its bar:
//   'big'  SNOW_BIG mm of snow or more (6 inches, 15 cm): a day worth planning around
//   'mix'  rain as well as snow: at least RAIN_MM of water as rain, and a quarter or more of the day's water
//          (the snow's water is `swe`; a file without it is read at 10:1)
//   'rain' rain and next to no snow
//   'snow' the rest; null where the day has no figure. A file written before `rain` was kept has no mix days.
export const SNOW_BIG = 152.4;
const RAIN_MM = 2;
export function dayKind(day, li) {
  const snow = day.snow[li];
  if (snow == null) return null;
  const rain = day.rain?.[li] ?? 0;
  if (rain >= RAIN_MM && snow < 2.5) return 'rain';
  if (rain >= RAIN_MM && rain >= 0.25 * (rain + (day.swe?.[li] ?? snow / 10))) return 'mix';
  return snow >= SNOW_BIG ? 'big' : 'snow';
}

// ---------- the ensemble: how sure the forecast is ----------
// One model run many times from slightly different starts (ECMWF, 51 members, 15 days). The spread of the
// members says how far a day can go either way, and the share of them above a depth is the chance of it.
// Kept per resort, per member and day, so that the page can add days up member by member (the range of a
// five-day total is not the sum of the days' ranges):
//   { t0, days: ['YYYY-MM-DD'], q: [member][day] water in 0.1 mm, m: [level][member][day] snow in mm,
//     today: { q: [member][hour], m: [level][member][hour] } the first day by the hour, from t0 }
// `m` is the member's own snow, worked out like a model above but from water and temperature alone (the
// ensemble has no freezing level); ensView() says when it is used.
export const ENS_MODEL = 'ecmwf_ifs025';
export function ensUrl(dests) {
  const pt = (d) => d.route.points.find((p) => p.id === d.resort.summitPoint);
  const q = new URLSearchParams({
    latitude: dests.map((d) => pt(d).lat).join(','),
    longitude: dests.map((d) => pt(d).lon).join(','),
    elevation: dests.map((d) => d.resort.elev.top).join(','),
    hourly: 'temperature_2m,precipitation',
    models: ENS_MODEL,
    forecast_days: '16',
    timeformat: 'unixtime',
    timezone: 'GMT',
  });
  return `https://ensemble-api.open-meteo.com/v1/ensemble?${q.toString().replaceAll('%2C', ',')}`;
}
// The members of each resort as series ({ t0, at, temp, qpf }), the control run first. With one model asked
// for, the fields are `temperature_2m` (the control) and `temperature_2m_member01` and so on.
export function ensSeries(json, dests) {
  const list = Array.isArray(json) ? json : [json];
  if (list.length !== dests.length || list.some((x) => !x?.hourly?.time?.length)) throw new Error('unexpected answer from the Open-Meteo ensemble');
  const out = {};
  dests.forEach((d, i) => {
    const h = list[i].hourly;
    out[d.id] = Object.keys(h).filter((k) => /^temperature_2m(_member\d+)?$/.test(k)).map((k) => ({ t0: h.time[0] * 1000, at: d.resort.elev.top, temp: h[k], qpf: h[k.replace('temperature_2m', 'precipitation')] }))
      .filter((s) => s.qpf && s.temp.some((v) => v != null));
  });
  return out;
}
// The days every member covers whole (today from the current hour), as mm of snow per level, member and day.
export function resortEns(dest, members, nowMs = Date.now()) {
  const levels = levelsOf(dest);
  const t0 = Math.floor(nowMs / H) * H;
  const days = [];
  const hours = []; // per day, its hours
  for (let ms = t0; ; ms += H) {
    const day = dayKey(ms);
    if (days.at(-1) !== day) { if (days.length === SNOW_DAYS) break; days.push(day); hours.push([]); }
    hours.at(-1).push(ms);
  }
  const whole = (s, hs) => hs.every((ms) => { const i = Math.round((ms - s.t0) / H); return i >= 0 && s.temp[i] != null && s.qpf[i] != null; });
  let n = 0;
  while (n < days.length && members.length && members.every((s) => whole(s, hours[n]))) n++;
  const sum = (s, hs, f) => hs.reduce((acc, ms) => acc + f(Math.round((ms - s.t0) / H)), 0);
  const q = members.map((s) => hours.slice(0, n).map((hs) => Math.round(sum(s, hs, (i) => s.qpf[i]) * 10)));
  const m = levels.map((l) => members.map((s) => hours.slice(0, n).map((hs) => Math.round(sum(s, hs, (i) => hourAt(l.elevM, { q: s.qpf[i], t: s.temp[i], at: s.at }).snow)))));
  // Today hour by hour as well: the blend is renewed more often than the ensemble and counts today from
  // its own hour, so the hours it has left behind have to come off here too (ensView).
  const hs0 = n ? hours[0] : [];
  const at = (s, ms) => Math.round((ms - s.t0) / H);
  const today = {
    q: members.map((s) => hs0.map((ms) => Math.round(s.qpf[at(s, ms)] * 10))),
    m: levels.map((l) => members.map((s) => hs0.map((ms) => r1(hourAt(l.elevM, { q: s.qpf[at(s, ms)], t: s.temp[at(s, ms)], at: s.at }).snow)))),
  };
  return { t0, days: days.slice(0, n), q, m, today };
}
export function buildEns(json, dests, nowMs = Date.now()) {
  const s = ensSeries(json, dests);
  return { at: nowMs, resorts: Object.fromEntries(dests.map((d) => [d.id, resortEns(d, s[d.id], nowMs)])) };
}

// The ensemble lined up with a resort's forecast `r` at one level: per day of `r`, the members' snow in mm
// (null where the ensemble has no such day). What is taken from a member is its water. It is turned into
// snow the way the blend of the finer models turned that day's water into snow at this level (the blend
// knows the freezing level, the ensemble does not), so that the range sits around the bar; on a day the
// blend has under ENS_WET mm of water, or in a file without it, the member's own snow is used. The
// ensemble's grid is coarse, so all of it is scaled by one factor `k` to carry the blend's water over the
// days both have, up to the tenth (within ENS_K; 1 when either total is under ENS_K_FLOOR mm). Null with
// fewer than ENS_MIN members.
const ENS_MIN = 10;
const ENS_K = [0.5, 3];
const ENS_K_FLOOR = 5;
const ENS_WET = 1;
export function ensView(e, r, li) {
  const mem = e?.m?.[li];
  if (!mem || mem.length < ENS_MIN || !e.days?.length || !e.q) return null;
  const at = r.days.map((y) => e.days.indexOf(y.day));
  // today's figures from the hour the blend starts at, where that is later than the ensemble's own start
  const skip = e.today && r.hourly?.t0 > e.t0 ? Math.round((r.hourly.t0 - e.t0) / H) : 0;
  const rest = (row) => row.slice(skip).reduce((s, v) => s + v, 0);
  const qOf = (i, j) => (j === 0 && skip ? rest(e.today.q[i]) : e.q[i][j]);
  const mOf = (i, j) => (j === 0 && skip ? rest(e.today.m[li][i]) : mem[i][j]);
  const water = r.days.map((y) => (y.swe?.[li] == null || y.snow[li] == null ? null : y.swe[li] + (y.rain?.[li] ?? 0)));
  let blend = 0;
  let ens = 0;
  at.slice(0, 10).forEach((j, d) => {
    if (j < 0 || water[d] == null) return;
    blend += water[d];
    ens += e.q.reduce((s, _, i) => s + qOf(i, j), 0) / e.q.length / 10;
  });
  const k = blend >= ENS_K_FLOOR && ens >= ENS_K_FLOOR ? clamp(blend / ens, ENS_K[0], ENS_K[1]) : 1;
  const vals = at.map((j, d) => {
    if (j < 0) return null;
    const per = water[d] >= ENS_WET ? r.days[d].snow[li] / water[d] : null; // mm of snow per mm of water
    return mem.map((_, i) => k * (per == null ? mOf(i, j) : (qOf(i, j) / 10) * per));
  });
  return { k: Math.round(k * 100) / 100, n: mem.length, vals };
}
const quantile = (sorted, q) => {
  const p = (sorted.length - 1) * q;
  const a = Math.floor(p);
  return sorted[a] + (sorted[Math.min(a + 1, sorted.length - 1)] - sorted[a]) * (p - a);
};
// What the members say about a list of values (one per member): the middle 80 % as lo and hi, and the
// chance, 0 to 1, of reaching each depth in `over` (mm).
const ensSay = (v, over) => {
  const s = [...v].sort((a, b) => a - b);
  return { lo: r1(quantile(s, 0.1)), hi: r1(quantile(s, 0.9)), p: over.map((mm) => v.filter((x) => x >= mm).length / v.length) };
};
export const ensDay = (view, d, over) => (view?.vals[d] ? ensSay(view.vals[d], over) : null);
// The same for the total of days `from` to `to`: each member's own total. Null if a day is missing.
export function ensWindow(view, from, to, over) {
  const days = view?.vals.slice(from, to);
  if (!days || days.length < to - from || days.some((v) => !v)) return null;
  return ensSay(days[0].map((_, i) => days.reduce((s, v) => s + v[i], 0)), over);
}

// The snow worth a sentence in the first `span` days at one level: the run of days of SNOW_DAY mm or more
// with the largest total, as { from, to (last day, inclusive), total, wet (rain in it) }. Null without one.
export const SNOW_DAY = 25.4;
export function snowStory(r, li, span = 10) {
  let best = null;
  let cur = null;
  r.days.slice(0, span).forEach((y, d) => {
    const v = y.snow[li];
    if (v != null && v >= SNOW_DAY) {
      cur = cur || { from: d, to: d, total: 0, wet: false };
      cur.to = d;
      cur.total = r1(cur.total + v);
      if (dayKind(y, li) === 'mix') cur.wet = true;
      if (!best || cur.total > best.total) best = cur;
    } else cur = null;
  });
  return best;
}

// How good a powder day it is at one level, 1 to 5 stars (0: under SNOW_DAY of new snow, not a powder day).
// What counts is the snow on the ground when the lifts run: the evening before, the night and the lift
// hours themselves (`fresh`, mm; for today that includes what has already fallen, `r.before`). 2 stars from an inch, 3 from 3, 4 from 6, 5 from 12; half a star more for
// dry snow (12:1 or more), half less for wet (under 8:1) or gusts from POW_GUST[0] km/h, a whole one less
// from POW_GUST[1] (lifts on hold, snow blown about), one and a half less when it rains that day.
// `why` lists what moved it: 'dry' | 'wet', 'gusty' | 'windy', 'rain'.
// Null for a day without the parts (an old file) or without a figure.
const POW_GUST = [55, 80];
export function powder(r, d, li) {
  const y = r.days[d];
  if (!y?.parts || y.snow[li] == null) return null;
  // the evening before: the day before's last part, or for the first day what the forecast no longer holds
  const gone = r.before && r.before.day === r.days[0].day ? r.before : null;
  const eve = d > 0 ? (r.days[d - 1]?.parts?.[li][2] ?? 0) + (d === 1 ? gone?.eve?.[li] ?? 0 : 0) : gone?.mm?.[li] ?? 0;
  const fresh = r1(y.parts[li][0] + y.parts[li][1] + eve);
  const ratio = y.swe?.[li] >= 1 && y.snow[li] >= SNOW_DAY ? y.snow[li] / y.swe[li] : null;
  if (fresh < SNOW_DAY) return { stars: 0, fresh, ratio, why: [] };
  const why = [];
  let s = fresh >= 304.8 ? 5 : fresh >= 152.4 ? 4 : fresh >= 76.2 ? 3 : 2;
  if (ratio != null && ratio >= 12) { s += 0.5; why.push('dry'); }
  if (ratio != null && ratio < 8) { s -= 0.5; why.push('wet'); }
  if (y.gust >= POW_GUST[1]) { s -= 1; why.push('windy'); } else if (y.gust >= POW_GUST[0]) { s -= 0.5; why.push('gusty'); }
  if ((y.rain?.[li] ?? 0) >= RAIN_MM) { s -= 1.5; why.push('rain'); }
  // halves round down: a deduction counts, a bonus alone does not make a star
  return { stars: clamp(Math.ceil(s - 0.5), 1, 5), fresh, ratio, why };
}

// What the air feels like in wind: the wind chill of the US and Canadian weather services (°C, km/h), which
// holds from 10 °C down and from a walking pace up; otherwise the temperature itself.
export function feels(tC, windKmh) {
  if (tC == null) return null;
  if (windKmh == null || tC > 10 || windKmh < 4.8) return tC;
  const v = windKmh ** 0.16;
  return 13.12 + 0.6215 * tC - 11.37 * v + 0.3965 * tC * v;
}
