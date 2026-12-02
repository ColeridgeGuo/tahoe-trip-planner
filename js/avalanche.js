// The backcountry avalanche forecast for the mountains around the lake: the Sierra Avalanche Center's daily
// danger rating, read from avalanche.org's public service. Used by the fetch script, which writes
// data/avalanche.json, and by the page, which shows it on the resort tab. One zone (Central Sierra Nevada)
// holds all three resorts. The rating is for terrain outside the resorts' boundaries.
const ZONE = { center: 'SAC', id: 2458 };
const DAY = 864e5;
// The calendar day in California at a moment, as YYYY-MM-DD (the season runs past the change to summer time).
const PT_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' });
const PT = (ms) => PT_FMT.format(ms);

export const avyUrl = () => `https://api.avalanche.org/v2/public/product?type=forecast&center_id=${ZONE.center}&zone_id=${ZONE.id}`;

// Danger levels run 1 (low) to 5 (extreme); anything else (0, -1, missing) is "no rating".
const level = (v) => (Number.isInteger(v) && v >= 1 && v <= 5 ? v : 0);

// From the service's answer: { at, link, published, expires, days, problems }.
//   days      [{ day, upper, middle, lower }] for the day of issue and the one after: the danger above, near
//             and below treeline
//   problems  [{ name, likelihood, size: [from, to] }] in the forecaster's order
// Throws when the answer holds no forecast, so the last file is kept.
export function avyFile(json, nowMs = Date.now()) {
  const published = Date.parse(json?.published_time);
  if (!Array.isArray(json?.danger) || !Number.isFinite(published)) throw new Error('avalanche: no forecast in the answer');
  const row = (key, add) => {
    const d = json.danger.find((x) => x.valid_day === key);
    return d ? { day: PT(Date.parse(PT(published)) + add * DAY + 12 * 36e5), upper: level(d.upper), middle: level(d.middle), lower: level(d.lower) } : null;
  };
  const days = [row('current', 0), row('tomorrow', 1)].filter(Boolean);
  if (!days.length) throw new Error('avalanche: no danger rating in the answer');
  const problems = (json.forecast_avalanche_problems || []).slice().sort((a, b) => (a.rank || 0) - (b.rank || 0)).map((p) => {
    const sz = (p.size || []).map(Number).filter(Number.isFinite);
    return { name: String(p.name || ''), likelihood: String(p.likelihood || ''), size: sz.length ? [Math.min(...sz), Math.max(...sz)] : null };
  }).filter((p) => p.name);
  const link = json.forecast_zone?.[0]?.url;
  return { at: nowMs, link: /^https:\/\//.test(link || '') ? link : 'https://www.sierraavalanchecenter.org/', published, expires: Date.parse(json.expires_time) || null, days, problems };
}

// What the page shows now: the rows for today and later (the first is today's, or the outlook written the day
// before until the new forecast is out), the highest level of the first row, and the problems while the
// forecast they were written for is the first row. Null when the file has nothing for today: out of season,
// or the service has been out of reach for more than a day.
export function avyView(file, nowMs = Date.now()) {
  const today = PT(nowMs);
  const days = (file?.days || []).filter((d) => d.day >= today && (d.upper || d.middle || d.lower));
  if (!days.length || days[0].day !== today) return null;
  return { days, top: Math.max(days[0].upper, days[0].middle, days[0].lower), outlook: file.days[0].day !== today, problems: file.days[0].day === today ? file.problems || [] : [] };
}
