// Share links that carry the car, the short chain record, roadside signs, the ice note, the departure that
// makes the lifts opening, rain on the mountain, and the lists of files that have to be kept in step by hand.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as L from '../js/logic.js';
import { shareQuery, parseShare, parseCar, carCode } from '../js/share.js';
import { recentChain, messageSigns, pastField, addHistory, HISTORY_MAX, PAST_ROWS, PAST_H } from '../scripts/lib.mjs';
import { DESTINATIONS } from '../js/config.js';
import { STR } from '../js/i18n.js';
import { makeData, dest, route, T0, H, NOW, AWD, hourIdx, factor } from './helpers.mjs';

const IDS = DESTINATIONS.map((d) => d.id);
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

describe('share link: the car', () => {
  test('goes into the address and comes back the same', () => {
    const car = { drive: '2wd', snowTires: false, chains: true, ev: false };
    const q = shareQuery({ destId: 'heavenly', direction: 'out', depart: 'now', vehicle: car });
    assert.equal(q, 'resort=heavenly&dir=out&car=2wd-chains');
    assert.deepEqual(parseShare('?' + q, IDS).vehicle, car);
    assert.equal(carCode({ drive: 'awd', snowTires: true, chains: true, ev: true }), 'awd-snow-chains-ev');
  });
  test('a link without one, or with one that cannot be read, names no car', () => {
    assert.equal(parseShare('?resort=heavenly', IDS).vehicle, undefined);
    assert.equal(parseCar('truck-snow'), null);
    assert.equal(parseCar('awd-wings'), null);
    assert.equal(shareQuery({ destId: 'heavenly', direction: 'out', depart: 'now' }), 'resort=heavenly&dir=out'); // alerts link without it
  });
});

describe('chain record', () => {
  test('the season is kept, and the page gets a short cut with the chain levels only', () => {
    assert.ok(HISTORY_MAX >= 24 * 200);
    let hist = null;
    for (let i = 0; i < 100; i++) hist = addHistory(hist, { t: T0 + i * H, e: i % 3, w: 0, s: [1], c: [2], d: [1, 2], m: [3, 4] }, ['pass']);
    const cut = recentChain(hist);
    assert.equal(cut.rows.length, PAST_ROWS);
    assert.deepEqual(cut.rows.at(-1), { t: T0 + 99 * H, e: 0, w: 0 });
    assert.deepEqual(recentChain(null).rows, []);
    assert.equal(L.chainPast(cut, 'out', T0 + 99 * H + 1).cells.length, 48);
    assert.equal(L.pastFile(DESTINATIONS[1]), 'past-kirkwood');
  });
  test('hours before the file are kept for any field', () => {
    const prev = { t0: T0, weather: { pass: { temp: [1, 2, 3], tempPast: [9, 8] } } };
    const past = pastField(prev, 'pass', T0 + 2 * H, 'temp');
    assert.equal(past.length, PAST_H);
    assert.deepEqual(past.slice(-4), [9, 8, 1, 2]);
  });
});

describe('roadside signs', () => {
  const sign = (over = {}, lines = ['CHAINS REQUIRED', '5 MILES AHEAD']) => ({ cms: {
    location: { locationName: '007 - Twin_Bridges', nearbyPlace: 'Twin Bridges', longitude: '-120.12', latitude: '38.81', direction: 'East', route: 'US-50', ...over },
    inService: 'True',
    message: { phase1: { phase1Line1: lines[0] || '', phase1Line2: lines[1] || '', phase1Line3: '' }, phase2: { phase2Line1: lines[2] || '', phase2Line2: '', phase2Line3: '' } },
  } });
  const roads = L.roadsOf(route);
  test('keeps signs on the route that show something, as pages of lines', () => {
    const out = messageSigns({ data: [sign(), sign({}, []), sign({ route: 'SR-49' }), sign({ longitude: '-121.4' }), { cms: { ...sign().cms, inService: 'False' } }, sign({}, ['A', 'B', 'PAGE TWO'])] }, roads, -120.95);
    assert.equal(out.length, 2);
    assert.deepEqual(out[0], { hw: 'US-50', dir: 'East', name: 'Twin Bridges', place: 'Twin Bridges', lat: 38.81, lon: -120.12, pages: [['CHAINS REQUIRED', '5 MILES AHEAD']] });
    assert.deepEqual(out[1].pages, [['A', 'B'], ['PAGE TWO']]);
  });
  test('a direction the road is not travelled in counts for both ways; past the turn-off is left out', () => {
    const ns = DESTINATIONS.find((d) => d.id === 'northstar').route;
    const out = messageSigns({ data: [sign({ route: 'SR-267', direction: 'West', longitude: '-120.04' }), sign({ route: 'I-80', longitude: '-120.02' })] }, L.roadsOf(ns));
    assert.equal(out.length, 1);
    assert.equal(out[0].dir, '');
    assert.equal(L.signsFor({ signs: out }, ns, 'out').length, 1);
    assert.equal(L.signsFor({ signs: out }, ns, 'back').length, 1);
  });
  test('messages about the road are told from slogans', () => {
    const m = (...lines) => L.signMatters({ pages: [lines] });
    for (const x of [['CHAINS REQUIRED', '5 MI AHEAD'], ['NO RESTRICTIONS', 'CARRY CHAINS'], ['TRAFFIC HELD', 'AT TWIN BRIDGES'], ['MINUTES TO:', 'TRUCKEE 33'], ['HWY 50 CLOSED', 'AT ECHO SUMMIT'], ['ICY ROAD']]) assert.ok(m(...x), x.join(' '));
    for (const x of [['DO NOT DRINK', '...AND DRIVE'], ['WORKERS ON FOOT', 'STAY ALERT', 'SLOW DOWN'], ['BIG RIG DRIVERS', 'STOP AND CHECK', 'YOUR BRAKES'], ['REPORT DRUNK DRIVERS', 'CALL POLICE 911'], ['SEE NOTICE']]) assert.ok(!m(...x), x.join(' '));
  });
  test('only the signs facing the trip, in the order it passes them', () => {
    const data = { signs: [{ hw: 'US-50', dir: 'East', lon: -120.1, pages: [['A']] }, { hw: 'US-50', dir: 'West', lon: -120.3, pages: [['B']] }, { hw: 'US-50', dir: 'East', lon: -120.5, pages: [['CHAINS']] }] };
    assert.deepEqual(L.signsFor(data, route, 'out').map((x) => x.lon), [-120.5, -120.1]);
    assert.deepEqual(L.signsFor(data, route, 'out').map((x) => x.matters), [true, false]);
    assert.deepEqual(L.signsFor(data, route, 'back').map((x) => x.lon), [-120.3]);
    assert.deepEqual(L.signsFor({}, route, 'out'), []);
  });
});

describe('ice without snow', () => {
  const depart = NOW + 48 * H; // crosses the pass about 3.4 h later
  const passAt = hourIdx(depart + 3.4 * H);
  const fc = (data) => L.forecastFactors(data, dest, depart, 'out', route.driveHours, NOW, null, AWD);
  const ice = (data) => fc(data).factors.find((f) => f.key === 'ice');
  test('a mild dry day says nothing', () => assert.equal(ice(makeData()), undefined));
  test('a thaw over lying snow, freezing when you cross: a note, not a caution', () => {
    const data = makeData();
    const w = data.weather.pass;
    for (let i = passAt - 40; i < passAt - 30; i++) w.snow[i] = 4; // 40 mm, a day and a half before: under the pack rules
    for (let i = passAt - 2; i <= passAt + 1; i++) w.temp[i] = -3;
    const f = ice(data);
    assert.equal(f.msg, 'iceMelt');
    assert.equal(f.level, 'info');
    assert.equal(f.v.stop.point.id, 'pass');
    assert.equal(fc(data).level, 'ok');
  });
  test('freezing with no snow to melt and no rain: nothing', () => {
    const data = makeData();
    for (let i = passAt - 2; i <= passAt + 1; i++) data.weather.pass.temp[i] = -3;
    assert.equal(ice(data), undefined);
  });
  test('rain earlier, freezing when you cross', () => {
    const data = makeData();
    const w = data.weather.pass;
    for (let i = passAt - 8; i < passAt - 5; i++) w.qpf[i] = 1.5;
    for (let i = passAt - 2; i <= passAt + 1; i++) w.temp[i] = -1;
    assert.equal(ice(data).msg, 'iceRain');
  });
  test('rain from before the file starts counts (qpfPast, tempPast)', () => {
    const data = makeData();
    const soon = NOW; // crosses at about hour 9 of the file
    for (const id of route.mountainPoints) { data.weather[id].qpfPast = new Array(72).fill(0); data.weather[id].tempPast = new Array(72).fill(4); data.weather[id].snowPast = new Array(72).fill(0); }
    const w = data.weather.pass;
    w.qpfPast.fill(2, 70);
    for (let i = 0; i < 12; i++) w.temp[i] = i < 4 ? 4 : -2;
    w.qpf.fill(0);
    const f = L.forecastFactors(data, dest, soon, 'out', route.driveHours, NOW, null, AWD).factors.find((x) => x.key === 'ice');
    assert.equal(f?.msg, 'iceRain');
  });
  test('not said on top of a snow caution', () => {
    const data = makeData();
    const w = data.weather.pass;
    for (let i = passAt - 40; i < passAt - 30; i++) w.snow[i] = 4;
    for (let i = passAt - 2; i <= passAt + 1; i++) { w.temp[i] = -3; w.snow[i] = 6; }
    assert.equal(ice(data), undefined);
  });
  test('it is listed by evaluate() and leaves the verdict alone', () => {
    const data = makeData();
    const w = data.weather.pass;
    for (let i = passAt - 40; i < passAt - 30; i++) w.snow[i] = 4;
    for (let i = passAt - 2; i <= passAt + 1; i++) w.temp[i] = -3;
    const ev = L.evaluate(data, dest, { departMs: depart, direction: 'out', vehicle: AWD, nowMs: NOW });
    assert.equal(factor(ev, 'ice').level, 'info');
    assert.equal(ev.level, 'go');
  });
});

describe('leaving in time for the lifts', () => {
  const ix = L.index(makeData());
  const tomorrow = L.dayKey(NOW + 24 * H);
  const nine = ix.hours.find((x) => x.day === tomorrow && x.h === 9).ms;
  test('the fixed drive time and the time to park, down to five minutes', () => {
    const x = L.leaveBy(makeData(), dest, ix, tomorrow, NOW, AWD);
    assert.equal(x.ms, nine - 30 * 6e4 - route.driveHours * H); // 3 h 45 + 30 min before 9:00 = 4:45
    assert.equal(x.src, 'fixed');
    assert.equal(x.gone, false);
    assert.equal(x.snowMin, 0);
  });
  test('uses the drive time forecast for that departure', () => {
    const pts = Array.from({ length: 48 }, (_, i) => ({ ms: T0 + i * H, sec: 4.5 * 3600, noTrafficSec: 13000 }));
    const data = makeData({ drive: { at: NOW, out: { sec: 13500 }, back: { sec: 13500 }, hourly: { out: pts, back: pts }, long: { out: [], back: [] } } });
    const x = L.leaveBy(data, dest, ix, tomorrow, NOW, AWD);
    assert.equal(x.ms, nine - 30 * 6e4 - 4.5 * H);
    assert.equal(x.src, 'forecast');
  });
  test('snow on the way leaves earlier by the longer end of the estimate', () => {
    const data = makeData();
    for (let i = 24; i < 40; i++) data.weather.pass.snow[i] = 6;
    const x = L.leaveBy(data, dest, ix, tomorrow, NOW, AWD);
    assert.equal(x.snowMin, L.TH.snowDelay.light[1]);
    assert.equal(x.ms, nine - 30 * 6e4 - route.driveHours * H - x.snowMin * 6e4);
  });
  test('snow met only by the earlier departure: the time returned still arrives in time', () => {
    const data = makeData();
    data.weather.kyburz.snow[hourIdx(nine)] = 6; // 6 mm/h at Kyburz at 9:00
    const x = L.leaveBy(data, dest, ix, tomorrow, NOW, AWD);
    const fc = L.forecastFactors(data, dest, x.ms, 'out', route.driveHours, NOW, null, AWD);
    assert.equal(x.snowMin, fc.delay?.[1] ?? 0); // what is reported is what that departure meets
    assert.ok(x.ms + route.driveHours * H + x.snowMin * 6e4 <= nine - 30 * 6e4);
  });
  test('too late for today, and a morning the forecast does not cover', () => {
    assert.equal(L.leaveBy(makeData(), dest, ix, L.dayKey(NOW), NOW + 2 * H, AWD).gone, true);
    assert.equal(L.leaveBy(makeData(), dest, ix, '2027-01-01', NOW, AWD), null);
  });
  test('the week overview carries it on the way out only, and not once it has gone by', () => {
    const out = L.weekOverview(makeData(), dest, ix, 'out', NOW + 2 * H, 5, 21, AWD).rows;
    assert.equal(out[0].open, null); // today: 4:45 has passed
    assert.equal(out[1].open.ms, nine - 30 * 6e4 - route.driveHours * H);
    assert.ok(L.weekOverview(makeData(), dest, ix, 'back', NOW, 5, 21, AWD).rows.every((r) => r.open == null));
  });
});

describe('rain on the mountain', () => {
  const day = L.dayKey(NOW + 24 * H);
  const hrs = (data) => L.index(data).hours.filter((h) => h.day === day && h.h >= 10 && h.h <= 13).map((h) => h.i);
  const row = (data) => L.skiDays(data, dest, L.index(data)).find((d) => d.day === day);
  const wet = (data, id, elevM, level) => { const w = data.weather[id]; w.elevM = elevM; for (const i of hrs(data)) { w.qpf[i] = 1; w.snowLevel[i] = level; } };
  test('dry: nothing', () => assert.equal(row(makeData()).rain, null));
  test('snow level between base and summit: rain at the base', () => {
    const data = makeData();
    wet(data, 'base', 2000, 2400);
    wet(data, 'summit', 3000, 2400);
    assert.equal(row(data).rain, 'base');
    assert.equal(row(data).rainBase, 4);
  });
  test('snow level above the summit: rain top to bottom', () => {
    const data = makeData();
    wet(data, 'base', 2000, 3300);
    wet(data, 'summit', 3000, 3300);
    assert.equal(row(data).rain, 'all');
  });
  test('snow level below the base: snow, not rain', () => {
    const data = makeData();
    wet(data, 'base', 2000, 1500);
    wet(data, 'summit', 3000, 1500);
    assert.equal(row(data).rain, null);
  });
});

describe('lists kept in step by hand', () => {
  const imports = [...read('js/app.js').matchAll(/from '\.\/([\w./-]+\.js)'/g)].map((m) => `js/${m[1]}`);
  test('every module app.js imports is preloaded by index.html', () => {
    for (const f of ['js/app.js', ...imports]) assert.ok(read('index.html').includes(`<link rel="modulepreload" href="${f}">`), f);
  });
  test('every script of the page is in the offline list of sw.js', () => {
    const sw = read('sw.js');
    const own = readdirSync(new URL('../js/', import.meta.url)).filter((f) => f.endsWith('.js')).map((f) => `js/${f}`);
    for (const f of [...own, ...imports, 'css/style.css']) assert.ok(sw.includes(`'${f}'`), f);
  });
  // A key that is missing from the wording file is shown as the key itself; nothing else would notice.
  test('every wording key the page and the alerts name outright exists in both languages', () => {
    const has = (dict, key) => key.split('.').reduce((o, k) => (o == null ? o : o[k]), dict) != null;
    const keys = new Set([...(read('js/app.js') + read('scripts/notify.mjs')).matchAll(/\bt\('([A-Za-z0-9_.]+)'\s*[,)]/g)].map((m) => m[1]));
    assert.ok(keys.size > 150);
    for (const lang of ['zh', 'en']) for (const k of keys) assert.ok(has(STR[lang], k), `${lang}: ${k}`);
  });
});
