// The backcountry avalanche forecast (js/avalanche.js).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { avyUrl, avyFile, avyView } from '../js/avalanche.js';

const at = (s) => Date.parse(s);
const answer = (over = {}) => ({
  published_time: '2026-12-01T15:00:00+00:00', expires_time: '2026-12-02T12:00:00+00:00',
  danger: [{ lower: 1, upper: 2, middle: 1, valid_day: 'current' }, { lower: 1, upper: 3, middle: 2, valid_day: 'tomorrow' }],
  forecast_avalanche_problems: [{ rank: 2, name: 'Storm Slab', likelihood: 'possible', size: ['2'] }, { rank: 1, name: 'Wind Slab', likelihood: 'unlikely', size: ['1', '1.5'] }],
  forecast_zone: [{ url: 'https://www.sierraavalanchecenter.org/forecasts/avalanche/central-sierra-nevada' }],
  ...over,
});

describe('the avalanche forecast', () => {
  test('the file: the day of issue and the next, problems in the forecaster\'s order', () => {
    assert.match(avyUrl(), /center_id=SAC&zone_id=2458/);
    const f = avyFile(answer(), 5);
    assert.equal(f.at, 5);
    assert.deepEqual(f.days, [{ day: '2026-12-01', upper: 2, middle: 1, lower: 1 }, { day: '2026-12-02', upper: 3, middle: 2, lower: 1 }]);
    assert.deepEqual(f.problems, [{ name: 'Wind Slab', likelihood: 'unlikely', size: [1, 1.5] }, { name: 'Storm Slab', likelihood: 'possible', size: [2, 2] }]);
    assert.equal(f.published, at('2026-12-01T15:00:00Z'));
    assert.match(f.link, /sierraavalanchecenter\.org\/forecasts/);
  });
  test('an answer without a forecast is refused; a link that is not https falls back to the centre', () => {
    assert.throws(() => avyFile({}), /no forecast/);
    assert.throws(() => avyFile(null), /no forecast/);
    assert.throws(() => avyFile(answer({ danger: [] })), /no danger/);
    assert.equal(avyFile(answer({ forecast_zone: [{ url: 'javascript:alert(1)' }] })).link, 'https://www.sierraavalanchecenter.org/');
    assert.deepEqual(avyFile(answer({ danger: [{ valid_day: 'current', upper: -1, middle: 7, lower: null }] })).days, [{ day: '2026-12-01', upper: 0, middle: 0, lower: 0 }]);
  });
  test('the view: today first; the outlook stands in until the new forecast is out; nothing once it is old', () => {
    const f = avyFile(answer());
    const a = avyView(f, at('2026-12-01T10:00:00-08:00'));
    assert.deepEqual([a.days.length, a.top, a.outlook, a.problems.length], [2, 2, false, 2]);
    const b = avyView(f, at('2026-12-02T05:00:00-08:00'));
    assert.deepEqual([b.days.length, b.days[0].day, b.top, b.outlook, b.problems.length], [1, '2026-12-02', 3, true, 0]);
    assert.equal(avyView(f, at('2026-12-03T05:00:00-08:00')), null);
    // summer time: half past midnight is already the next day
    const g = avyFile(answer({ published_time: '2027-04-01T14:00:00+00:00' }));
    assert.deepEqual(g.days.map((d) => d.day), ['2027-04-01', '2027-04-02']);
    const c = avyView(g, at('2027-04-02T00:30:00-07:00'));
    assert.deepEqual([c.days[0].day, c.top, c.outlook], ['2027-04-02', 3, true]);
    assert.equal(avyView(null), null);
    assert.equal(avyView(avyFile(answer({ danger: [{ valid_day: 'current', upper: 0, middle: 0, lower: 0 }] })), at('2026-12-01T10:00:00-08:00')), null);
  });
});
