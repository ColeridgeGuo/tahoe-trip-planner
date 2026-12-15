// The snow map's forecast grid and layer addresses (js/snowmap.js).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { GRID, gridUrl, gridFile, gridSum, gridAt, gridPixels, gridBounds, snowSteps, snowStep, SNOW_RGB, depthTileUrl, radarTiles } from '../site/js/snowmap.js';

const G = { lat0: 38, lon0: -121, step: 0.5, rows: 2, cols: 3 };
const NOW = Date.parse('2026-12-02T09:00:00-08:00');
const point = (snow) => ({ daily: { time: ['2026-12-02', '2026-12-03'], snowfall_sum: snow } });

describe('the snow map', () => {
  test('one request for every point of the grid, row by row from the south-west', () => {
    const q = new URL(gridUrl(G)).searchParams;
    assert.equal(q.get('latitude'), '38,38,38,38.5,38.5,38.5');
    assert.equal(q.get('longitude'), '-121,-120.5,-120,-121,-120.5,-120');
    assert.equal(q.get('daily'), 'snowfall_sum');
    assert.equal(new URL(gridUrl()).searchParams.get('latitude').split(',').length, GRID.rows * GRID.cols);
    assert.deepEqual(gridBounds(G), [[38, -121], [38.5, -120]]);
  });
  test('the file: mm a day at every point; a wrong or empty answer is refused', () => {
    const f = gridFile([point([0, 1.24]), point([2, null]), point([0, 0]), point([10, 5]), point([0, 0]), point([0, 0])], NOW, G);
    assert.equal(f.at, NOW);
    assert.equal(f.d0, '2026-12-02');
    assert.deepEqual(f.days[0], [0, 20, 0, 100, 0, 0]);
    assert.deepEqual(f.days[1], [12, null, 0, 50, 0, 0]);
    assert.equal(f.days.length, 7);
    assert.throws(() => gridFile([point([1])], NOW, G), /1 points/);
    assert.throws(() => gridFile(null, NOW, G), /no points/);
    assert.throws(() => gridFile(new Array(6).fill(point([null, null])), NOW, G), /no snowfall/);
  });
  test('days add up; between the points the value is blended', () => {
    const f = { ...G, days: [[0, 20, 0, 100, 0, 0], [12, null, 0, 50, 0, 0], [1, 1, 1, 1, 1, 1]] };
    assert.deepEqual(gridSum(f, 0, 2), [12, 20, 0, 150, 0, 0]);
    assert.deepEqual(gridSum(f, 1, 7), [13, 1, 1, 51, 1, 1]);
    const v = [0, 100, 0, 200, 0, 0];
    assert.equal(gridAt(f, v, 38, -120.5), 100);
    assert.equal(gridAt(f, v, 38, -120.75), 50);
    assert.equal(gridAt(f, v, 38.25, -121), 100);
    assert.equal(gridAt(f, v, 38.5, -120), 0);
    assert.equal(gridAt(f, v, 37.9, -121), null);
    assert.equal(gridAt(f, [null, 1, 1, 1, 1, 1], 38.1, -120.9), null);
  });
  test('colour steps in round inches or round centimetres; under the first nothing is drawn', () => {
    assert.equal(snowSteps(true).length, SNOW_RGB.length);
    assert.equal(snowSteps(false).length, SNOW_RGB.length);
    assert.equal(snowStep(9, snowSteps(false)), -1);
    assert.equal(snowStep(10, snowSteps(false)), 0);
    assert.equal(snowStep(12.7, snowSteps(true)), 0);
    assert.equal(snowStep(5000, snowSteps(true)), 6);
    const f = { ...G, days: [] };
    const px = gridPixels(f, [0, 0, 700, 0, 0, 700], snowSteps(false), 4);
    assert.deepEqual([px.w, px.h, px.data.length], [8, 4, 8 * 4 * 4]);
    assert.equal(px.data[3], 0); // the west edge: no snow, transparent
    assert.deepEqual([...px.data.slice(7 * 4, 8 * 4)], [...SNOW_RGB[6], 255]); // the east edge
  });
  test('the depth picture is asked for by the tile\'s corners; the radar address changes every five minutes', () => {
    const q = new URL(depthTileUrl(1, 0, 0)).searchParams;
    assert.deepEqual(q.get('bbox').split(',').map((v) => Math.round(+v)), [-20037508, 0, 0, 20037508]);
    assert.equal(q.get('layers'), 'show:3');
    assert.notEqual(radarTiles(NOW), radarTiles(NOW + 3e5));
    assert.equal(radarTiles(NOW), radarTiles(NOW + 1000));
  });
});
