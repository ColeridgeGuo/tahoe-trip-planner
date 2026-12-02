<div align="center">

<img src="icon-512.png" width="96" alt="">

# Tahoe Trip Planner

**Should I drive up to Tahoe today, and when should I leave?**

A go / no-go dashboard for driving from the Bay Area to a Tahoe ski resort.

[![Tests](https://github.com/ColeridgeGuo/tahoe-trip-planner/actions/workflows/test.yml/badge.svg)](https://github.com/ColeridgeGuo/tahoe-trip-planner/actions/workflows/test.yml)
[![Refresh data and deploy](https://github.com/ColeridgeGuo/tahoe-trip-planner/actions/workflows/deploy.yml/badge.svg)](https://github.com/ColeridgeGuo/tahoe-trip-planner/actions/workflows/deploy.yml)
[![Watchdog](https://github.com/ColeridgeGuo/tahoe-trip-planner/actions/workflows/watchdog.yml/badge.svg)](https://github.com/ColeridgeGuo/tahoe-trip-planner/actions/workflows/watchdog.yml)

**English** · [简体中文](README.zh-CN.md)

[Open the app](https://coleridgeguo.github.io/tahoe-trip-planner/)

<img src="docs/screenshots/en-desktop.png" width="820" alt="The Verdict tab on a computer: Go, with care, with the reasons listed below">

</div>

## What it does

It reads chain control, closures, CHP incidents, the forecast along the road and live drive times, and turns them into one answer for your car: **Good to go**, **Go, with care** or **Don't go**, with the reasons underneath.

| Resort | Road | Drive times |
| --- | --- | --- |
| Heavenly | US-50 over Echo Summit | TomTom, live and forecast |
| Kirkwood | CA-88 over Carson Spur | Usual time, with a Google Maps link for the live one |
| Northstar | I-80 over Donner Summit, then CA-267 | Usual time, with a Google Maps link for the live one |

The trip starts in San Mateo. The page is in English and Chinese, in °F or °C, miles or kilometres, light or dark.

## Screenshots

| Verdict | Roads | Resort |
| :---: | :---: | :---: |
| <img src="docs/screenshots/en-verdict.png" width="200" alt="Verdict tab"> | <img src="docs/screenshots/en-roads.png" width="200" alt="Roads tab"> | <img src="docs/screenshots/en-resort.png" width="200" alt="Resort tab"> |

## Features

**Verdict**

- One answer for the outbound or the return drive, leaving now or at an hour you pick in the next 7 days.
- Judged for the vehicle set in Settings: a car that needs chains and has none gets a no-go where an AWD with snow tires gets a caution.
- Counts snow that is forecast to fall as you cross, and snow that fell in the days before and is still frozen on the road.
- When to leave, hour by hour and across the week: each hour coloured by the forecast, with its expected drive time.
- Tells you when the drive reaches the mountain after dark, and when a thaw or rain earlier may have left ice on the road.
- A share link that opens the same resort, direction and departure for someone else.

**Roads**

- A map (Leaflet) with chain control, CHP incidents, lane closures, cameras, live traffic and places to eat.
- Every chain-control checkpoint with its live level, read straight from Caltrans each time the page opens.
- A 48-hour timeline of the chain control that was really in force.
- What Caltrans' roadside message signs show right now, the ones about the road first.
- Caltrans cameras, with the live stream played in the page (hls.js) where one exists.
- Alternate routes, each judged on every road it uses.

**Weather and Resort**

- Weather where you need it: on the Verdict tab what it will be doing at each place at the moment you drive past, on the Roads tab what it is doing along the road now with the snow of the last and next 24 hours, and the mountain on the Resort tab.
- A 15-day snowfall forecast (several models blended, with ranges and chances; tap a day for its detail: snow by part of the day, a 1 to 5 star powder score, temperature, wind, wind-hold risk, a flag when rain is likely at the base or top to bottom, and what to wear), measured snow from SNOTEL (depth now, how much it rose over 3 days, 7 days and the season, how it compares with past years, and the depth since October), a snow map (forecast snowfall over 3 or 7 days around the lake, radar, snow depth), the backcountry avalanche danger (the Sierra Avalanche Center's daily forecast) and the resort webcams.

**Alerts**

- Change alerts: pick a departure and turn the alert on. A push notification arrives when the verdict or the chain-control level changes, or the drive time moves 30 minutes or more, plus a summary at 8 pm the evening before and two hours before leaving.

**App**

- Installs to the Home Screen as a PWA and opens offline with the last data it saw.
- No account, no backend, no tracking.

## Tech stack

| Part | What it uses |
| --- | --- |
| Page | Plain HTML, CSS and native JavaScript modules. No framework, no bundler, no build step |
| Map | [Leaflet](https://leafletjs.com/), vendored in `js/vendor`, with OpenStreetMap tiles |
| Live cameras | [hls.js](https://github.com/video-dev/hls.js) (iPhones play the streams natively) |
| Offline and install | Web app manifest and a Service Worker (`sw.js`) |
| Notifications | Web Push, sent from the workflow by `scripts/notify.mjs` |
| Data | Node 22 scripts with no dependencies, run in GitHub Actions |
| Hosting | GitHub Pages |
| Tests | `node --test`, 375 tests |

## Data sources

| Source | What it gives | Key |
| --- | --- | --- |
| [TomTom](https://developer.tomtom.com/) Routing and Traffic | Drive times now and for later departures, traffic flow on the map | Yes, free tier |
| [Caltrans](https://cwwp2.dot.ca.gov/) | Chain control, lane closures, cameras and live streams | No |
| [CHP](https://cad.chp.ca.gov/) | Traffic incidents | No |
| [NWS](https://www.weather.gov/documentation/services-web-api) | Gridded forecasts and weather alerts | No |
| [NRCS SNOTEL](https://wcc.sc.egov.usda.gov/) | Measured snow depth and water | No |
| [Sierra Avalanche Center](https://www.sierraavalanchecenter.org/) (through avalanche.org) | Backcountry avalanche danger and problems | No |
| [NOAA NOHRSC](https://www.nohrsc.noaa.gov/) | Snow depth layer of the snow map (daily snow analysis), loaded by the browser | No |
| [Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/) | Radar layer of the snow map (NOAA MRMS reflectivity tiles), loaded by the browser | No |
| [Open-Meteo](https://open-meteo.com/) | Weather models (HRRR, NBM, ECMWF, GFS, GEM, ICON) and the ECMWF ensemble for the 15-day snowfall forecast; CC BY 4.0, free for non-commercial use | No |

The estimates are guidance only. Trust the official information before you drive.

## How it is put together

```mermaid
flowchart LR
  cron["External cron-job<br>every 15 minutes"] -->|workflow_dispatch| deploy
  watchdog["Watchdog workflow<br>every 15 min"] -.->|only if data is over 45 min old| deploy
  subgraph deploy["Refresh data and deploy (GitHub Actions)"]
    fetch["scripts/fetch.mjs"] --> notify["scripts/notify.mjs"]
  end
  feeds["TomTom · Caltrans · CHP · NWS · SNOTEL · Open-Meteo"] --> fetch
  fetch -->|data/*.json| pages["GitHub Pages"]
  notify -->|Web Push| phone["Your devices"]
  pages --> app["The page (PWA)"]
  caltrans["Caltrans, live"] -->|chain control on every load| app
```

- `scripts/fetch.mjs` pulls every source and writes `data/<destination>.json`. Nothing is committed back to the repository.
- `.github/workflows/deploy.yml` runs that script, sends change alerts, and publishes the site to GitHub Pages.
- The workflow has no schedule of its own. An external cron-job triggers it every 15 minutes through `workflow_dispatch`, because GitHub's built-in scheduler runs late and unevenly. The script decides on each run which TomTom requests are due.
- `.github/workflows/watchdog.yml` is the safety net, see [Watchdog](#watchdog).
- `.github/workflows/test.yml` runs the tests on every pull request and every push to `main`. It is kept apart from the deploy so that a refresh never waits on it.

<details>
<summary><b>Drive times and the TomTom allowance</b></summary>

- Only Heavenly (`driveTimes: 'tomtom'` in `js/config.js`) gets drive times from TomTom; it uses the whole free allowance. Kirkwood and Northstar (`driveTimes: 'maps'`) send no TomTom requests: the page uses the route's usual drive time for them and links to Google Maps for the live one (`mapsUrl` in `js/logic.js`, a plain Maps URL, no key and no charge; it cannot carry a departure time, so a later departure is set inside Google Maps). The best-departure hints, drive-time bars and drive-time alerts therefore exist for Heavenly only.
- Drive times come from TomTom (`TOMTOM_KEY` secret): live every 30 minutes, hourly for the next 24 h (the next 3 hours refreshed hourly, the rest every 12 h), and every 2 h out to 8 days (refreshed once a day). That is about 506 requests a day, or 15,700 of the 20,000 free Routing API requests a month.
- Each drive time also says when the drive reaches every point along the route (Sacramento, Placerville, Kyburz, Echo Summit), read off the route TomTom returned, so the weather shown for a point is the weather at the moment you are there. This costs no extra requests. A point the chosen route does not pass (TomTom sometimes goes via Stockton instead of Sacramento) is placed between its neighbours.
- TomTom's drive time for a later departure is its usual traffic for that hour and knows nothing about snow. When the forecast has snow falling or lying as you cross, the page adds an estimated range for the pass (`TH.snowDelay`: 10-30 min, measured in the storm of 18-20 Nov 2026; it does not cover traffic being held, which the page mentions in words) next to the drive time and the arrival time. The TomTom figure itself, the pass-through times and the verdict are not changed by it. Leaving now with chain control already up, the live time is left as it is.
- `data/<destination>.json` carries `tomtom`: the requests sent so far today (UTC day), yesterday's total, and the month's count against the 20,000 allowance (`monthN`, `quota`, and `from`, the day the month's count began), also printed in the run log. The page shows the month's count in the footer. From 80% of the allowance, and again past it, the page shows a banner and the devices registered for change alerts get one notification each time (`quotaNote` in `scripts/notify.mjs`). Only requests sent by the fetch script are counted, so the TomTom dashboard remains the reference.

</details>

<details>
<summary><b>How the verdict is reached</b></summary>

- The verdict also counts snow that has already fallen: enough new snow in the 12, 24 or 72 hours before you cross, while it is still freezing, is a caution even when nothing is falling any more (`TH.pack` in `js/logic.js`). The fetch script keeps the last 72 hours of snowfall (`snowPast`) for this.
- Forecast snow is judged for the vehicle set in Settings: heavy snow, or snow lying on the road, is treated as R2 chain control, so a car that needs chains and has none gets a no-go instead of a caution; light snow only adds a reminder to bring chains.
- Only CHP collisions on the mountain section (east of `route.mountainLonMin`, Placerville) change the verdict. Valley incidents are listed, and their delay is already in the TomTom drive time.
- Chain control that cannot be read is never shown as "no chain control": a checkpoint whose status is not an R level or a closure (traffic being held, for instance), or a feed that answers without any checkpoint for the route, gives "cannot confirm" and a caution.
- Only NWS alerts about the road change the verdict (winter storm, blizzard, ice, snow squall, high wind, fog, flooding; `alertLevel` in `js/logic.js`). Others, such as Lake Wind Advisory or Freeze Warning, are listed without changing it. That includes Avalanche Warning and Watch: they are for the backcountry, and a slide path that threatens the highway shows up as a Caltrans closure.
- A lane closure counts when it is in force as the drive reaches that stretch (within 30 minutes either way), not at any time during the drive.
- Alternate routes are judged on every road they use (`alternates[].legs` in `js/config.js`): I-80 with CA-89 past Emerald Bay, CA-88 with CA-89 over Luther Pass.
- For the drive home, a change alert states the latest departure of the day that the forecast still calls clear, when leaving later is worse (`lastClear` in `js/logic.js`), and sends a notification when it appears, goes, or moves two hours or more.
- The page additionally reads chain control straight from Caltrans on every load, so that part is always live. If those direct requests stop working while the page stays open, the reading from the scheduled refresh takes over as soon as it is the newer one.

</details>

<details>
<summary><b>Measured snow and history</b></summary>

- The resort tab opens with snowfall for the next 15 days at the resort picked at the top of the page, at its top, middle and base. Several models are read through Open-Meteo once an hour, plus the NWS forecast; the snow is worked out here from each model's water, temperature and freezing level (Open-Meteo's own snowfall is a fixed 7:1), and a day's figure is the weighted median of the models, with the lowest and highest shown as a range (`js/snow.js`). The ratio and snow-level figures are starting values, not yet checked against measured snow; `data/snow-history.json` keeps one row a day for that. If the scheduled fetch is refused (Open-Meteo counts its daily limit per address, and GitHub's are shared), the page asks Open-Meteo itself once the file is 4 hours old. Bars are coloured: blue for ordinary snow, orange for 6 inches (15 cm) or more in the day, purple for rain mixed with snow (`dayKind` in `js/snow.js`). Every third hour the ECMWF ensemble (51 members) is read as well and published under `ens` in `data/snow.json`: the thin line on a bar and the range of each stretch of days are the middle 80% of the members, with the chance of more than 1 inch in a day and 6 inches in a stretch; only a member's water is used, turned into snow at the blend's ratio for that day and scaled as a whole to the blend's water (`ensView`). One sentence at the top of the card names the largest snow of the next 10 days (`snowStory`). When the page fetches the forecast itself there is no ensemble, and ranges fall back to the lowest and highest model. There is no weather tab: the Resort tab holds everything about the mountain, the Verdict tab the weather of your trip and the Roads tab the weather on the road now, so no figure is shown twice. Tapping a bar opens that day in a card of its own right under the chart (a second tap closes it), with the wind-hold risk and what to wear from the NWS forecast for the top where it reaches (7 days): the snow before the lifts open, while they run (8 to 16 h) and after they close, the range and chances, high and low, peak gust, snow level, snow ratio and cloud, and inside the first week hour by hour (temperature, wind chill, snow, snow level, gusts). Each day also gets a powder score of 1 to 5 stars (`powder` in `js/snow.js`): the new snow from the evening before until the lifts close, half a star more for dry snow, less for wet snow, strong gusts and rain. Wind, gusts and cloud come with the same Open-Meteo request, so this costs no extra calls.
- The resort tab shows measured snow next to the forecast: depth, its change over 24 and 48 hours, and the water that fell in 24 hours, from the NRCS SNOTEL stations listed under `resort.snotel` in `js/config.js` (one free request per destination an hour, no key). The depth is also kept in `data/history.json` (`sd`). Under it, in the same card, is "Recent days and the season": `data/season.json` holds each station's depth, water equivalent and the median of past years for every day since 1 October (`js/season.js`, one request for all stations, renewed every 6 hours). A day's value is the reading at the midnight that ends it; "new" is how much the depth rose over the day before, and a day it dropped counts as 0.
- The resort tab has an "Avalanche · backcountry" card: the Sierra Avalanche Center's danger above, near and below treeline for today and tomorrow (levels 1 to 5 in the usual colours), the main avalanche problems and a link to the full forecast. The fetch script reads avalanche.org's public service once an hour and writes `data/avalanche.json` (`js/avalanche.js`); all three resorts lie in one forecast zone (Central Sierra Nevada). The rating is for terrain outside the resort boundaries only. Out of season, or when the file has no forecast for today, the card is left out.
- The resort tab has a snow map of the Tahoe area with the three resorts marked and one layer at a time: forecast snowfall added up over 3 or 7 days, the radar now, and the snow on the ground. The snowfall layer is drawn by the page from `data/snowmap.json`, which the fetch script writes every third hour from one Open-Meteo request (NBM daily snowfall at 210 points, a tenth of a degree apart, `js/snowmap.js`); the radar (MRMS reflectivity through the Iowa Environmental Mesonet) and the snow depth (NOAA NOHRSC) are pictures the browser loads straight from those services. Around Tahoe the mountains block the radar beam, so no echo does not mean no snow.
- `data/history.json` records, hour by hour, the real chain-control level each way next to the snowfall and temperature forecast for that hour (the whole ski season; the page reads only the last three days of chain levels, from `data/past-<resort>.json`). It is there to check the snow thresholds against real storms. Each row also keeps the live drive time each way and the minutes spent on the mountain section (`d`, `m`), to replace the estimated snow delay with measured figures.

</details>

<details>
<summary><b>When a source fails</b></summary>

- If a source fails on a run, its last good data is carried over from the previously published file (up to 24 h) and the page shows how old it is.
- Every run starts by reading back what the previous run published (the data file and `history.json`), with several tries. If the site cannot be reached at all the run stops without deploying, rather than publish a file that has forgotten the last day's snowfall and refetch every TomTom forecast; the next run tries again.
- Change alerts on a run where a source failed: the verdict is held at what was last sent (a gap in the data is not a change in the road), but a chain-control change read from a working feed, a drive-time change and the two summaries still go out, and the summary says which source did not update.

</details>

<details>
<summary><b>Change alerts and share links</b></summary>

- Change alerts: pick a departure time on the Verdict tab and turn on the alert. The page saves that departure and the device's Web Push subscription in a private GitHub Gist of yours (Settings → paste a token with only the `gist` scope, once per device); after every refresh `scripts/notify.mjs` re-evaluates it and pushes a notification when the verdict or the chain-control level changed, or the drive time moved 30 minutes or more from the one last reported, plus a summary at 8 pm the evening before and two hours before leaving. What was last sent is published as `data/alerts.json` (a hash, two levels and a drive time, no trip details).
- Share links: the Share button in the corner of the verdict card makes a link carrying the destination, the direction and the picked departure (`?resort=kirkwood&dir=back&date=2026-11-22&time=7:00`, see `js/share.js`). Opening it shows that view once, without changing the reader's saved destination, and the parameters are then removed from the address. A departure that has gone by opens as "leave now". Phones use the system share sheet, computers copy the link. It is all in the page: no request is added anywhere.

</details>

## Watchdog

`.github/workflows/watchdog.yml` is a safety net for the external cron-job. It checks how old the published data is. Up to 45 minutes it does nothing. Beyond that it starts the refresh itself (unless one is already running), and that run pushes a "scheduled refresh stopped" notification to the devices registered for change alerts, once a day at most. It fetches nothing while the cron-job works.

It is started two ways, so that neither has to be on time:

- A second job in the external cron-job calls the `workflow_dispatch` of `watchdog.yml` at :07, :22, :37 and :52. This is what gets a stopped refresh noticed within the hour.
- GitHub's own scheduler, at the same minutes. It is very late (the old hourly schedule ran about every eight hours), so it is only the fallback for when the outside service itself, or the token both jobs share, is what failed. GitHub disables scheduled workflows after 60 days without a commit and emails the owner when it does.

## Deploy your own

1. Fork the repository. Repo → Settings → Pages → Source: **GitHub Actions**.
2. Repo → Settings → Secrets and variables → Actions: add `TOMTOM_KEY` (optional; without it the page uses a fixed drive time).
3. For change alerts, add the secret `ALERT_GIST_ID` (the ID is shown under Settings → Change alerts once sync is connected). On an iPhone the page has to be added to the Home Screen to receive notifications.
4. Push to `main`. The first run deploys the site.
5. Point an external cron-job at the workflow's `workflow_dispatch` endpoint (`POST /repos/<owner>/<repo>/actions/workflows/deploy.yml/dispatches` with `{"ref":"main"}` and a token that has Actions write access), every 15 minutes.
6. Add a second job in the same cron-job service that calls `POST /repos/<owner>/<repo>/actions/workflows/watchdog.yml/dispatches` with the same body and token at :07, :22, :37 and :52. Turn on failure notifications for both jobs.

Keys and tokens live only in repository secrets and in your own browser. None are in the code.

## Run locally

Node 22 or later. There is nothing to install.

```bash
node scripts/fetch.mjs          # writes data/*.json; set TOMTOM_KEY for real drive times
python3 -m http.server 8000     # then open http://localhost:8000
```

## Tests

```bash
node --test "test/*.test.mjs"
```

No dependencies (Node 22+). They cover the verdict, chain control per vehicle, closure and incident direction, what happens when a source fails, pass-through times and change alerts, and run on every pull request (`.github/workflows/test.yml`).

The page itself has a browser test: `node test/ui/smoke.mjs` opens every tab of every destination with Playwright (fixture data for a quiet day and a storm, both languages) and fails on a script error or an empty tab. It needs Playwright installed; CI installs it.

## Project layout

```
index.html, css/        the page shell and styles
js/app.js               rendering and interaction
js/logic.js             the verdict and its thresholds (TH)
js/config.js            destinations, route points, cameras
js/normalize.js         turns the raw feeds into one shape
js/alerts.js, sync.js   change alerts and Gist sync
js/share.js, food.js    share links, places to eat
js/i18n.js              English and Chinese text
js/routes/              the map line of each route
js/vendor/              Leaflet and hls.js
sw.js                   Service Worker
scripts/fetch.mjs       fetches every source (runs in Actions)
scripts/notify.mjs      sends change alerts
scripts/lib.mjs         pure helpers and the TomTom budget
test/                   node --test suites
```

## Add a destination

Append an entry to `DESTINATIONS` in `js/config.js` (route points, highways, resort cams), add its map line as `js/routes/<id>.js`, and list that file in `SHELL` in `sw.js`. Thresholds for the verdict live in `TH` in `js/logic.js`.

- `drivePins` are the waypoints TomTom is routed through. Use only points on the mountain road, never a town centre. On a divided freeway give the point a `pin` with a spot on each carriageway (see Donner Summit).
- A trip that uses a second highway at the end lists it under `route.also` with its own directions (CA-267 for Northstar); chain control, closures and incidents are then checked on both. `route.lonMax` cuts off what lies past the turn-off.
- Places to eat (`js/food.js`) are tied to a route by `highway`; a place on the way to more than one resort lists them all (`['US-50', 'I-80']` for Davis). Each resort's Roads tab shows only the places on its own route.
- Every new destination adds TomTom requests: redo the budget in `scripts/lib.mjs` (a test checks it stays under the quota).

## License

The code is released under the [MIT License](LICENSE). The bundled libraries keep their own licenses: Leaflet (BSD 2-Clause, `js/vendor/LICENSE`) and hls.js (Apache 2.0, `js/vendor/LICENSE-hls.txt`). The data shown on the page belongs to the sources listed under [Data sources](#data-sources) and is used under their terms; the MIT License does not cover it.
