<div align="center">

<img src="site/icons/icon-512.png" width="96" alt="">

# Tahoe 滑雪出行助手

**今天能不能开车上 Tahoe？几点出发最合适？**

从湾区开车去 Tahoe 滑雪场的“去不去”看板。

[![Tests](https://github.com/ColeridgeGuo/tahoe-trip-planner/actions/workflows/test.yml/badge.svg)](https://github.com/ColeridgeGuo/tahoe-trip-planner/actions/workflows/test.yml)
[![Refresh data and deploy](https://github.com/ColeridgeGuo/tahoe-trip-planner/actions/workflows/deploy.yml/badge.svg)](https://github.com/ColeridgeGuo/tahoe-trip-planner/actions/workflows/deploy.yml)
[![Watchdog](https://github.com/ColeridgeGuo/tahoe-trip-planner/actions/workflows/watchdog.yml/badge.svg)](https://github.com/ColeridgeGuo/tahoe-trip-planner/actions/workflows/watchdog.yml)

[English](README.md) · **简体中文**

[打开页面](https://coleridgeguo.github.io/tahoe-trip-planner/)

<img src="docs/screenshots/zh-desktop.png" width="820" alt="电脑上的“建议”页：可以去，要小心，下面列出原因">

</div>

## 它做什么

它读取链条管制、封路、CHP 事故、沿途天气预报和实时车程，按你的车给出一个结论：**可以出发**、**可以去，要小心**，或者**别去**，原因列在下面。

| 雪场 | 公路 | 车程 |
| --- | --- | --- |
| Heavenly | US-50，翻 Echo Summit | TomTom 实时和预测 |
| Kirkwood | CA-88，翻 Carson Spur | 平常车程，实时的点链接到 Google Maps 看 |
| Northstar | I-80 翻 Donner Summit，再走 CA-267 | 平常车程，实时的点链接到 Google Maps 看 |
| Palisades | I-80 翻 Donner Summit，再走 CA-89 | 平常车程，实时的点链接到 Google Maps 看 |

出发地是圣马特奥。页面有中文和英文，温度可选 °C 或 °F，长度可选英里或公里，有浅色和深色外观。

## 截图

| 建议 | 路况 | 雪场 |
| :---: | :---: | :---: |
| <img src="docs/screenshots/zh-verdict.png" width="200" alt="“建议”页"> | <img src="docs/screenshots/zh-roads.png" width="200" alt="“路况”页"> | <img src="docs/screenshots/zh-resort.png" width="200" alt="“雪场”页"> |

## 功能

**建议**

- 去程或返程各给一个结论，可以看现在出发，也可以选未来 7 天里的某个小时。
- 按设置里的车辆判断：需要链条却没带的车得到“别去”，四驱加雪胎的车在同样的路况下只是“要小心”。
- 既算经过时预报在下的雪，也算之前几天下的、还冻在路面上的雪。
- 一张图看未来 7 天几点出发：每个小时按预报标颜色，今天那一行放大，下面写出那个时间出发的预计车程。
- 提示会不会在天黑后才开到山路段，以及融雪或下雨之后路面会不会结冰。
- 分享链接：对方打开就是同一个雪场、方向和出发时间。

**路况**

- 地图（Leaflet）上有链条管制、CHP 事故、车道封闭、摄像头、实时路况和沿路吃饭的地方。
- 每个链条管制检查点的实时等级，每次打开页面都直接从 Caltrans 读取。
- Caltrans 路边电子屏此刻显示的文字，和路况有关的排在前面。
- Caltrans 摄像头，有直播的可以直接在页面里播放（hls.js）。
- 备选路线，按它用到的每一条公路分别判断。

**天气和雪场**

- 天气放在用得上的地方：“建议”页是你开到每个点那一刻的天气，“路况”页是路上现在的天气加过去和未来 24 小时的降雪，山上的在“雪场”页。
- 15 天降雪预报（多个模型的综合，带范围和概率；点某一天看详情：分时段的新雪、1–5 星的粉雪评分、气温、风、大风停运风险、山脚或全山可能下雨的提示、山上穿什么），SNOTEL 实测积雪（现在的雪深，近 3 天、近 7 天和本季累计涨了多少，和往年同期比，10 月以来的积雪曲线），降雪地图（太浩一带未来 3 天或 7 天的降雪分布、雷达、积雪深度），还有雪场摄像头。

**提醒**

- 变化提醒：选好出发时间后打开提醒。结论或链条管制等级一变，或者车程变动 30 分钟以上，就推送通知；出发前一晚 8 点和出发前 2 小时各发一条汇总。

**应用**

- 可以作为 PWA 添加到主屏幕，离线时用上次的数据也能打开。
- 不用注册，没有后端，没有跟踪。

## 技术栈

| 部分 | 用的是什么 |
| --- | --- |
| 页面 | 纯 HTML、CSS 和原生 JavaScript 模块，不用框架，不打包，没有构建步骤 |
| 地图 | [Leaflet](https://leafletjs.com/)（放在 `site/js/vendor`），底图是 OpenStreetMap |
| 摄像头直播 | [hls.js](https://github.com/video-dev/hls.js)（iPhone 用系统自带播放） |
| 离线和安装 | Web app manifest 加 Service Worker（`site/sw.js`） |
| 通知 | Web Push，由工作流里的 `scripts/notify.mjs` 发送 |
| 数据 | 无依赖的 Node 22 脚本，在 GitHub Actions 里运行 |
| 托管 | GitHub Pages |
| 测试 | `node --test`，375 个测试 |

## 数据来源

| 来源 | 提供什么 | 是否要密钥 |
| --- | --- | --- |
| [TomTom](https://developer.tomtom.com/) 路线和交通 | 现在和之后出发的车程，地图上的路况 | 要，免费额度 |
| [Caltrans](https://cwwp2.dot.ca.gov/) | 链条管制、车道封闭、摄像头和直播 | 不要 |
| [CHP](https://cad.chp.ca.gov/) | 交通事故 | 不要 |
| [NWS](https://www.weather.gov/documentation/services-web-api) | 网格预报和天气预警 | 不要 |
| [NRCS SNOTEL](https://wcc.sc.egov.usda.gov/) | 实测积雪深度和雪水量 | 不要 |
| [NOAA NOHRSC](https://www.nohrsc.noaa.gov/) | 降雪地图的积雪深度图层（每天的积雪分析），浏览器直接加载 | 不要 |
| [Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/) | 降雪地图的雷达图层（NOAA MRMS 回波瓦片），浏览器直接加载 | 不要 |
| [Open-Meteo](https://open-meteo.com/) | 15 天降雪预报用的天气模型（HRRR、NBM、ECMWF、GFS、GEM、ICON）和 ECMWF 集合预报；CC BY 4.0，非商业用途免费 | 不要 |

估算仅供参考，上路前以官方信息为准。

## 整体结构

```mermaid
flowchart LR
  cron["外部 cron-job<br>每 15 分钟"] -->|workflow_dispatch| deploy
  watchdog["Watchdog 工作流<br>每 15 分钟"] -.->|数据超过 45 分钟没更新才触发| deploy
  subgraph deploy["刷新数据并部署（GitHub Actions）"]
    fetch["scripts/fetch.mjs"] --> notify["scripts/notify.mjs"]
  end
  feeds["TomTom · Caltrans · CHP · NWS · SNOTEL · Open-Meteo"] --> fetch
  fetch -->|data/*.json| pages["GitHub Pages"]
  notify -->|Web Push| phone["你的设备"]
  pages --> app["页面（PWA）"]
  caltrans["Caltrans 实时"] -->|每次打开都读链条管制| app
```

- `scripts/fetch.mjs` 抓取所有来源，写出 `data/<目的地>.json`。不往仓库里提交任何数据。
- `.github/workflows/deploy.yml` 运行这个脚本、发送变化提醒，再把站点发布到 GitHub Pages。
- 这个工作流自己没有定时。由外部 cron-job 每 15 分钟通过 `workflow_dispatch` 触发，因为 GitHub 自带的定时又晚又不均匀。每次运行时脚本自己决定哪些 TomTom 请求到期该发了。
- `.github/workflows/watchdog.yml` 是兜底，见 [Watchdog](#watchdog)。
- `.github/workflows/test.yml` 在每个 pull request 和每次推送到 `main` 时跑测试。它和部署分开，刷新数据不用等它。

<details>
<summary><b>车程和 TomTom 额度</b></summary>

- 只有 Heavenly（`site/js/config.js` 里 `driveTimes: 'tomtom'`）从 TomTom 取车程，免费额度全部给它用。Kirkwood、Northstar 和 Palisades（`driveTimes: 'maps'`）不发 TomTom 请求：页面用这条路线的平常车程，实时车程链接到 Google Maps 去看（`site/js/logic.js` 的 `mapsUrl`，普通的地图网址，不要密钥也不收费；它带不了出发时间，之后出发要在 Google Maps 里自己设）。所以建议出发时间、车程条和车程提醒只有 Heavenly 有。
- 车程来自 TomTom（密钥放在 `TOMTOM_KEY` secret 里）：实时车程每 30 分钟一次，未来 24 小时按小时（最近 3 小时每小时刷新，其余每 12 小时刷新），之后到第 8 天每 2 小时一个点（每天刷新一次）。合计每天约 506 次请求，每月约 15,700 次，免费的 Routing API 额度是每月 20,000 次。
- 每个车程还带有开到沿途各点（Sacramento、Placerville、Kyburz、Echo Summit）的时刻，是从 TomTom 返回的路线上读出来的，所以某个点显示的天气就是你开到那里时的天气。这不多花请求。所选路线不经过的点（TomTom 有时走 Stockton 而不走 Sacramento）按前后两点之间估算。
- TomTom 对之后出发给的车程是那个小时的平常路况，不知道下雪。预报显示经过时在下雪或路面有积雪时，页面会在车程和到达时间旁边加一个山口路段的估计范围（`TH.snowDelay`：多 10 到 30 分钟，按 2026 年 11 月 18 到 20 日那场雪的实测；不含临时拦车，页面上另有文字说明）。TomTom 的数字、沿途各点的时刻和结论都不因此改变。现在出发且链条管制已经在执行时，实时车程保持原样。
- `data/<目的地>.json` 里有 `tomtom`：今天（按 UTC 日）已发的请求数、昨天的总数，以及本月相对 20,000 额度的计数（`monthN`、`quota`，`from` 是本月开始计数的那天），运行日志里也会打印。页面的设置里显示本月用量。用到额度的 80% 时、以及超过额度时，页脚也会显示，页面各显示一次横幅，登记了变化提醒的设备各收到一条通知（`scripts/notify.mjs` 的 `quotaNote`）。这里只统计抓取脚本发出的请求，准确数字以 TomTom 后台为准。

</details>

<details>
<summary><b>结论是怎么得出的</b></summary>

- 结论也算已经下过的雪：经过前 6、24 或 72 小时内（CA-88 清得晚，还多看 48 小时）新雪够多、而且气温还在冰点以下，即使已经不下了也算“要小心”（`site/js/logic.js` 的 `TH.pack`，`site/js/config.js` 的 `route.pack`）。抓取脚本为此保留最近 72 小时的降雪（`snowPast`）。
- 预报降雪按设置里的车辆判断：大雪或路面积雪按 R2 链条管制处理，需要链条却没带的车得到“别去”而不是“要小心”；小雪只提醒带上链条。
- 只有山路段（`route.mountainLonMin` 即 Placerville 以东）的 CHP 碰撞事故会改变结论。平原段的事故只列出来，它们造成的延误已经算在 TomTom 车程里。
- 读不出来的链条管制绝不显示成“没有链条管制”：检查点的状态既不是 R 等级也不是封路（比如车辆被拦停），或者接口有回应却没有这条路线的任何检查点，都显示“无法确认”并给出“要小心”。
- 只有和道路有关的 NWS 预警会改变结论（冬季风暴、暴风雪、冰、雪飑、大风、雾、洪水；`site/js/logic.js` 的 `alertLevel`）。其他的，比如 Lake Wind Advisory 或 Freeze Warning，只列出不影响结论。雪崩警告和雪崩观察也一样：它们针对的是野雪区，真威胁到公路的雪崩路段会表现为 Caltrans 封路。
- 车道封闭只在你开到那一段时正在生效（前后 30 分钟内）才算，不是行程中任何时刻生效都算。
- 备选路线按它用到的每条公路判断（`site/js/config.js` 的 `alternates[].legs`）：I-80 加经过 Emerald Bay 的 CA-89，CA-88 加翻 Luther Pass 的 CA-89。
- 返程时，如果晚走更糟，变化提醒里会写明当天预报仍然无碍的最晚出发时间（`site/js/logic.js` 的 `lastClear`），在它出现、消失或变动 2 小时以上时发通知。
- 页面每次打开还会直接从 Caltrans 读链条管制，所以这部分始终是实时的。如果页面开着的时候这些直连请求不通了，定时刷新读到的数据一旦更新，就改用它。

</details>

<details>
<summary><b>实测积雪和历史记录</b></summary>

- “雪场”页最上面是页面顶部所选雪场未来 15 天的降雪，分山顶、山腰、山脚。每小时通过 Open-Meteo 读一次多个模型，再加上 NWS 预报；降雪量是用各模型的降水量、气温和冰点高度在这里换算的（Open-Meteo 自带的降雪量固定按 7:1），每天取各模型的加权中位数，最低和最高作为范围（`site/js/snow.js`）。雪水比和雪线的参数是起始值，还没用实测校准；`data/snow-history.json` 每天存一行留作校准。定时抓取被拒绝时（Open-Meteo 的每日上限按地址算，GitHub 的地址是共用的），文件超过 4 小时后页面会自己向 Open-Meteo 取。 柱子按颜色分：蓝色是一般的雪，橙色是当天 6 英寸（15 厘米）以上，紫色是雨夹雪（`site/js/snow.js` 的 `dayKind`）。 每三小时另读一次 ECMWF 集合预报（51 个成员），随 `data/snow.json` 的 `ens` 一起发布：柱上的细线和三段合计的范围取成员里中间 80%，并给出当天超过 1 英寸、每段超过 6 英寸的可能；成员只取降水量，按当天综合结果的雪水比换成雪，再整体缩放到综合结果的降水量（`ensView`）。卡片最上面一句话说出未来 10 天最大的一场雪（`snowStory`）。页面自己取数时没有集合预报，范围退回各模型的最低到最高。没有单独的天气页签：山上的一切在“雪场”页，你那一趟的天气在“建议”页，路上现在的天气在“路况”页，同一个数字不会出现两次。点一根柱子，那一天在图下面单独一张卡片里打开（再点一下收起），停缆风险和穿什么取自 NWS 的山顶预报，只到 7 天：开门前、缆车时段（8–16 时）、收工后各下多少，范围和概率，最高最低气温、最大阵风、雪线、雪水比、云量，7 天以内还有逐小时（气温、体感、降雪、雪线、阵风）。每天还有 1–5 星的粉雪评分（`site/js/snow.js` 的 `powder`）：看前一晚到收工落的新雪，雪干加半星，雪湿、阵风大、下雨减分。风、阵风和云量跟着同一次 Open-Meteo 请求一起取，不多耗请求。
- “雪场”页在预报旁边显示实测积雪：雪深、24 小时的变化和气温，来自 `site/js/config.js` 里 `resort.snotel` 列出的 NRCS SNOTEL 站（每个目的地每小时一次免费请求，不要密钥）。雪深也记在 `data/history.json` 里（`sd`）。同一张卡片下面是“近几天和本季”：`data/season.json` 存每个站 10 月 1 日以来每天的雪深、雪水当量和往年同期中位数（`site/js/season.js`，所有站一次请求，每 6 小时更新）；每天的值是当天结束那个午夜的读数，“新增”是雪深比前一天涨了多少，下降的日子记 0。
- “雪场”页有一张太浩一带的降雪地图，标出四个雪场，一次看一层：未来 3 天或 7 天的预报降雪合计、现在的雷达、现在地上的积雪。降雪那层由页面按 `data/snowmap.json` 画出来，抓取脚本每 3 小时用一次 Open-Meteo 请求写这个文件（NBM 模型 210 个点的每日降雪，点距 0.1 度，`site/js/snowmap.js`）；雷达（MRMS 回波，经 Iowa Environmental Mesonet）和积雪深度（NOAA NOHRSC）是浏览器直接从这两个服务加载的图片。太浩一带的雷达被山挡住，没有回波不等于没下。
- `data/history.json` 按小时记录每个方向实际的链条管制等级，旁边是那个小时预报的降雪和气温（保留整个雪季；页面只读 `data/past-<雪场>.json` 里最近三天的链条等级）。用来拿真实的风暴校准降雪阈值。每行还记下各方向的实时车程和山路段花的分钟数（`d`、`m`），以后用实测数字替换估计的雪天延误。

</details>

<details>
<summary><b>某个数据来源失败时</b></summary>

- 某次运行里一个来源失败，就沿用上次发布文件里它最后一份好数据（最多 24 小时），页面上显示这份数据有多旧。
- 每次运行先读回上一次发布的内容（数据文件和 `history.json`），会重试几次。如果站点完全连不上，这次运行就停下不部署，而不是发布一份忘了前一天降雪、又把 TomTom 预测全部重抓一遍的文件；下次运行再试。
- 某个来源失败的那次运行里，变化提醒这样处理：结论保持上次发出的（数据缺了一块不等于路况变了），但从正常接口读到的链条管制变化、车程变化和两条汇总照常发出，汇总里会说明哪个来源没更新。

</details>

<details>
<summary><b>变化提醒和分享链接</b></summary>

- 变化提醒：在“建议”页选好出发时间后打开提醒。页面把这个出发时间和设备的 Web Push 订阅存进你自己的一个私密 GitHub Gist（设置里粘贴一个只有 `gist` 权限的令牌，每台设备一次）；每次刷新后 `scripts/notify.mjs` 重新判断，结论或链条管制等级变了、或者车程比上次通知时变动 30 分钟以上就推送，另外在出发前一晚 8 点和出发前 2 小时各发一条汇总。上次发了什么发布在 `data/alerts.json` 里（一个哈希、两个等级和一个车程，不含行程细节）。
- 分享链接：结论卡片角上的“分享”按钮生成一个带目的地、方向和所选出发时间的链接（`?resort=kirkwood&dir=back&date=2026-11-22&time=7:00`，见 `site/js/share.js`）。打开后只显示这一次，不改对方保存的目的地，随后参数从地址里去掉。出发时间已经过了就按“现在出发”打开。手机用系统分享，电脑复制链接。全部在页面里完成，不增加任何请求。

</details>

## Watchdog

`.github/workflows/watchdog.yml` 是外部 cron-job 的兜底。它检查已发布的数据有多旧。45 分钟以内什么都不做。超过了就自己启动刷新（已经有一次刷新在跑就不重复启动），那次运行会给登记了变化提醒的设备推送一条“定时刷新停了”的通知，每天最多一次。cron-job 正常时它不抓取任何数据。

它有两个触发来源，哪一个都不必准时：

- 外部 cron-job 里的第二个任务，在每小时的 7、22、37、52 分调用 `watchdog.yml` 的 `workflow_dispatch`。靠它，刷新停了一小时内就能发现。
- GitHub 自带的定时，同样的分钟。GitHub 的定时很不准（原来设的每小时一次，实际大约 8 小时才跑一次），所以它只在外部服务本身或两个任务共用的令牌出问题时兜底。仓库 60 天没有提交时 GitHub 会停用定时工作流，停用时会发邮件给仓库所有者。

## 部署自己的一份

1. Fork 这个仓库。仓库 → Settings → Pages → Source 选 **GitHub Actions**。
2. 仓库 → Settings → Secrets and variables → Actions：添加 `TOMTOM_KEY`（可选；没有的话页面用固定车程）。
3. 要用变化提醒，再添加 secret `ALERT_GIST_ID`（保存 GitHub 令牌后，这个 ID 显示在页面的设置 → 变化提醒里）。iPhone 上要先把页面添加到主屏幕才能收到通知。
4. 推送到 `main`。第一次运行就会部署站点。
5. 让外部 cron-job 每 15 分钟调用一次工作流的 `workflow_dispatch` 接口（`POST /repos/<owner>/<repo>/actions/workflows/deploy.yml/dispatches`，内容 `{"ref":"main"}`，令牌要有 Actions 写权限）。
6. 在同一个 cron-job 服务里再加一个任务，在每小时的 7、22、37、52 分调用 `POST /repos/<owner>/<repo>/actions/workflows/watchdog.yml/dispatches`，内容和令牌同上。建议把两个任务的失败通知都打开。

密钥和令牌只存在仓库的 secrets 和你自己的浏览器里，代码里没有。

## 本地运行

需要 Node 22 或更新版本，不用安装任何依赖。

```bash
node scripts/fetch.mjs          # 写出 site/data/*.json；设了 TOMTOM_KEY 才有真实车程
python3 -m http.server 8000 -d site     # 然后打开 http://localhost:8000
```

## 测试

```bash
node --test "test/*.test.mjs"
```

没有依赖（Node 22+）。覆盖结论、不同车辆的链条管制、封路和事故的方向、数据来源失败时的处理、沿途各点的时刻和变化提醒，每个 pull request 都会跑（`.github/workflows/test.yml`）。

页面本身另有一个浏览器测试：`node test/ui/smoke.mjs` 用 Playwright 打开每个雪场的每个标签（晴天和暴雪两套假数据、中英文），有脚本报错或空白就失败。它需要装 Playwright，CI 里会自动装。

## 目录结构

```
site/                   GitHub Pages 发布的全部内容
  index.html, css/      页面骨架和样式
  js/app.js             渲染和交互
  js/logic.js           结论和阈值（TH）
  js/config.js          目的地、沿途各点、摄像头
  js/normalize.js       把各来源的原始数据整理成统一格式
  js/alerts.js, sync.js 变化提醒和 Gist 同步
  js/share.js, food.js  分享链接、沿路吃饭
  js/i18n.js            中文和英文文字
  js/routes/            每条路线在地图上的线
  js/vendor/            Leaflet 和 hls.js
  icons/                应用图标
  sw.js                 Service Worker（必须放在网站最上层）
  data/                 抓取脚本写出的数据，不提交
scripts/fetch.mjs       抓取所有来源（在 Actions 里运行）
scripts/notify.mjs      发送变化提醒
scripts/lib.mjs         纯函数和 TomTom 预算
scripts/restore/        抓取脚本并回去的旧历史记录
test/                   node --test 测试
docs/screenshots/       README 用的截图
```

## 添加目的地

在 `site/js/config.js` 的 `DESTINATIONS` 里加一项（沿途各点、公路、雪场摄像头），把它的地图线加为 `site/js/routes/<id>.js`，并把这个文件列进 `site/sw.js` 的 `SHELL`。结论的阈值在 `site/js/logic.js` 的 `TH` 里。

- `drivePins` 是 TomTom 选路时经过的途经点。只用山路上的点，不要用市中心。在分隔式高速上，给这个点加 `pin`，去程和返程各放一个落在对应车道上的坐标（参考 Donner Summit）。
- 行程最后一段用到第二条公路时，把它写在 `route.also` 里并给出自己的方向（Northstar 的 CA-267；Palisades 的 CA-89 还带 `latMin` / `latMax`，因为只走 Truckee 到 Olympic Valley 这一段）；链条管制、封路和事故会在两条路上都检查。`route.lonMax` 用来排除转出点之后的记录。
- 沿路吃饭的店（`site/js/food.js`）用 `highway` 挂到路线上；几个雪场都路过的店写成列表（Davis 是 `['US-50', 'I-80']`）。每个雪场的“路况”页只显示自己路线上的店。
- 每加一个目的地都会增加 TomTom 请求：要重算 `scripts/lib.mjs` 里的预算（有一条测试检查它不超过额度）。

## 许可证

代码按 [MIT 许可证](LICENSE) 发布。随附的库沿用各自的许可证：Leaflet（BSD 2-Clause，`site/js/vendor/LICENSE`）和 hls.js（Apache 2.0，`site/js/vendor/LICENSE-hls.txt`）。页面上显示的数据归[数据来源](#数据来源)里列出的各方所有，按它们各自的条款使用，不在 MIT 许可证范围内。
