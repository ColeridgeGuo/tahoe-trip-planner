// The 15-day snowfall forecast (js/snow.js): rain or snow by elevation, the snow ratio, how the models are
// blended, and the history kept for checking it later.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { DESTINATIONS } from '../site/js/config.js';
import * as SN from '../site/js/snow.js';
import { addSnowHistory, SNOW_HISTORY_MAX, withOldRows } from '../scripts/lib.mjs';
import { dayKey } from '../site/js/logic.js';

const H = 36e5;
const NOW = Date.parse('2026-12-01T08:00:00-08:00'); // 8 in the morning, Pacific
const T0 = Date.parse('2026-12-01T00:00:00Z');
const dest = DESTINATIONS[0];
const N = 16 * 24;
// An Open-Meteo answer for every destination: each model says `q(model, hour)` mm and `t` °C at the top.
function answer(q, t = -5, fl = null, skip = []) {
  const one = () => {
    const hourly = { time: Array.from({ length: N }, (_, i) => (T0 + i * H) / 1000) };
    for (const m of SN.SNOW_MODELS) {
      if (!m.om) continue;
      const len = skip.includes(m.id) ? 0 : m.id === 'hrrr' ? 49 : m.id === 'icon' ? 169 : m.id === 'gem' ? 229 : m.id === 'nbm' ? 265 : N;
      const arr = (f) => Array.from({ length: N }, (_, i) => (i < len ? f(i) : null));
      hourly[`temperature_2m_${m.om}`] = arr(() => t);
      hourly[`precipitation_${m.om}`] = arr((i) => q(m.id, i));
      hourly[`freezing_level_height_${m.om}`] = arr(() => (m.id === 'gfs' ? fl : null));
    }
    return { hourly };
  };
  return DESTINATIONS.map(one);
}

describe('snow from water', () => {
  test('the ratio rises as it gets colder, within 5:1 and 16:1', () => {
    assert.equal(SN.ratio(0), 7);
    assert.equal(SN.ratio(-5), 11);
    assert.equal(SN.ratio(-10), 15);
    assert.equal(SN.ratio(-30), 16);
    assert.equal(SN.ratio(5), 5);
  });
  test('rain turns to snow across 300 m around the snow level', () => {
    assert.equal(SN.snowShare(2000, 2500), 0);
    assert.equal(SN.snowShare(2500, 2500), 0.5);
    assert.equal(SN.snowShare(2650, 2500), 1);
  });
  test('the same water gives more snow higher up, and none where it rains', () => {
    const src = { q: 2, t: -3, at: 3000 }; // freezing level 2500 m by the lapse rate, snow level 2200 m
    const hi = SN.hourAt(3000, src);
    const lo = SN.hourAt(1900, src);
    assert.equal(hi.level, 2200);
    assert.equal(hi.snow, 2 * SN.ratio(-3));
    assert.equal(lo.snow, 0);
    assert.ok(Math.abs(lo.temp - 3.6) < 1e-9);
    // a model's own freezing level, or a snow level, takes the place of the lapse rate
    assert.equal(SN.hourAt(1900, { ...src, fl: 1500 }).snow > 0, true);
    assert.equal(SN.hourAt(3000, { ...src, sl: 3500 }).snow, 0);
  });
});

describe('the request and the answer', () => {
  test('one request for every resort, at its top elevation', () => {
    const u = new URL(SN.omUrl(DESTINATIONS));
    assert.equal(u.origin, 'https://api.open-meteo.com');
    assert.equal(u.searchParams.get('latitude').split(',').length, DESTINATIONS.length);
    assert.equal(u.searchParams.get('elevation'), DESTINATIONS.map((d) => d.resort.elev.top).join(','));
    assert.equal(u.searchParams.get('models').split(',').length, SN.SNOW_MODELS.filter((m) => m.om).length);
    for (const d of DESTINATIONS) assert.ok(d.resort.elev.top > d.resort.elev.mid && d.resort.elev.mid > d.resort.elev.base, d.id);
  });
  test('a model with no data is left out; an answer of the wrong shape is refused', () => {
    const s = SN.omSeries(answer(() => 1, -5, 2400, ['icon']), DESTINATIONS);
    assert.deepEqual(Object.keys(s[dest.id]), ['hrrr', 'nbm', 'ecmwf', 'gfs', 'gem']);
    assert.equal(s[dest.id].gfs.fl[0], 2400);
    assert.equal(s[dest.id].ecmwf.fl, null);
    assert.throws(() => SN.omSeries({ error: true }, DESTINATIONS));
    assert.throws(() => SN.omSeries(answer(() => 1).slice(1), DESTINATIONS));
  });
});

describe('blending the models', () => {
  test('fifteen Pacific days from the current hour; a model counts for a day only when it covers all of it', () => {
    const out = SN.buildSnow(answer(() => 1), DESTINATIONS, {}, NOW);
    const r = out.resorts[dest.id];
    assert.equal(r.days.length, SN.SNOW_DAYS);
    assert.equal(r.days[0].day, '2026-12-01');
    assert.equal(r.days[14].day, '2026-12-15');
    // today has 16 hours left, at 1 mm an hour and 11:1
    assert.equal(r.days[0].snow[0], 176);
    assert.ok(r.days[0].snow[0] > r.days[0].snow[1] && r.days[0].snow[1] > r.days[0].snow[2]); // warmer lower down
    assert.equal(r.days[1].snow[0], 264);
    assert.equal(r.models.hrrr[1], null); // 49 hours do not reach the end of tomorrow
    assert.equal(r.models.hrrr[0][0], 176);
    assert.deepEqual(r.days.map((d) => d.n), [6, 5, 5, 5, 5, 5, 4, 4, 4, 3, 2, 2, 2, 2, 2]);
    assert.equal(r.levels[0].elevM, dest.resort.elev.top);
  });
  test('one model far from the rest does not move the day; it shows in the range', () => {
    const r = SN.buildSnow(answer((m) => (m === 'gem' ? 10 : 1)), DESTINATIONS, {}, NOW).resorts[dest.id];
    assert.equal(r.days[2].snow[0], 264);
    assert.equal(r.days[2].lo[0], 264);
    assert.equal(r.days[2].hi[0], 2640);
  });
  test('the base gets rain while the top gets snow', () => {
    // -2 °C at the top: freezing about 330 m below it, snow level 300 m lower still
    const r = SN.buildSnow(answer(() => 1, -2), DESTINATIONS, {}, NOW).resorts[dest.id];
    assert.ok(r.days[1].snow[0] > 0);
    assert.equal(r.days[1].snow[2], 0);
    assert.ok(r.hourly.temp[2][0] > 0 && r.hourly.temp[0][0] === -2);
    assert.equal(r.hourly.water[0], 1);
  });
  test('the hours of a day add up to the day', () => {
    const r = SN.buildSnow(answer((m, i) => (m === 'ecmwf' ? (i % 5 ? 0 : 3) : i % 3 ? 0 : 2)), DESTINATIONS, {}, NOW).resorts[dest.id];
    assert.equal(r.hourly.snow[0].length, SN.SNOW_HOURS);
    const today = r.hourly.snow[0].filter((_, j) => dayKey(r.hourly.t0 + j * H) === '2026-12-01').reduce((s, v) => s + v, 0);
    assert.ok(Math.abs(today - r.days[0].snow[0]) < 1, `${today} vs ${r.days[0].snow[0]}`);
  });
  test('the NWS forecast joins as one more model for its seven days', () => {
    const w = { elevM: 2900, temp: new Array(168).fill(-6), qpf: new Array(168).fill(1), snowLevel: new Array(168).fill(1500) };
    const data = { t0: NOW, weather: { [dest.resort.summitPoint]: w } };
    const r = SN.buildSnow(answer(() => 1), DESTINATIONS, { [dest.id]: data }, NOW).resorts[dest.id];
    assert.ok(r.models.nws[0] && r.models.nws[5]);
    assert.equal(r.models.nws[7], null);
    assert.equal(SN.buildSnow(answer(() => 1), DESTINATIONS, {}, NOW).resorts[dest.id].models.nws, undefined);
  });
  test('totals for a run of days, with the range of the models that cover it', () => {
    const r = SN.buildSnow(answer((m) => (m === 'gfs' ? 2 : 1)), DESTINATIONS, {}, NOW).resorts[dest.id];
    const w = SN.snowWindow(r, 0, 10, 15);
    assert.equal(w.total, 5 * 264); // two models left, and ECMWF counts for more than GFS
    assert.deepEqual([w.lo, w.hi], [5 * 264, 5 * 528]);
    assert.equal(SN.snowWindow({ ...r, days: r.days.map((d) => ({ ...d, snow: [null, null, null] })) }, 0, 0, 5).total, null);
  });
});

describe('a file read the next day', () => {
  test('days gone by are dropped from the days and from every model', () => {
    const r = SN.buildSnow(answer((m, i) => (i < 40 ? 1 : 0)), DESTINATIONS, {}, NOW).resorts[dest.id];
    assert.equal(SN.fromToday(r, NOW), r);
    const next = SN.fromToday(r, NOW + 20 * H); // 4 in the morning on the 2nd
    assert.equal(next.days.length, 14);
    assert.equal(next.days[0].day, '2026-12-02');
    assert.equal(next.models.gfs.length, 14);
    assert.deepEqual(next.models.gfs[0], r.models.gfs[1]);
    assert.equal(SN.snowWindow(next, 0, 0, 5).total, r.days.slice(1, 6).reduce((s, d) => s + d.snow[0], 0));
    assert.equal(SN.snowWindow(next, 0, 10, 15).total, null); // only four of those five days are left
    assert.equal(SN.fromToday(r, NOW + 20 * 864e5), null);
    assert.equal(SN.fromToday(undefined), null);
  });
});

describe('history for checking the forecast', () => {
  test('one row a day, the first one, and not more than the limit', () => {
    let h = addSnowHistory(null, { day: '2026-12-01', at: 1 });
    h = addSnowHistory(h, { day: '2026-12-01', at: 2 });
    assert.deepEqual(h.rows, [{ day: '2026-12-01', at: 1 }]);
    for (let i = 0; i < SNOW_HISTORY_MAX + 5; i++) h = addSnowHistory(h, { day: `d${i}`, at: i });
    assert.equal(h.rows.length, SNOW_HISTORY_MAX);
    assert.equal(h.rows.at(-1).day, `d${SNOW_HISTORY_MAX + 4}`);
  });
});

describe('the colour of a day', () => {
  const day = (snow, rain) => ({ snow: [snow], rain: rain == null ? undefined : [rain] });
  test('blue below 6 inches, the strong colour from there on', () => {
    assert.equal(SN.dayKind(day(0, 0), 0), 'snow');
    assert.equal(SN.dayKind(day(152, 0), 0), 'snow');
    assert.equal(SN.dayKind(day(153, 0), 0), 'big');
    assert.equal(SN.dayKind(day(null, 0), 0), null);
  });
  test('rain with the snow makes it a mixed day, however much snow there is', () => {
    assert.equal(SN.dayKind(day(60, 5), 0), 'mix'); // 5 mm of rain beside about 6 mm of water as snow
    assert.equal(SN.dayKind(day(200, 10), 0), 'mix');
    assert.equal(SN.dayKind(day(300, 3), 0), 'big'); // a little rain at the start of a big dump
    assert.equal(SN.dayKind(day(60, 1), 0), 'snow'); // under 2 mm of rain does not count
    assert.equal(SN.dayKind(day(1, 8), 0), 'rain');
  });
  test('the share of rain is taken from the water in the snow, not from its depth', () => {
    // 12 mm of water as 192 mm of dry snow at 16:1, and 4 mm of rain: a quarter of the day's water
    assert.equal(SN.dayKind({ snow: [192], rain: [4], swe: [12] }, 0), 'mix');
    assert.equal(SN.dayKind({ snow: [192], rain: [4], swe: [13] }, 0), 'big');
    const r = SN.buildSnow(answer(() => 1, -2), DESTINATIONS, {}, NOW).resorts[dest.id];
    assert.equal(r.days[1].swe[0], 24);
    assert.equal(r.days[1].swe[2], 0);
  });
  test('a file from before rain was kept has no mixed days', () => {
    assert.equal(SN.dayKind(day(60), 0), 'snow');
    assert.equal(SN.dayKind(day(200), 0), 'big');
  });
  test('the forecast keeps the rain of each level', () => {
    const r = SN.buildSnow(answer(() => 1, -2), DESTINATIONS, {}, NOW).resorts[dest.id];
    assert.equal(r.days[1].rain[0], 0);
    assert.equal(r.days[1].rain[2], 24);
    assert.equal(SN.dayKind(r.days[1], 2), 'rain');
    assert.equal(SN.dayKind(r.days[1], 0), 'big');
  });
});

describe('the ensemble', () => {
  // `n` members for every destination: member i says `q(i, hour)` mm of water each hour at `t` °C at the top
  const ensAnswer = (n, q, t = -5, len = 349) => DESTINATIONS.map(() => {
    const hourly = { time: Array.from({ length: N }, (_, i) => (T0 + i * H) / 1000) };
    for (let m = 0; m < n; m++) {
      const tag = m ? `_member${String(m).padStart(2, '0')}` : '';
      hourly[`temperature_2m${tag}`] = Array.from({ length: N }, (_, i) => (i < len ? t : null));
      hourly[`precipitation${tag}`] = Array.from({ length: N }, (_, i) => (i < len ? q(m, i) : null));
    }
    return { hourly };
  });
  const blend = (q = () => 1, t = -5) => SN.buildSnow(answer(q, t), DESTINATIONS, {}, NOW).resorts[dest.id];

  test('one request for every resort, the control run and the members', () => {
    const u = new URL(SN.ensUrl(DESTINATIONS));
    assert.equal(u.hostname, 'ensemble-api.open-meteo.com');
    assert.equal(u.searchParams.get('models'), SN.ENS_MODEL);
    assert.equal(u.searchParams.get('latitude').split(',').length, DESTINATIONS.length);
    assert.equal(SN.ensSeries(ensAnswer(51, () => 1), DESTINATIONS)[dest.id].length, 51);
    assert.throws(() => SN.ensSeries([{ hourly: { time: [] } }], DESTINATIONS));
  });
  test('whole days only, as water and as snow per member', () => {
    const e = SN.buildEns(ensAnswer(12, (m) => m), DESTINATIONS, NOW).resorts[dest.id];
    // 349 hours from midnight UTC on the 1st end in the afternoon of the 15th, Pacific: 14 whole days
    assert.equal(e.days.length, 14);
    assert.equal(e.days[0], '2026-12-01');
    assert.equal(e.q.length, 12);
    assert.equal(e.q[3][1], 720); // 3 mm an hour for a day, in tenths
    assert.equal(e.q[3][0], 480); // today from 8 in the morning
    assert.equal(e.m[0][3][1], 792); // at -5 °C, 11:1
    assert.equal(e.m.length, 3);
  });
  test('the members take the blend\'s snow per water, and its total', () => {
    const r = blend(() => 1); // 24 mm of water a day, 264 mm of snow at the top
    const e = SN.buildEns(ensAnswer(11, (m) => m / 5), DESTINATIONS, NOW).resorts[dest.id]; // 0 to 2 mm an hour, 1 on average
    const v = SN.ensView(e, r, 0);
    assert.equal(v.k, 1);
    assert.equal(v.n, 11);
    assert.equal(v.vals[14], null); // the ensemble stops a day short
    const d = SN.ensDay(v, 1, [264, 500]);
    assert.ok(Math.abs(d.lo - 52.8) < 0.2 && Math.abs(d.hi - 475.2) < 0.2, JSON.stringify(d));
    assert.equal(d.p[0], 6 / 11);
    assert.equal(d.p[1], 1 / 11);
    assert.equal(SN.ensDay(v, 14, [1]), null);
  });
  test('a coarse ensemble with half the water is scaled up to the blend', () => {
    const r = blend(() => 1);
    const e = SN.buildEns(ensAnswer(11, () => 0.5), DESTINATIONS, NOW).resorts[dest.id];
    const v = SN.ensView(e, r, 0);
    assert.equal(v.k, 2);
    assert.equal(SN.ensDay(v, 1, [1]).lo, 264);
  });
  test('where the blend is dry the member\'s own snow stands', () => {
    const r = blend(() => 0);
    const e = SN.buildEns(ensAnswer(11, (m) => (m === 10 ? 1 : 0)), DESTINATIONS, NOW).resorts[dest.id];
    const v = SN.ensView(e, r, 0);
    assert.equal(v.k, 1);
    assert.equal(SN.ensDay(v, 1, [100]).p[0], 1 / 11);
    assert.equal(Math.max(...v.vals[1]), 264);
  });
  test('a run of days is added up member by member', () => {
    const r = blend(() => 1);
    // each member snows on one day of the first five only: every day has a wide range, the total has none
    const e = SN.buildEns(ensAnswer(10, (m, i) => (Math.floor((i - 8) / 24) === m % 4 + 1 ? 2.5 : 0)), DESTINATIONS, NOW).resorts[dest.id];
    const v = SN.ensView(e, r, 0);
    const w = SN.ensWindow(v, 0, 5, [100]);
    assert.ok(w.hi - w.lo < 1, JSON.stringify(w));
    assert.equal(w.p[0], 1);
    assert.ok(SN.ensDay(v, 1, [1]).hi - SN.ensDay(v, 1, [1]).lo > 100);
    assert.equal(SN.ensWindow(v, 10, 15, [1]), null); // day 15 is missing
  });
  test('today counts from the blend\'s hour, not from the ensemble\'s older one', () => {
    // snow from 8 to 10 only; the ensemble was read at 8, the blend again at 10
    const two = (_, i) => (i >= 16 && i < 18 ? 10 : 0); // hours 16 and 17 UTC are 8 and 9 Pacific
    const e = SN.buildEns(ensAnswer(11, two), DESTINATIONS, NOW).resorts[dest.id];
    assert.equal(e.q[0][0], 200);
    assert.equal(e.today.q[0].length, 16);
    const early = SN.buildSnow(answer(two), DESTINATIONS, {}, NOW).resorts[dest.id];
    assert.equal(SN.ensDay(SN.ensView(e, early, 0), 0, [100]).p[0], 1);
    const late = SN.buildSnow(answer(two), DESTINATIONS, {}, NOW + 2 * H).resorts[dest.id];
    assert.equal(late.days[0].snow[0], 0);
    const d = SN.ensDay(SN.ensView(e, late, 0), 0, [1]);
    assert.equal(d.hi, 0);
    assert.equal(d.p[0], 0);
    assert.equal(SN.ensWindow(SN.ensView(e, late, 0), 0, 5, [1]).p[0], 0);
  });
  test('too few members, or none, say nothing', () => {
    const r = blend();
    assert.equal(SN.ensView(SN.buildEns(ensAnswer(5, () => 1), DESTINATIONS, NOW).resorts[dest.id], r, 0), null);
    assert.equal(SN.ensView(undefined, r, 0), null);
    assert.equal(SN.ensDay(null, 0, [1]), null);
    assert.equal(SN.ensWindow(null, 0, 5, [1]), null);
  });
});

describe('the snow worth a sentence', () => {
  const r = (list) => ({ days: list.map((v) => ({ snow: [v], rain: [0], swe: [v / 10] })) });
  test('the run of snowy days with the largest total', () => {
    assert.deepEqual(SN.snowStory(r([30, 0, 100, 60, 0, 120]), 0), { from: 2, to: 3, total: 160, wet: false });
    assert.equal(SN.snowStory(r([10, 20, 0, 5]), 0), null);
  });
  test('only the first ten days, and rain in it is said', () => {
    assert.equal(SN.snowStory(r([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 300]), 0), null);
    const wet = { days: [{ snow: [60], rain: [8], swe: [6] }] };
    assert.equal(SN.snowStory(wet, 0).wet, true);
  });
});

describe('a day in detail', () => {
  // 1 mm of water an hour from every model at -5 °C: 11 mm of snow an hour at the top
  const r = SN.resortSnow(dest, SN.omSeries(answer(() => 1), DESTINATIONS)[dest.id], NOW);
  test('a day in three parts: before the lifts, lift hours, after', () => {
    const y = r.days[1];
    assert.deepEqual(y.parts[0].map(Math.round), [8, 8, 8].map((h) => Math.round(h * y.snow[0] / 24)));
    assert.ok(Math.abs(y.parts[0].reduce((s, v) => s + v, 0) - y.snow[0]) < 0.5);
    // today began at 8: nothing left of the hours before the lifts
    assert.equal(r.days[0].parts[0][0], 0);
    assert.ok(r.days[0].parts[0][1] > 0);
  });
  test('the day\'s high and low per level, warmer lower down', () => {
    assert.equal(r.days[1].tHi[0], -5);
    assert.equal(r.days[1].tLo[0], -5);
    assert.ok(r.days[1].tHi[2] > r.days[1].tHi[0]);
  });
  test('wind, gusts and cloud come from the models that have them', () => {
    const a = answer(() => 1);
    for (const place of a) for (const m of SN.SNOW_MODELS) if (m.om) {
      place.hourly[`wind_speed_10m_${m.om}`] = place.hourly.time.map(() => 20);
      place.hourly[`wind_gusts_10m_${m.om}`] = place.hourly.time.map((_, i) => (i === 40 ? 90 : 30));
      place.hourly[`cloud_cover_${m.om}`] = place.hourly.time.map(() => 80);
    }
    const w = SN.resortSnow(dest, SN.omSeries(a, DESTINATIONS)[dest.id], NOW);
    assert.equal(w.days[1].wind, 20);
    assert.equal(w.days[1].cloud, 80);
    assert.equal(w.days[1].gust, 90); // hour 40 from midnight UTC is 8 in the morning of the next Pacific day
    assert.equal(w.days[2].gust, 30);
    assert.equal(w.hourly.gust.length, SN.SNOW_HOURS);
    assert.equal(w.hourly.wind[0], 20);
    // without them the day still stands
    assert.equal(r.days[1].gust, null);
    assert.equal(r.hourly.cloud[0], null);
  });
  test('wind chill below 10 °C in wind, the temperature itself otherwise', () => {
    assert.equal(SN.feels(-5, 0), -5);
    assert.equal(SN.feels(15, 40), 15);
    assert.ok(Math.abs(SN.feels(-10, 30) - -19.5) < 0.3);
    assert.equal(SN.feels(null, 30), null);
  });
});

describe('the powder score', () => {
  const day = (parts, o = {}) => ({ snow: [parts.reduce((s, v) => s + v, 0)], swe: [parts.reduce((s, v) => s + v, 0) / 10], rain: [0], gust: 20, parts: [parts], ...o });
  const score = (days, d = days.length - 1) => SN.powder({ days }, d, 0);
  test('stars from the snow on the ground while the lifts run, the evening before included', () => {
    assert.equal(score([day([0, 10, 0])]).stars, 0);
    assert.equal(score([day([20, 20, 0])]).stars, 2);
    assert.equal(score([day([50, 50, 100])]).stars, 3);
    assert.equal(score([day([0, 0, 160]), day([0, 0, 0])]).stars, 4);
    assert.equal(score([day([0, 0, 160]), day([0, 0, 0])]).fresh, 160);
    assert.equal(score([day([200, 200, 0])]).stars, 5);
    // snow after the lifts close is the next day's
    assert.equal(score([day([0, 0, 300])]).stars, 0);
  });
  test('wind, wet snow and rain take stars away; dry snow alone adds none', () => {
    assert.deepEqual(score([day([100, 100, 0], { gust: 85 })]), { stars: 3, fresh: 200, ratio: 10, why: ['windy'] });
    assert.equal(score([day([100, 100, 0], { gust: 60 })]).stars, 3);
    assert.equal(score([day([100, 100, 0], { swe: [30] })]).stars, 3);
    assert.equal(score([day([100, 100, 0], { swe: [14] })]).stars, 4);
    assert.deepEqual(score([day([100, 100, 0], { swe: [14], gust: 60 })]).why, ['dry', 'gusty']);
    assert.equal(score([day([100, 100, 0], { rain: [5] })]).stars, 2);
    assert.equal(score([day([20, 20, 0], { rain: [5], gust: 90 })]).stars, 1);
  });
  test('today keeps the snow already down: from the last file, and from the day a stale file drops', () => {
    // 1 mm of water an hour at 11:1; the last file began at 16 yesterday, the new one at 8 today
    const DAY = 16 * H;
    const old = SN.buildSnow(answer(() => 1), DESTINATIONS, {}, NOW - DAY);
    const now = SN.buildSnow(answer(() => 1), DESTINATIONS, {}, NOW, old).resorts[dest.id];
    assert.equal(now.before.day, '2026-12-01');
    assert.equal(now.before.mm[0], 176); // yesterday 16 to 24 and today 0 to 8
    assert.equal(SN.powder(now, 0, 0).fresh, 264); // and the eight lift hours to come
    // an hour later the hour just gone joins it
    const next = SN.buildSnow(answer(() => 1), DESTINATIONS, {}, NOW + H, { resorts: { [dest.id]: now } }).resorts[dest.id];
    assert.equal(next.before.mm[0], 187);
    assert.equal(SN.buildSnow(answer(() => 1), DESTINATIONS, {}, NOW).resorts[dest.id].before, undefined);
    // an evening that passes hour by hour across fetches is whole the next morning
    let f = SN.buildSnow(answer(() => 1), DESTINATIONS, {}, NOW - 18 * H); // 14 h yesterday
    for (let h = -17; h <= 0; h++) f = SN.buildSnow(answer(() => 1), DESTINATIONS, {}, NOW + h * H, f);
    assert.equal(f.resorts[dest.id].before.mm[0], 176);
    // at 20 h the evening so far is already tomorrow's: 4 hours gone, 4 to come, then 16 of tomorrow
    let e = SN.buildSnow(answer(() => 1), DESTINATIONS, {}, NOW - 18 * H);
    for (let h = -17; h <= -12; h++) e = SN.buildSnow(answer(() => 1), DESTINATIONS, {}, NOW + h * H, e);
    assert.equal(e.resorts[dest.id].before.eve[0], 44);
    assert.equal(SN.powder(e.resorts[dest.id], 1, 0).fresh, 88 + 176);
    // the day the clocks go back has 25 hours: yesterday's 16 h is still found
    const fall = Date.parse('2026-11-01T08:00:00-08:00');
    const hour16 = Date.parse('2026-10-31T16:00:00-07:00');
    const lv = [{}, {}, {}];
    const one = SN.carryBefore({ hourly: { t0: hour16, snow: lv.map(() => [160]) } }, { levels: lv, days: [{ day: '2026-11-01' }], hourly: { t0: fall } });
    assert.equal(one.before.mm[0], 160);
    // and a file from late yesterday read today keeps the part of the evening it had already passed
    let g = SN.buildSnow(answer(() => 1), DESTINATIONS, {}, NOW - 18 * H);
    for (let h = -17; h <= -12; h++) g = SN.buildSnow(answer(() => 1), DESTINATIONS, {}, NOW + h * H, g); // to 20 h
    assert.equal(SN.fromToday(g.resorts[dest.id], NOW).before.mm[0], 88);
    // today's bar is the whole day: at 8 h the eight hours since midnight are behind the forecast
    const gone = SN.goneToday(f.resorts[dest.id]);
    assert.equal(gone.mm[0], 88);
    assert.deepEqual(gone.parts[0], [88, 0, 0]);
    assert.equal(gone.mm[0] + f.resorts[dest.id].days[0].snow[0], 24 * 11);
    // nothing to add from a file written yesterday (the forecast holds today whole), or without a file before
    assert.equal(SN.goneToday(SN.fromToday(g.resorts[dest.id], NOW)), null);
    assert.equal(SN.goneToday(SN.buildSnow(answer(() => 1), DESTINATIONS, {}, NOW).resorts[dest.id]), null);
    // yesterday's file read today: its last evening is carried over
    const stale = SN.fromToday(old.resorts[dest.id], NOW);
    assert.equal(stale.before.mm[0], 88);
    assert.equal(SN.powder(stale, 0, 0).fresh, 88 + 176);
  });
  test('a file without the parts has no score', () => {
    assert.equal(score([{ snow: [100], swe: [10], rain: [0] }]), null);
    assert.equal(SN.powder({ days: [] }, -1, 0), null);
  });
});

test('rows of an older copy are put back once, and the record in use wins', () => {
  const now = { v: 1, points: ['a'], rows: [{ t: 3, e: 1 }, { t: 4, e: 0 }] };
  const old = { rows: [{ t: 1, e: 2 }, { t: 3, e: 0 }] };
  const got = withOldRows(now, old, 't', 10);
  assert.deepEqual(got.rows, [{ t: 1, e: 2 }, { t: 3, e: 1 }, { t: 4, e: 0 }]);
  assert.deepEqual(got.points, ['a']);
  assert.equal(withOldRows(got, old, 't', 10), got);
  assert.equal(withOldRows(now, null, 't', 10), now);
  assert.deepEqual(withOldRows(null, { rows: [{ day: '2026-11-30' }, { day: '2026-11-29' }] }, 'day', 10).rows.map((r) => r.day), ['2026-11-29', '2026-11-30']);
  assert.equal(withOldRows(now, old, 't', 2).rows.length, 2);
});
