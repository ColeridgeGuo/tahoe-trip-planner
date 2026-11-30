// The 15-day snowfall forecast (js/snow.js): rain or snow by elevation, the snow ratio, how the models are
// blended, and the history kept for checking it later.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { DESTINATIONS } from '../js/config.js';
import * as SN from '../js/snow.js';
import { addSnowHistory, SNOW_HISTORY_MAX } from '../scripts/lib.mjs';
import { dayKey } from '../js/logic.js';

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
