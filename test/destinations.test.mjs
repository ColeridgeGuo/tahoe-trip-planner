// Every destination in js/config.js: that its configuration hangs together, that Heavenly is still exactly
// what it was, and that Kirkwood (CA-88), Northstar (I-80 + CA-267) and Palisades (I-80 + CA-89) are judged on their own roads.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DESTINATIONS } from '../site/js/config.js';
import * as L from '../site/js/logic.js';
import { makeT } from '../site/js/i18n.js';
import { incidentDir } from '../site/js/normalize.js';
import { incidentRoad } from '../scripts/lib.mjs';
import { planState, decide } from '../scripts/notify.mjs';
import { makeData, quietChain, factor, closure, incident, liveDrive, AWD, NOW, T0, H, MIN } from './helpers.mjs';

const by = (id) => DESTINATIONS.find((d) => d.id === id);
const heavenly = by('heavenly');
const kirkwood = by('kirkwood');
const northstar = by('northstar');
const palisades = by('palisades');
const cc = (hw, dir, level, lon, lat) => ({ hw, name: `cc ${hw} ${dir} ${lon ?? ''}`, dir, level, lon, lat, status: level > 0 ? `R-${level}` : '' });
const go = (dest, data, direction = 'out') => L.evaluate(data, dest, { departMs: NOW, direction, vehicle: AWD, nowMs: NOW });

describe('destinations', () => {
  test('Heavenly, Kirkwood, Northstar and Palisades, in that order', () => {
    assert.deepEqual(DESTINATIONS.map((d) => d.id), ['heavenly', 'kirkwood', 'northstar', 'palisades']);
    assert.deepEqual(DESTINATIONS.map((d) => d.route.label), ['US-50', 'CA-88', 'I-80', 'I-80']);
  });
  test('Heavenly is unchanged: names, route points and drive-time waypoints', () => {
    const r = heavenly.route;
    assert.deepEqual(heavenly.name, { zh: 'Heavenly', en: 'Heavenly' });
    assert.deepEqual(r.points.map((p) => [p.id, p.name.zh, p.lat, p.lon, p.offsetH ?? null]), [
      ['origin', '圣马特奥', 37.563, -122.3255, 0],
      ['sac', '萨克拉门托', 38.5816, -121.4944, 1.75],
      ['placerville', 'Placerville', 38.7296, -120.7985, 2.4],
      ['kyburz', 'Kyburz', 38.7746, -120.2977, 3.0],
      ['pass', 'Echo Summit 垭口', 38.8121, -120.0303, 3.4],
      ['town', '南太浩湖', 38.9399, -119.9772, 3.75],
      ['base', 'Heavenly 山脚 (California Lodge)', 38.9353, -119.94, null],
      ['summit', 'Heavenly 山顶', 38.9195, -119.9005, null],
    ]);
    assert.deepEqual(r.drivePins, ['kyburz', 'pass']);
    assert.deepEqual(r.mountainPoints, ['kyburz', 'pass', 'town']);
    assert.deepEqual([r.highway, r.outboundDir, r.returnDir, r.driveHours, r.distanceKm], ['US-50', 'East', 'West', 3.75, 335]);
    assert.equal(r.also, undefined);
    assert.equal(r.lonMax, undefined);
  });
  test('Heavenly wording that now takes the destination from the config reads as before', () => {
    const zh = makeT('zh');
    const en = makeT('en');
    assert.equal(zh('m.evCool', { v: '−3°C', climb: heavenly.route.climb.zh }), '沿途最低 −3°C，爬升约 2,250 m，续航会比平时少一些。');
    assert.equal(en('m.evCool', { v: '27°F', climb: heavenly.route.climb.en }), 'Coldest point 27°F with about 7,400 ft of climbing. Expect somewhat less range.');
    assert.equal(zh('m.lift_high', { day: '明天', v: '90 km/h', lifts: heavenly.resort.windLifts.zh }), '明天 山顶最大阵风 90 km/h，Gondola 和山顶缆车很可能因风停运。');
    assert.equal(en('m.lift_high', { day: 'Tomorrow', v: '56 mph', lifts: heavenly.resort.windLifts.en }), 'Tomorrow: summit gusts to 56 mph. Gondola and summit lifts likely on wind hold.');
  });

  // The verdict card builds this key from the level (app.js: t(ev.level + 'Sub')), so a search for the name finds no use.
  test('every verdict level has its line under the headline, in both languages', () => {
    for (const lang of ['zh', 'en']) for (const lv of ['go', 'caution', 'nogo']) assert.notEqual(makeT(lang)(lv + 'Sub'), lv + 'Sub', lang + ' ' + lv);
  });

  for (const d of DESTINATIONS) {
    describe(d.id, () => {
      const r = d.route;
      const pt = (id) => r.points.find((p) => p.id === id);
      test('every point the rest of the config names exists', () => {
        for (const id of [...r.mountainPoints, ...r.drivePins, r.townPoint, ...d.feeds.alertPoints, d.resort.basePoint, d.resort.summitPoint]) assert.ok(pt(id), id);
        assert.equal(new Set(r.points.map((p) => p.id)).size, r.points.length);
      });
      test('starts in San Mateo and the timed points run west to east with rising offsets (the last may turn back west)', () => {
        assert.deepEqual(r.points[0].name, { zh: '圣马特奥', en: 'San Mateo' });
        const timed = r.points.filter((p) => p.offsetH != null);
        assert.equal(timed.at(-1).id, r.townPoint);
        assert.equal(timed.at(-1).offsetH, r.driveHours);
        for (let i = 1; i < timed.length; i++) {
          assert.ok(timed[i].offsetH > timed[i - 1].offsetH, timed[i].id);
          // The resort end can lie west of where the trip leaves the main highway (Olympic Valley, down CA-89 from Truckee).
          if (!(r.also && i === timed.length - 1)) assert.ok(timed[i].lon > timed[i - 1].lon, timed[i].id);
        }
      });
      test('drive-time waypoints are mountain points only, never a town centre', () => {
        assert.ok(r.drivePins.length > 0);
        for (const id of r.drivePins) {
          assert.equal(pt(id).role, 'mountain', id);
          assert.ok(r.mountainPoints.includes(id), id);
          assert.notEqual(id, r.townPoint);
        }
      });
      test('coordinates are ones the NWS point lookup accepts (at most 4 decimals)', () => {
        for (const p of r.points) for (const v of [p.lat, p.lon]) assert.equal(+v.toFixed(4), v, `${p.id} ${v}`);
      });
      test('roads, feeds and resort are filled in', () => {
        for (const road of L.roadsOf(r)) {
          assert.ok(d.feeds.chainHighways.includes(road.highway), road.highway);
          assert.ok(road.label && road.outboundDir && road.returnDir && road.outboundDir !== road.returnDir);
        }
        for (const a of r.alternates) assert.ok(d.feeds.chainHighways.includes(a.highway), a.highway);
        assert.match(d.feeds.incidentMatch, new RegExp(r.highway.replace(/\D/g, '')));
        assert.ok(d.feeds.camRoads || d.feeds.camHighway);
        assert.ok(d.resort.cams.length > 0);
        for (const c of d.resort.cams) assert.match(c.embed, /^https:\/\//);
        for (const k of ['cams', 'lifts', 'snow']) assert.match(d.resort.links[k], /^https:\/\//);
        for (const o of [d.name, r.climb, d.resort.windLifts]) assert.ok(o.zh && o.en);
      });
      test('has a map line from San Mateo to the destination, saved for offline use', async () => {
        const line = (await import(`../site/js/routes/${d.id}.js`)).default;
        const near = (a, p) => Math.hypot(a[0] - p.lat, (a[1] - p.lon) * 0.78) < 0.02;
        assert.ok(line.length > 100);
        assert.ok(near(line[0], r.points[0]));
        assert.ok(near(line.at(-1), pt(r.townPoint)));
        assert.ok(readFileSync(new URL('../site/sw.js', import.meta.url), 'utf8').includes(`'js/routes/${d.id}.js'`));
      });
      test('quiet roads and weather: go, both ways', () => {
        const data = makeData({}, r);
        assert.equal(go(d, data).level, 'go');
        assert.equal(go(d, data, 'back').level, 'go');
      });
      test('heavy snow on any of its mountain points is caution; in the valley it is not', () => {
        for (const id of r.mountainPoints) {
          const data = makeData({}, r);
          data.weather[id].snow.fill(30);
          assert.equal(factor(go(d, data), 'snow').msg, 'snowHeavy', id);
        }
        const data = makeData({}, r);
        data.weather[r.points[1].id].snow.fill(30);
        assert.equal(factor(go(d, data), 'snow').level, 'ok');
      });
      test('week overview: seven days of departures with drive times, both ways', () => {
        const grid = (dir) => Array.from({ length: 97 }, (_, i) => ({ ms: T0 + i * 2 * H, sec: (r.driveHours + (i % 12 === 8 ? 1 : 0)) * 3600, noTrafficSec: r.driveHours * 3600, stops: null }));
        const data = makeData({ drive: liveDrive({ long: { out: grid(), back: grid() } }) }, r);
        for (const dir of ['out', 'back']) {
          const wk = L.weekOverview(data, d, L.index(data), dir, NOW);
          assert.equal(wk.rows.length, 7);
          assert.ok(wk.rows.every((row) => row.cells.some((c) => c.drive)), dir);
          assert.equal(wk.lo, r.driveHours * 3600);
          assert.equal(wk.hi, (r.driveHours + 1) * 3600);
        }
      });
      test('change alert: the notification names this destination and its highway', () => {
        const data = makeData({}, r);
        const plan = { dest: d.id, direction: 'out', departMs: NOW + 3 * H, setAt: NOW };
        const cur = planState(data, d, plan, AWD, NOW);
        assert.deepEqual([cur.level, cur.chain], ['go', 0]);
        const first = decide(null, cur, plan, d, 'zh', NOW);
        assert.ok(first.title.startsWith(d.name.zh));
        assert.ok(first.body.includes(r.label));
        const worse = planState(makeData({ chain: [...quietChain(r), cc(r.highway, r.outboundDir, 2)] }, r), d, plan, { ...AWD, chains: false }, NOW);
        const msg = decide(first.told, worse, plan, d, 'zh', NOW);
        assert.ok(msg.body.includes('R2'));
        assert.equal(msg.told.level, 'nogo');
      });
    });
  }
});

describe('Kirkwood: CA-88', () => {
  const r = kirkwood.route;
  test('chain control on SR-88 eastbound decides the trip out, westbound the trip back', () => {
    const data = makeData({ chain: [cc('SR-88', 'East', 3, -120.37), cc('SR-88', 'West', 0, -120.08)] }, r);
    assert.equal(go(kirkwood, data).level, 'nogo');
    assert.equal(go(kirkwood, data, 'back').level, 'go');
  });
  test('US-50 and I-80 chain control do not touch it', () => {
    const data = makeData({ chain: [...quietChain(r), cc('US-50', 'East', 3, -120.1), cc('I-80', 'East', 3, -120.4)] }, r);
    assert.equal(go(kirkwood, data).level, 'go');
    assert.equal(L.chainOn(data, r, 'out').max, 0);
    // With no checkpoint of its own road in the feed it cannot be confirmed, whatever the other roads say.
    assert.equal(L.chainOn(makeData({ chain: [cc('US-50', 'East', 3, -120.1)] }, r), r, 'out').max, -1);
  });
  test('checkpoints past the resort turn-off (Caples Lake, Carson Pass) are not on the trip', () => {
    const data = makeData({ chain: [cc('SR-88', 'East', 4, -120.043), cc('SR-88', 'West', 4, -119.955), cc('SR-88', 'East', 1, -120.109)] }, r);
    assert.equal(L.chainOn(data, r, 'out').max, 1);
    assert.equal(L.chainOn(data, r, 'back').max, -1);
    assert.equal(factor(go(kirkwood, data), 'chain').msg, 'chainR1Pass');
  });
  test('Carson Spur closed for avalanche control: no-go', () => {
    const data = makeData({ closures: [closure({ hw: 'SR-88', dir: 'East / West', lon: -120.109 })] }, r);
    assert.equal(go(kirkwood, data).level, 'nogo');
    assert.equal(go(kirkwood, data, 'back').level, 'nogo');
  });
  test('a closure that starts past the turn-off but reaches back onto the trip still counts', () => {
    const over = makeData({ closures: [closure({ hw: 'SR-88', dir: 'West', lon: -120.06, endLon: -120.109 })] }, r);
    assert.equal(go(kirkwood, over, 'back').level, 'nogo');
    assert.equal(go(kirkwood, over).level, 'go');
    const past = makeData({ closures: [closure({ hw: 'SR-88', dir: 'West', lon: -119.95, endLon: -120.043 })] }, r);
    assert.equal(go(kirkwood, past, 'back').level, 'go');
  });
  test('the drive is pinned to two points on the mountain stretch of CA-88', () => {
    assert.deepEqual(r.drivePins, ['hams', 'spur']);
    assert.ok(r.points.filter((p) => r.drivePins.includes(p.id)).every((p) => !p.pin));
  });
});

describe('Northstar: I-80, then CA-267', () => {
  const r = northstar.route;
  test('its roads: I-80 east/west and CA-267 south/north', () => {
    assert.deepEqual(L.roadsOf(r).map((x) => [x.highway, x.label, x.outboundDir, x.returnDir]), [['I-80', 'I-80', 'East', 'West'], ['SR-267', 'CA-267', 'South', 'North']]);
    assert.deepEqual(L.roadsOf(heavenly.route).map((x) => x.highway), ['US-50']);
  });
  test('chain control on I-80 eastbound decides the trip out', () => {
    const data = makeData({ chain: [...quietChain(r), cc('I-80', 'East', 3, -120.45)] }, r);
    assert.equal(go(northstar, data).level, 'nogo');
    assert.equal(go(northstar, data, 'back').level, 'go');
  });
  test('chain control on CA-267 counts too: southbound out, northbound back', () => {
    const south = makeData({ chain: [...quietChain(r), cc('SR-267', 'South', 3, -120.148)] }, r);
    assert.equal(go(northstar, south).level, 'nogo');
    assert.equal(go(northstar, south, 'back').level, 'go');
    const north = makeData({ chain: [...quietChain(r), cc('SR-267', 'North', 3, -120.038)] }, r);
    assert.equal(go(northstar, north).level, 'go');
    assert.equal(go(northstar, north, 'back').level, 'nogo');
  });
  test('one road clear and no checkpoint at all for the other: cannot confirm, not "no chain control"', () => {
    const data = makeData({ chain: [cc('I-80', 'East', 0, -120.45), cc('I-80', 'West', 0, -120.45)] }, r);
    assert.equal(L.chainOn(data, r, 'out').max, -1);
    assert.equal(go(northstar, data).level, 'caution');
    // A restriction that is known still wins.
    assert.equal(L.chainOn(makeData({ chain: [cc('I-80', 'East', 2, -120.45)] }, r), r, 'out').max, 2);
  });
  test('the stricter of the two roads is the one reported', () => {
    const data = makeData({ chain: [cc('I-80', 'East', 1, -120.45), cc('SR-267', 'South', 2, -120.148)] }, r);
    const c = L.chainOn(data, r, 'out');
    assert.equal(c.max, 2);
    assert.deepEqual(c.active.map((x) => x.hw), ['I-80', 'SR-267']);
    assert.equal(planState(data, northstar, { direction: 'out', departMs: NOW + H }, AWD, NOW).chain, 2);
  });
  test('I-80 east of the CA-267 junction (Boca, Floriston, the state line) is not on the trip', () => {
    const data = makeData({ chain: [...quietChain(r), cc('I-80', 'East', 4, -120.084), cc('I-80', 'West', 4, -119.998)], closures: [closure({ hw: 'I-80', dir: 'East', lon: -120.03 })], incidents: [incident({ hw: 'I-80', dir: 'East', lon: -120.03 })] }, r);
    assert.equal(go(northstar, data).level, 'go');
    assert.equal(go(northstar, data, 'back').level, 'go');
  });
  test('a closed rest area or side street is not a closed freeway', () => {
    const data = makeData({ closures: [closure({ hw: 'I-80', dir: 'East', facility: 'Rest Area', from: 'Route 80', to: 'Donner Summit Rest Area (EB)', end: null }), closure({ hw: 'I-80', dir: 'East', facility: 'Surface Street', delayMin: 30 }), closure({ hw: 'I-80', dir: 'East', facility: 'Park & Ride Lot', from: 'Route 80', to: 'Penryn Rd Park & Ride Lot' })] }, r);
    assert.equal(go(northstar, data).level, 'go');
    assert.equal(factor(go(northstar, data), 'closures').msg, 'closedNone');
    assert.equal(go(northstar, makeData({ closures: [closure({ hw: 'I-80', dir: 'East', facility: 'Mainline' })] }, r)).level, 'nogo');
  });
  test('closures and incidents are matched to the direction on their own road', () => {
    const data = makeData({ closures: [closure({ hw: 'SR-267', dir: 'South', lon: -120.12 })], incidents: [incident({ hw: 'SR-267', dir: 'North', lon: -120.12 })] }, r);
    assert.equal(factor(go(northstar, data), 'closures').msg, 'closedFull');
    assert.equal(factor(go(northstar, data), 'incidents').v.all.length, 0);
    assert.equal(factor(go(northstar, data, 'back'), 'closures').msg, 'closedNone');
    assert.equal(factor(go(northstar, data, 'back'), 'incidents').v.serious.length, 1);
  });
  test('records saved before roads were told apart count for the main highway', () => {
    const data = makeData({ closures: [closure({ dir: 'East' })] }, r);
    assert.equal(go(northstar, data).level, 'nogo');
    assert.equal(go(northstar, data, 'back').level, 'go');
  });
  test('the waypoint on the divided freeway has a spot on each carriageway, a stone throw apart', () => {
    assert.deepEqual(r.drivePins, ['pass']);
    const p = r.points.find((x) => x.id === 'pass');
    for (const k of ['out', 'back']) assert.ok(Math.hypot(p.pin[k][0] - p.lat, p.pin[k][1] - p.lon) < 0.002, k);
    assert.notDeepEqual(p.pin.out, p.pin.back);
  });
});

describe('Palisades: I-80, then CA-89 from Truckee to Olympic Valley', () => {
  const r = palisades.route;
  // Checkpoints as Caltrans lists them on CA-89, north to south.
  const HOBART = [-120.1877, 39.398], PROSSER = [-120.1724, 39.3414], RIVER = [-120.204, 39.3152], OV_N = [-120.1988, 39.2065], OV_S = [-120.2009, 39.2021], TAHOE_CITY = [-120.144, 39.1663], EMERALD = [-120.0852, 38.9514];
  test('its roads: I-80 east/west and CA-89 south/north', () => {
    assert.deepEqual(L.roadsOf(r).map((x) => [x.highway, x.label, x.outboundDir, x.returnDir]), [['I-80', 'I-80', 'East', 'West'], ['SR-89', 'CA-89', 'South', 'North']]);
  });
  test('chain control on I-80 and on CA-89 between Truckee and Olympic Valley decides the trip', () => {
    assert.equal(go(palisades, makeData({ chain: [...quietChain(r), cc('I-80', 'East', 3, -120.45)] }, r)).level, 'nogo');
    const south = makeData({ chain: [...quietChain(r), cc('SR-89', 'South', 3, ...RIVER)] }, r);
    assert.equal(go(palisades, south).level, 'nogo');
    assert.equal(go(palisades, south, 'back').level, 'go');
    const north = makeData({ chain: [...quietChain(r), cc('SR-89', 'North', 3, ...OV_N)] }, r);
    assert.equal(go(palisades, north).level, 'go');
    assert.equal(go(palisades, north, 'back').level, 'nogo');
  });
  test('the rest of CA-89 is not on the trip: Emerald Bay closed, Tahoe City, the road north of I-80', () => {
    const data = makeData({
      chain: [...quietChain(r), cc('SR-89', 'North', 4, ...EMERALD), cc('SR-89', 'South', 4, ...EMERALD), cc('SR-89', 'South', 3, ...OV_S), cc('SR-89', 'North', 3, ...TAHOE_CITY), cc('SR-89', 'North', 3, ...PROSSER), cc('SR-89', 'South', 3, ...HOBART)],
      closures: [closure({ hw: 'SR-89', dir: 'South', lat: 38.95, lon: -120.09, endLat: 38.98, endLon: -120.1 }), closure({ hw: 'SR-89', dir: 'North', lat: 39.4, lon: -120.19, endLat: 39.5, endLon: -120.28 })],
      incidents: [incident({ hw: 'SR-89', dir: 'South', lat: 39.1, lon: -120.15 })],
    }, r);
    for (const dir of ['out', 'back']) {
      assert.equal(go(palisades, data, dir).level, 'go', dir);
      assert.equal(L.chainOn(data, r, dir).max, 0, dir);
    }
  });
  test('a closure that reaches into the stretch counts, whichever end is logged first', () => {
    for (const [lat, endLat] of [[39.1663, 39.25], [39.25, 39.1663]]) {
      const data = makeData({ closures: [closure({ hw: 'SR-89', dir: 'South', lat, lon: -120.2, endLat, endLon: -120.2 })] }, r);
      assert.equal(go(palisades, data).level, 'nogo');
      assert.equal(go(palisades, data, 'back').level, 'go');
    }
  });
  test('only the west-shore checkpoints with no row on the stretch: cannot confirm, not "no chain control"', () => {
    const data = makeData({ chain: [cc('I-80', 'East', 0, -120.45), cc('SR-89', 'South', 0, ...EMERALD)] }, r);
    assert.equal(L.chainOn(data, r, 'out').max, -1);
  });
  test('I-80 east of the CA-89 exit (the rest of Truckee and beyond) is not on the trip', () => {
    const data = makeData({ chain: [...quietChain(r), cc('I-80', 'East', 4, -120.084)], closures: [closure({ hw: 'I-80', dir: 'East', lon: -120.17 })] }, r);
    assert.equal(go(palisades, data).level, 'go');
  });
  test('onStretch: no limits, missing coordinates and one-ended records', () => {
    const ca89 = L.roadsOf(r)[1];
    assert.equal(L.onStretch({}, 1, 2), true);
    assert.equal(L.onStretch(ca89, undefined, undefined), true);
    assert.equal(L.onStretch(ca89, 39.3152, -120.204), true);
    assert.equal(L.onStretch(ca89, 39.2021, -120.2009), false);
    assert.equal(L.onStretch(ca89, 39.3414, -120.1724), false);
    assert.equal(L.onStretch({ lonMax: -120.2 }, 39.3, -120.19), false);
    assert.equal(L.onStretch({ lonMax: -120.2 }, 39.3, -120.19, 39.3, -120.3), true);
  });
  test('the alternate comes up the west shore: CA-89 from South Lake Tahoe to Olympic Valley', () => {
    const data = makeData({ chain: [...quietChain(r), cc('US-50', 'East', 0, -120.2), cc('SR-89', 'North', 4, ...EMERALD), cc('SR-89', 'North', 2, ...OV_N)] }, r);
    assert.equal(L.altChain(data, r.alternates[0], 'out').max, 4);
    assert.equal(L.altChain(makeData({ chain: [cc('US-50', 'East', 0, -120.2), cc('SR-89', 'North', 0, ...TAHOE_CITY), cc('SR-89', 'North', 2, ...OV_N)] }, r), r.alternates[0], 'out').max, 0);
  });
  test('the Google Maps link ends at the village and goes over Donner Summit', () => {
    const q = new URL(L.mapsUrl(palisades, 'out')).searchParams;
    assert.equal(q.get('destination'), 'The Village at Palisades Tahoe, Olympic Valley, CA');
    assert.equal(q.get('waypoints'), '39.33949,-120.347');
  });
});

describe('CHP incidents: which road, which way', () => {
  const road = (dest, loc, desc = '') => incidentRoad(loc, desc, L.roadsOf(dest.route), dest.feeds.incidentMatch, incidentDir);
  test('Heavenly: US-50 as before', () => {
    assert.deepEqual(road(heavenly, 'Us50 E / Sly Park Rd'), { hw: 'US-50', dir: 'East' });
    assert.deepEqual(road(heavenly, 'Kyburz', 'WB 50 JEO KYBURZ'), { hw: 'US-50', dir: 'West' });
    assert.equal(road(heavenly, 'I80 E / Sr267'), null);
    assert.equal(road(heavenly, '1500 Main St'), null);
  });
  test('Kirkwood: SR-88', () => {
    assert.deepEqual(road(kirkwood, 'Sr88 W / Mormon Emigrant Trl'), { hw: 'SR-88', dir: 'West' });
    assert.deepEqual(road(kirkwood, 'Kirkwood Meadows Dr', 'EB 88 AT CARSON SPUR'), { hw: 'SR-88', dir: 'East' });
    assert.equal(road(kirkwood, '1880 Ridge Rd'), null);
  });
  test('Northstar: I-80 first, then CA-267 in its own directions', () => {
    assert.deepEqual(road(northstar, 'I80 W / Donner Lake Rd'), { hw: 'I-80', dir: 'West' });
    assert.deepEqual(road(northstar, 'Sr267 S / Northstar Dr'), { hw: 'SR-267', dir: 'South' });
    assert.deepEqual(road(northstar, 'Brockway Rd', 'NB 267 JSO AIRPORT RD'), { hw: 'SR-267', dir: 'North' });
    assert.deepEqual(road(northstar, 'I80 E / Sr267'), { hw: 'I-80', dir: 'East' });
    assert.deepEqual(road(northstar, 'Sr267 / Airport Rd'), { hw: 'SR-267', dir: '' });
    assert.equal(road(northstar, 'Us50 E / Sly Park Rd'), null);
  });
  test('Palisades: I-80 first, then CA-89 in its own directions', () => {
    assert.deepEqual(road(palisades, 'I80 E / Donner Pass Rd'), { hw: 'I-80', dir: 'East' });
    assert.deepEqual(road(palisades, 'Sr89 S / Olympic Valley Rd'), { hw: 'SR-89', dir: 'South' });
    assert.deepEqual(road(palisades, 'W River St', 'NB 89 JSO W RIVER ST'), { hw: 'SR-89', dir: 'North' });
    assert.equal(road(palisades, 'Sr267 S / Northstar Dr'), null);
  });
});

describe('Drive times: TomTom for Heavenly only, a Google Maps link for the others', () => {
  test('only Heavenly spends TomTom requests', () => {
    assert.deepEqual(DESTINATIONS.map((d) => d.driveTimes), ['tomtom', 'maps', 'maps', 'maps']);
  });
  test('the link goes from home to the resort through the mountain pins, and back the other way round', () => {
    const out = new URL(L.mapsUrl(kirkwood, 'out')).searchParams;
    assert.equal(out.get('api'), '1');
    assert.equal(out.get('travelmode'), 'driving');
    assert.equal(out.get('origin'), '37.563,-122.3255');
    assert.equal(out.get('destination'), kirkwood.route.mapsPlace);
    assert.equal(out.get('waypoints'), '38.5446,-120.371|38.7056,-120.109');
    const back = new URL(L.mapsUrl(kirkwood, 'back')).searchParams;
    assert.equal(back.get('origin'), kirkwood.route.mapsPlace);
    assert.equal(back.get('destination'), '37.563,-122.3255');
    assert.equal(back.get('waypoints'), '38.7056,-120.109|38.5446,-120.371');
  });
  test('Heavenly has the link too, through Kyburz and Echo Summit', () => {
    const q = new URL(L.mapsUrl(heavenly, 'out')).searchParams;
    assert.equal(q.get('destination'), heavenly.route.mapsPlace);
    assert.equal(q.get('waypoints'), '38.7746,-120.2977|38.8121,-120.0303');
  });
  test('a pin on a divided road uses the carriageway of that direction', () => {
    assert.equal(new URL(L.mapsUrl(northstar, 'out')).searchParams.get('waypoints'), '39.33949,-120.347');
    assert.equal(new URL(L.mapsUrl(northstar, 'back')).searchParams.get('waypoints'), '39.33995,-120.34771');
  });
  test('at most 3 waypoints (what a phone browser accepts) and well under the 2,048 character limit', () => {
    for (const d of DESTINATIONS) for (const dir of ['out', 'back']) {
      assert.ok(d.route.drivePins.length <= 3);
      assert.ok(L.mapsUrl(d, dir).length < 500);
    }
  });
  test('without drive data the verdict says the time is an estimate and no drive factor decides', () => {
    const ev = go(kirkwood, makeData({ drive: null }));
    assert.equal(ev.drive.src, 'fixed');
    assert.deepEqual(ev.factors.find((f) => f.key === 'drive'), { key: 'drive', level: 'info', msg: 'driveMaps' });
  });
});
