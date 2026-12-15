// The season record at the SNOTEL stations (js/season.js).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { seasonStart, seasonUrl, seasonStations, seasonStats } from '../site/js/season.js';

const NOW = Date.parse('2026-12-02T09:00:00-08:00');
const ID = '1067:CA:SNTL';
const val = (date, value, median) => ({ date, value, ...(median == null ? {} : { median }) });
const answer = (depth, swe) => [{ stationTriplet: ID, data: [{ stationElement: { elementCode: 'SNWD' }, values: depth }, { stationElement: { elementCode: 'WTEQ' }, values: swe }] }];

describe('the season at a station', () => {
  test('the season starts on 1 October, of last year until then', () => {
    assert.equal(seasonStart(NOW), '2026-10-01');
    assert.equal(seasonStart(Date.parse('2027-03-01T00:00:00-08:00')), '2026-10-01');
    assert.equal(seasonStart(Date.parse('2026-09-30T23:00:00-08:00')), '2025-10-01');
    assert.match(seasonUrl([ID, '518:CA:SNTL'], NOW), /stationTriplets=1067%3ACA%3ASNTL%2C518%3ACA%3ASNTL.*duration=DAILY.*beginDate=2026-10-01&endDate=2026-12-02.*MEDIAN/);
  });
  test('one entry a day in mm, null where there is no reading; a station without depth is left out', () => {
    const out = seasonStations(answer([val('2026-10-01', 0), val('2026-10-03', 2)], [val('2026-10-03', 0.5, 0.2)]), [ID, 'x'], Date.parse('2026-10-04T09:00:00-08:00'));
    assert.deepEqual(out, { [ID]: { d0: '2026-10-01', depth: [0, null, 51, null], swe: [null, null, 13, null], med: [null, null, 5, null] } });
    assert.deepEqual(seasonStations([], [ID], NOW), {});
    assert.deepEqual(seasonStations(null, [ID], NOW), {});
  });
  test('rises add up, drops count as nothing', () => {
    //                       1   2   3    4    5    6    7    8    9   10
    const depth = [0, 0, 100, 80, 300, 280, 260, 260, 400, 390].map((v) => v);
    const st = { d0: '2026-10-01', depth, swe: depth.map((v) => v / 10), med: depth.map(() => 20) };
    const x = seasonStats(st);
    assert.equal(x.day, '2026-10-10');
    assert.equal(x.depth, 390);
    assert.equal(x.total, 100 + 220 + 140);
    assert.equal(x.new3, 140);
    assert.equal(x.new7, 220 + 140);
    assert.deepEqual(x.rises.map((r) => r.mm), [0, 220, 0, 0, 0, 140, 0]);
    assert.equal(x.rises.at(-1).day, '2026-10-10'); // the last day with a reading
    assert.equal(x.pct, 39 / 20);
  });
  test('a gap gives no figure for the days beside it; a tiny median gives no share', () => {
    const x = seasonStats({ d0: '2026-10-01', depth: [0, null, 50, 70, null], swe: [0, 1, 2, 3, null], med: [0, 1, 2, 3, null] });
    assert.equal(x.day, '2026-10-04');
    assert.equal(x.total, 20);
    assert.equal(x.pct, null);
    assert.equal(seasonStats({ d0: '2026-10-01', depth: [null], swe: [null], med: [null] }), null);
    assert.equal(seasonStats(undefined), null);
  });
});
