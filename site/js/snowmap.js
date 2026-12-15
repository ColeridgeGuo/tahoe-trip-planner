// The snow map of the resort tab: where snow is forecast to fall around the lake, on a grid of points read
// from one model (NBM, whose snowfall is its own, on a 2.5 km grid). Used by the fetch script, which writes
// data/snowmap.json, and by the page, which draws it over the map. The radar and the snow depth layers of
// that map are pictures served by NOAA and need nothing from here but their addresses.
const DAYS = 7;

// The points: `rows` from south to north, `cols` from west to east, `step` degrees apart. From the foothills
// west of the crest to the Carson Valley, Kirkwood to north of Truckee.
export const GRID = { lat0: 38.3, lon0: -121.1, step: 0.1, rows: 14, cols: 15 };
const coord = (v0, i, step) => +(v0 + i * step).toFixed(3);

// One request for every point, row by row.
export function gridUrl(g = GRID) {
  const lat = [], lon = [];
  for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) { lat.push(coord(g.lat0, r, g.step)); lon.push(coord(g.lon0, c, g.step)); }
  const q = new URLSearchParams({ latitude: lat.join(','), longitude: lon.join(','), daily: 'snowfall_sum', models: 'ncep_nbm_conus', forecast_days: String(DAYS), timezone: 'America/Los_Angeles' });
  return `https://api.open-meteo.com/v1/forecast?${q}`;
}

// From the service's answer: { at, d0, ...grid, days } where days[k] is the snowfall of day k (from `d0`, the
// day the forecast starts on) at every point in mm, row by row. Throws when the answer is not the grid asked
// for or holds no figure at all, so the last file is kept.
export function gridFile(json, nowMs = Date.now(), g = GRID) {
  const n = g.rows * g.cols;
  if (!Array.isArray(json) || json.length !== n) throw new Error(`snow map: ${Array.isArray(json) ? json.length : 'no'} points in the answer, ${n} asked for`);
  const d0 = json[0]?.daily?.time?.[0];
  if (!d0) throw new Error('snow map: no days in the answer');
  let any = false;
  const days = Array.from({ length: DAYS }, (_, k) => json.map((p) => {
    const cm = p?.daily?.snowfall_sum?.[k];
    if (!Number.isFinite(cm)) return null;
    any = true;
    return Math.round(cm * 10);
  }));
  if (!any) throw new Error('snow map: no snowfall figures in the answer');
  return { at: nowMs, d0, ...g, days };
}

// Snowfall at every point added up over `span` days starting `from` days into the file (null where a point
// has no figure on any of them).
export function gridSum(file, from, span) {
  const n = file.rows * file.cols;
  return Array.from({ length: n }, (_, i) => {
    let s = null;
    for (let k = from; k < from + span && k < file.days.length; k++) { const v = file.days[k]?.[i]; if (v != null) s = (s || 0) + v; }
    return s;
  });
}

// The value at a place between the points (bilinear). Null outside the grid or beside a point without a figure.
export function gridAt(file, vals, lat, lon) {
  const y = (lat - file.lat0) / file.step, x = (lon - file.lon0) / file.step;
  if (y < 0 || x < 0 || y > file.rows - 1 || x > file.cols - 1) return null;
  const r = Math.min(file.rows - 2, Math.floor(y)), c = Math.min(file.cols - 2, Math.floor(x));
  const fy = y - r, fx = x - c;
  const v = (rr, cc) => vals[rr * file.cols + cc];
  const [a, b, d, e] = [v(r, c), v(r, c + 1), v(r + 1, c), v(r + 1, c + 1)];
  if (a == null || b == null || d == null || e == null) return null;
  return a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + d * (1 - fx) * fy + e * fx * fy;
}

// The colour steps of the snowfall layer, lightest first, and where each begins: in round inches or round
// centimetres, whichever the reader uses, given here in mm. Under the first step nothing is drawn.
export const SNOW_RGB = [[190, 225, 245], [120, 185, 235], [60, 130, 215], [40, 70, 180], [95, 50, 175], [160, 50, 170], [215, 70, 140]];
export const snowSteps = (imperial) => (imperial ? [0.5, 2, 4, 8, 12, 18, 24].map((v) => v * 25.4) : [10, 50, 100, 200, 300, 450, 600]);
export function snowStep(mm, steps) {
  let k = -1;
  for (let i = 0; i < steps.length; i++) if (mm >= steps[i]) k = i;
  return k;
}

// The picture of the layer: RGBA bytes, `w` by `h`, north at the top, each point's cell `px` pixels wide.
export function gridPixels(file, vals, steps, px = 24) {
  const w = (file.cols - 1) * px, h = (file.rows - 1) * px;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let j = 0; j < h; j++) {
    const lat = file.lat0 + (file.rows - 1) * file.step * (1 - (j + 0.5) / h);
    for (let i = 0; i < w; i++) {
      const v = gridAt(file, vals, lat, file.lon0 + (file.cols - 1) * file.step * ((i + 0.5) / w));
      const k = v == null ? -1 : snowStep(v, steps);
      if (k < 0) continue;
      const o = (j * w + i) * 4;
      [out[o], out[o + 1], out[o + 2]] = SNOW_RGB[k];
      out[o + 3] = 255;
    }
  }
  return { w, h, data: out };
}
export const gridBounds = (g) => [[g.lat0, g.lon0], [coord(g.lat0, g.rows - 1, g.step), coord(g.lon0, g.cols - 1, g.step)]];

// The snow depth layer: NOAA's daily snow analysis (NOHRSC), about 1 km. Its picture for one map tile, and
// the colour steps it is drawn in (from the service's own legend; depth in mm).
const NOHRSC = 'https://mapservices.weather.noaa.gov/raster/rest/services/snow/NOHRSC_Snow_Analysis/MapServer/export';
const R = 20037508.342789244;
export function depthTileUrl(z, x, y) {
  const s = (2 * R) / 2 ** z;
  const q = new URLSearchParams({ bbox: [x * s - R, R - (y + 1) * s, (x + 1) * s - R, R - y * s].join(','), bboxSR: '3857', imageSR: '3857', size: '256,256', format: 'png32', transparent: 'true', layers: 'show:3', f: 'image' });
  return `${NOHRSC}?${q}`;
}
export const DEPTH_STEPS = [
  { mm: 10, hex: '#abc1bf' }, { mm: 50, hex: '#66c1c4' }, { mm: 100, hex: '#63a9cb' }, { mm: 250, hex: '#5079c8' }, { mm: 500, hex: '#3c3fc2' },
  { mm: 1000, hex: '#5720c3' }, { mm: 1500, hex: '#7d01bb' }, { mm: 2500, hex: '#b404b1' },
];

// The radar layer: the latest quality-controlled reflectivity mosaic of the NWS radars (MRMS), as map tiles
// from the Iowa Environmental Mesonet. `_` changes every five minutes so a new picture is asked for.
export const radarTiles = (nowMs = Date.now()) => `https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/q2-hsr-900913/{z}/{x}/{y}.png?_=${Math.floor(nowMs / 3e5)}`;
