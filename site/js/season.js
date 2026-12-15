// The season so far at the SNOTEL stations near each resort: snow depth and snow water equivalent day by
// day since 1 October (the start of the water year), with the median water equivalent of past years for the
// same dates. Used by the fetch script, which writes data/season.json, and by the page, which draws it.
const IN = 25.4;
const DAY = 864e5;

// The 1 October the season began on, as a date string, for a moment given in ms. Station time is PST all year.
export function seasonStart(nowMs = Date.now()) {
  const d = new Date(nowMs - 8 * 36e5);
  return `${d.getUTCMonth() >= 9 ? d.getUTCFullYear() : d.getUTCFullYear() - 1}-10-01`;
}
const dayOf = (ms) => new Date(ms - 8 * 36e5).toISOString().slice(0, 10);

// One request for every station: daily depth and water equivalent, the latter with its median.
export function seasonUrl(ids, nowMs = Date.now()) {
  const q = new URLSearchParams({ stationTriplets: ids.join(','), elements: 'SNWD,WTEQ', duration: 'DAILY', beginDate: seasonStart(nowMs), endDate: dayOf(nowMs), centralTendencyType: 'MEDIAN', returnFlags: 'false' });
  return `https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?${q}`;
}

// From the service's answer: { id: { d0, depth, swe, med } }, each an array of mm with one entry a day from
// `d0` (null where the station has no reading). A daily value is the reading at the midnight that ends the
// day (checked against the hourly readings), so today has none until tomorrow.
// A station missing from the answer, or with no depth at all, is left out.
export function seasonStations(json, ids, nowMs = Date.now()) {
  const d0 = seasonStart(nowMs);
  const n = Math.round((Date.parse(dayOf(nowMs)) - Date.parse(d0)) / DAY) + 1;
  const out = {};
  for (const id of ids) {
    const rec = (json || []).find((x) => x.stationTriplet === id);
    const series = (code, key) => {
      const a = new Array(n).fill(null);
      for (const v of (rec?.data || []).find((d) => d.stationElement?.elementCode === code)?.values || []) {
        const i = Math.round((Date.parse(v.date) - Date.parse(d0)) / DAY);
        if (i >= 0 && i < n && Number.isFinite(v[key])) a[i] = Math.round(v[key] * IN);
      }
      return a;
    };
    const depth = series('SNWD', 'value');
    if (!depth.some((v) => v != null)) continue;
    out[id] = { d0, depth, swe: series('WTEQ', 'value'), med: series('WTEQ', 'median') };
  }
  return out;
}

// What the page says about one station:
//   day      the last day with a reading (taken at the midnight that ends it)
//   depth    snow on the ground then, mm
//   rises    the seven days up to `day`, oldest first: { day, mm } where mm is how much the depth rose that
//            day (0 when it fell: snow settling and melting is not snowfall); null without both readings
//   new3, new7, total   those rises added up over 3 and 7 days and over the season. New snow settles within
//            the day it falls, so this reads lower than what a snow stake would show.
//   swe, med, pct   water in the snowpack, the median of past years for the date, and the one as a share of
//            the other (null where the median is under 5 mm: early autumn, when the share means nothing)
// Null for a station without readings.
export function seasonStats(st) {
  if (!st) return null;
  const last = st.depth.findLastIndex((v) => v != null);
  if (last < 0) return null;
  const dayAt = (i) => new Date(Date.parse(st.d0) + i * DAY).toISOString().slice(0, 10);
  // the rise during day i: from the midnight before it to the one that ends it
  const rise = (i) => (i < 1 || st.depth[i] == null || st.depth[i - 1] == null ? null : Math.max(0, st.depth[i] - st.depth[i - 1]));
  const sum = (from) => { let s = 0; for (let i = Math.max(1, from); i <= last; i++) s += rise(i) || 0; return s; };
  const rises = Array.from({ length: 7 }, (_, k) => ({ day: dayAt(last - 6 + k), mm: rise(last - 6 + k) }));
  const sweAt = st.swe.findLastIndex((v) => v != null);
  const swe = sweAt < 0 ? null : st.swe[sweAt];
  const med = sweAt < 0 ? null : st.med[sweAt];
  return {
    day: dayAt(last), depth: st.depth[last], rises,
    new3: sum(last - 2), new7: sum(last - 6), total: sum(1),
    swe, med, pct: swe != null && med >= 5 ? swe / med : null,
  };
}
