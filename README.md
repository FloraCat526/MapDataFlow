<p align="center">
  <img src="examples/assets/mapdataflow.png" width="160" alt="MapDataFlow：地图上的数据定位标记">
</p>

<h1 align="center">MapDataFlow</h1>

<p align="center"><strong>上传一份数据，让 AI 帮你看见空间里的故事。</strong></p>
<p align="center">分析地理数据 · 生成交互地图 · 编排地理场景与视频</p>

<p align="center">
  <a href="#examples">示例体验</a> ·
  <a href="#getting-started">安装使用</a> ·
  <a href="#visuals">效果展示</a> ·
  <a href="#docs">文档</a> ·
  <a href="https://www.npmjs.com/package/@floracat/geo-data-viz">npm</a>
</p>

MapDataFlow 是用于 **Codex、Claude Code 等 Agent 的地理数据可视化 Skill**。上传 CSV、Excel、JSON 或 GeoJSON，告诉 Agent 你想观察什么，它会检查数据、选择合适的地图表达，并生成可运行的 HTML 文件。做地图短片时，可以按原始观测时间播放轨迹或回放事件，生成可编辑的 Remotion 工程并导出 MP4。

只提供数据和可视化需求时，默认使用 **MapLibre + OpenFreeMap** 在线底图，无需申请 Key。也可以指定 Mapbox、高德、百度、Google Maps 或腾讯地图。系统会核对所选服务与图层是否匹配。

## 从数据到地图

- **先理解数据**：识别地理字段、坐标系、指标和空间分布，检查缺失值与异常值。
- **按问题选择表达**：用气泡比较规模，用热力观察密度，用路线呈现网络，用区域设色或三维柱高展示空间差异。
- **保留数据来源**：默认使用你提供的数据。明确要求查找公开数据时，保留来源、许可和原始快照；不擅自算路或地理编码。缺少路径几何时仅展示站点顺序或明确标注的连接示意。
- **交付可使用的结果**：生成独立 HTML，按任务加入效果切换、搜索、筛选、悬停详情，以及深色／浅色主题。
- **让背景服务于表达**：地图数据组件可配置矢量、影像或真实地形底图；默认矢量底图和内置的 2016 年卫星影像均可免 Key 使用。自定义影像与高程可配置各自的来源。
- **讲述空间里的故事**：用日期浏览行程，用时间轴展开事件，或用镜头、路线揭示、地点标注、图片、字幕和已有旁白制作地理解说；静态地图、MapTiler 和 Cesium 三维飞越都归入场景叙事。
- **尊重你的地图选择**：优先使用图商原生图层或官方扩展；能力不足时再用 deck.gl、ECharts、Canvas 等补充。多图商切换按需求加入。

数据和目标明确时直接推进；只在坐标系、指标含义、Key 等关键事项缺失时询问。具体效果取决于数据结构与所选地图服务，详见[能力参考](references/capabilities/index.md)。

<a id="examples"></a>

## 先体验一张地图

仓库附带 15 个可运行 HTML 示例，默认示例中心按**地图数据可视化、地球数据可视化、场景叙事可视化**三类浏览：

| 类别 | 代表数据 | 可视化与交互 |
| --- | --- | --- |
| 地图数据可视化 | 西北太平洋热带气旋、历史城市人口、新加坡交通与住宅、美国公路事故、意大利地震 | 轨迹回放、点阵底图、发光散点、三维拉伸、飞线、指标线、呼吸点、分时热力、卫星图切换 |
| 地球数据可视化 | 全球夜光、城市聚集区、全球航空连接、诺贝尔奖得主出生地、人口 | 星光散点、三维起伏热力、动态气泡、飞线、分级散点、人口热力柱 |
| 场景叙事可视化 | 新加坡两日漫游、六章节故事、阿尔卑斯山地飞越 | 日期切换与地点详情；时间轴播放与轨迹展开；真实地形与 24 秒四章节镜头 |

```bash
git clone https://github.com/FloraCat526/MapDataFlow.git
cd MapDataFlow
npm run examples
```

打开 **[http://127.0.0.1:8000/](http://127.0.0.1:8000/)**。需要 Node.js 20.10+，无需 `npm install`、构建或地图 Key；SDK、字体与底图需要联网。

端口被占用时运行 `npm run examples -- --port 8001`。也可使用 Python：

```bash
python3 -m http.server 8000 --bind 127.0.0.1 --directory examples
```

**[地图组件](references/map-components.md)** 提供 16 种数据图层。初始化时用 `basemap.style` 选择深色 `dark`、浅色 `light`、极简 `minimal`、科技蓝 `tech-blue`、黑金 `black-gold`、纯色 `solid`、卫星图 `satellite` 或点阵图 `dots`。底图和数据图层分别配置。

MapLibre 默认用 [EOxCloudless 2016](https://cloudless.eox.at/documentation/faq) 显示卫星图。点阵图通过 `basemap.dots` 设置预设、点形、大小、间距和颜色。用 `{ style: 'dots', dots: { preset: 'glow', shape: 'diamond', size: 3 } }` 可在深色底图上绘制渐变微光菱形点。底图点不参与数据统计和点选。使用 Mapbox 时保留其卫星和矢量服务。参数与影像年份见[底图配置](references/basemaps.md)。

例如，把一批点聚合为 500 米边长的蜂窝，再用高度和颜色表示每格数量。

```json
{
  "effect": "hexagon",
  "title": "位置密度",
  "basemap": { "style": "tech-blue" },
  "cellSize": 500,
  "aggregation": "count",
  "mode": "3d",
  "heightScale": 30,
  "scale": "sqrt"
}
```

公路事故和出租车示例保留各自的页面设计。新作品可直接使用线图的 `widthBy` 指标映射或页面的 `snapshotField` 切换时段。每个示例的实际调用方式见[示例清单](examples/README.md)。Skill 的完整能力列表见文末，默认示例中心只展示精选作品。

**[地球组件](references/globe-components.md)** 提供点阵、深色图集、浅色图集、星空浮雕、暗色卫星和日间卫星 6 种球面风格。`labels.mode` 可选择显示主要国家、城市或两者，支持中英文、指定名单和高亮。可叠加 **9 种数据图层**，支持散点图、气泡图、呼吸点、飞线图、热力柱、热力图、三维起伏热力图、蜂窝热力柱和区域设色。渲染使用 Globe.GL 和 Three.js，无需地图 Key。

[示例运行与重建](examples/README.md) · [数据来源与统计口径](examples/SOURCES.md)

示例用于体验生成结果，不是 Skill 的运行依赖，也不随 npm 安装器复制。GitHub 中的 HTML 文件需下载后通过本地服务打开。

<a id="getting-started"></a>

## 安装使用

### 1. 安装到你的 Agent

需要 Node.js 20.10+。选择对应的技能目录：

MapDataFlow 沿用已发布的 npm 包名 `@floracat/geo-data-viz` 和 Skill 标识 `geo-data-viz`。源码中的 HTML 生成统一使用 `scripts/build_visual_html.py`，JavaScript 直接从 [map、globe、scene 三类入口](references/architecture.md)导入。

**Codex**（默认安装至 `~/.agents/skills/geo-data-viz`）：

```bash
npx @floracat/geo-data-viz@latest install
```

**Claude Code**：

```bash
npx @floracat/geo-data-viz@latest install --dir ~/.claude/skills
```

**WorkBuddy 或其他兼容 Agent**：使用宿主配置的技能目录；`--dir` 指向其父目录，安装器会追加 `geo-data-viz`。

```bash
npx @floracat/geo-data-viz@latest install --dir /path/to/skills
```

> npm `0.4.0` 起包含原生 Remotion 叙事模板。已有安装可在原安装命令末尾加 `--force`，安装器会先备份旧版本。若要安装 GitHub 上尚未发布的源码，在克隆后的仓库根目录运行 `node bin/geo-data-viz.mjs install`，并保留宿主所需的 `--dir` 参数。案例网站不随 npm 包安装。

安装后若 Agent 未识别 Skill，重启或重新加载技能。安装器只复制 Skill 文件；数据分析另需 Python 3.10+，Excel 的可选依赖见下方说明。

### 2. 上传数据，描述你想观察什么

在 Codex 中上传文件并输入：

```text
使用 $geo-data-viz 分析这份门店 CSV。
经纬度为 WGS84，我想比较各门店订单量，并观察门店集中在哪些区域。
选择合适的可视化方式，支持深浅主题，生成可交互的 HTML 地图。
```

Claude Code 可通过 `/geo-data-viz` 调用；其他 Agent 按宿主的 Skill 调用方式使用。

想使用已有图商配置时，可以补充：

```text
使用 Mapbox，读取本任务已授权的 MAPBOX_ACCESS_TOKEN 环境变量。
根据数据选择合适的原生图层，生成 HTML 地图。
```

也可以直接指定底图和分析目标。

```text
使用高德地图，按门店类型显示分类点。数据覆盖中国大陆，原始坐标已经核实为 WGS84。
```

### 可选地图服务

六种地图服务均可生成散点、气泡、线和区域设色。散点的固定色、按类别着色和按指标着色统一用 `colorBy` 设置。

| 地图服务 | 效果总数 | 其他效果 |
| --- | ---: | --- |
| MapLibre + OpenFreeMap（默认）、Mapbox | 各 16 | 聚合点、呼吸点、热力图、热力柱、三维起伏热力图、蜂窝和网格热力柱、飞线、流动线、轨迹回放、区域拉伸、雷达 |
| 高德、百度 | 各 5 | 计数热力 |
| Google Maps、腾讯 | 各 4 | 上述四种基础图层 |

图商选择适用于本次请求或显式传入的配置。指定的效果缺少实现时，生成器会保留选择并报告原因。按人口加权的热力图与按记录数计算的热力图有不同的统计含义。缺少 Key 时，支持的商业矢量地图可生成待授权页面。线上底图、授权、实际点位和交互还需用相应浏览器凭据验收。详见[图商、可用参数与坐标约定](references/providers.md)。

地球与场景叙事有各自的渲染目标。运行 `python3 scripts/list_providers.py` 可查看全部类别的[能力清单](src/providers/capabilities.json)。只有地址的数据需要先完成地理编码。

需要地形或视频时，可这样描述：

```text
使用我上传的旅游地点和路线，按日期编排章节与镜头。
使用本任务提供的影像/DEM 配置展示地形，保留原始路线几何。
生成可播放的 HTML；再生成 Remotion 工程并导出 30 FPS 的 MP4。
```

已有 `scene.json` 可以继续生成 HTML 和视频。需要按真实时间播放轨迹、回放事件或定制图表与字幕时，可用[原生 Remotion 模板](references/remotion-narratives.md)；模板默认使用 MapLibre，保留 GeoJSON 中的时间和指标字段。普通 HTML 无需 Remotion；实际导出另需 Node.js 20.10+、依赖和支持 WebGL 的 Chromium。详见[视频输出](references/video-export.md)。

### 3. 打开生成结果

默认交付 `map.html`，内嵌必要数据与业务代码，SDK 和底图仍需联网。需要 HTTP 服务或外部大文件时，Agent 会同时交付相关文件与启动命令。

Agent 应验证地图是否实际显示、数据是否正确落位，以及本次需要的交互是否可用；仅生成文件或成功加载 SDK 不等于完成展示。

<details>
<summary>安装到当前项目、更新与预览安装清单</summary>

```bash
# 安装到当前项目的 .agents/skills/geo-data-viz
npx @floracat/geo-data-viz@latest install --project

# 更新默认安装，自动备份旧目录
npx @floracat/geo-data-viz@latest install --force

# 更新自定义目录时，保留原来的目录参数
npx @floracat/geo-data-viz@latest install --dir /path/to/skills --force

# 仅查看目标与文件清单，不写入
npx @floracat/geo-data-viz@latest install --dry-run --force
```

默认安装的备份位于 `~/.agents/.geo-data-viz-backups/`。

</details>

<details>
<summary>下载并校验 npm 安装包</summary>

在空目录中运行以下 Bash 脚本，下载并校验同一版本的归档。默认查询 npm 当前发布的版本。复核指定版本时，直接给 `version` 赋值。

```bash
set -e
version=$(npm view @floracat/geo-data-viz@latest version)
pkg="@floracat/geo-data-viz@$version"
expected=$(npm view "$pkg" dist.integrity)
archive=$(npm pack "$pkg" --ignore-scripts --silent)
node - "$archive" "$expected" <<'NODE'
const fs = require('node:fs')
const {createHash} = require('node:crypto')
const [file, expected] = process.argv.slice(2)
const digest = createHash('sha512').update(fs.readFileSync(file)).digest('base64')
if ('sha512-' + digest !== expected) throw new Error('SHA-512 mismatch')
console.log('SHA-512 OK', file)
NODE
tar -tf "$archive"
tar -xOf "$archive" package/package.json
```

校验通过后，检查文件清单、安装器和脚本，按对应版本核对源码。确认可信后，在该空目录中解包并预览安装内容。

```bash
tar -xzf "$archive"
node package/bin/geo-data-viz.mjs install --dry-run
```

实际安装时移除 `--dry-run`，目标目录和更新选项见上一节。

</details>

<details>
<summary>Excel 依赖与手动数据分析</summary>

CSV、JSON、GeoJSON 的基础分析无需额外 Python 依赖。Excel XLSX/XLSM 可在虚拟环境中安装：

```bash
python3 -m venv .venv
source .venv/bin/activate
python3 -m pip install -r "$HOME/.agents/skills/geo-data-viz/requirements-excel.txt"
```

通常由 Agent 调用分析脚本，也可以手动运行：

```bash
python3 "$HOME/.agents/skills/geo-data-viz/scripts/profile_geo.py" \
  /path/to/stores.csv --out-dir ./work/profile \
  --crs wgs84 --lng-field longitude --lat-field latitude --value-field orders
```

按实际安装目录、数据字段与坐标系调整命令。

</details>

<a id="visuals"></a>

## 效果展示

以下预览来自仓库附带的公开示例，点击名称可查看对应 HTML 源码，下载后通过示例中心运行。预览与示例中心共用图片，避免重复保存历史截图。

| | |
| --- | --- |
| **[新加坡出租车快照](examples/maps/taxis.html)**<br>![新加坡出租车快照](examples/assets/thumbnails/taxis.jpg) | **[新加坡住宅 · 3D](examples/maps/housing.html)**<br>![新加坡住宅三维地图](examples/assets/thumbnails/housing.jpg) |
| **[新加坡历史航线 · 飞线](examples/maps/flights.html)**<br>![新加坡历史航线地图](examples/assets/thumbnails/flights.jpg) | **[意大利地震 · 波纹](examples/maps/quakes.html)**<br>![意大利地震地图](examples/assets/thumbnails/quakes.jpg) |

<details>
<summary>地球数据可视化与场景叙事</summary>

| | |
| --- | --- |
| **[全球航空连接](examples/maps/globe-flights.html)**<br>![球面航空飞线](examples/assets/thumbnails/globe-flights.jpg) | **[全球诺贝尔奖得主分布图](examples/maps/globe-nobel.html)**<br>![浅蓝色地球上的获奖者出生地](examples/assets/thumbnails/globe-nobel.jpg) |
| **[新加坡两日漫游](examples/maps/travel-itinerary.html)**<br>![新加坡旅游规划](examples/assets/thumbnails/travel-itinerary.jpg) | **[阿尔卑斯山地飞越](examples/maps/mountain-flyover.html)**<br>![阿尔卑斯山地飞越](examples/assets/thumbnails/mountain-flyover.jpg) |

</details>

<a id="docs"></a>

页面支持中文与英文（`locale: zh-CN | en`）；记录列表默认隐藏，按需启用。配置拼写错误会返回修正提示，临时地图资源错误恢复后会自动更新状态。

## 文档与开发

| 你想做什么 | 从这里开始 |
| --- | --- |
| 理解 Skill 的完整工作流 | [SKILL.md](SKILL.md) |
| 理解统一组件接口与源码职责 | [类参考手册](references/class-reference.md) · [地图组件清单](references/map-components.md) · [实现架构](references/architecture.md) |
| 检查字段、坐标系与指标语义 | [数据契约](references/data-contract.md) |
| 选择适合数据的可视化 | [选型指南](references/selection.md) |
| 生成 HTML、配置图商与凭证 | [生成指南](references/generation.md) |
| 配置影像、地形与高程来源 | [底图配置](references/basemaps.md) |
| 编排章节、镜头、路线与媒体 | [场景镜头组件](references/scene-narrative.md) |
| 按真实时间制作地图短片、导出 MP4 | [原生 Remotion 叙事](references/remotion-narratives.md) · [视频输出](references/video-export.md) |
| 调整深浅主题、布局与交互 | [主题](references/themes.md) · [布局与交互](references/presentation.md) |
| 处理轨迹、OD 与区域关联 | [数据转换](references/transforms.md) |
| 核对效果的渲染来源 | [原生优先与补充效果](references/provider-rendering.md) |
| 查看已验证范围与版本变化 | [验证边界](references/verification.md) · [更新日志](CHANGELOG.md) |

### 组件入口

[组件总目录](src/index.mjs) 按类别导出 **28 个可复用组件**。示例中心从中选取部分能力组成 15 个作品，单个作品可以使用多个组件。

| 类别 | 组件数 | JavaScript 入口 | `domain` | `effect` 示例 |
| --- | ---: | --- | --- | --- |
| 地图数据可视化 | 16 | [map/index.mjs](src/map/index.mjs) | `map` | `points`、`heatmap`、`flight` |
| 地球数据可视化 | 9 | [globe/index.mjs](src/globe/index.mjs) | `globe` | `points`、`flight`、`hexagon`、`heat-surface` |
| 场景叙事可视化 | 3 | [scene/index.mjs](src/scene/index.mjs) | `scene` | `itinerary`、`story`、`narrative` |

三个类别都导出 `COMPONENTS` 和 `createViz(target, {effect, data})`。生成 HTML 时，使用同一个命令，在 `--spec` 指定的 JSON 文件中选择类别和效果。例如，在仓库根目录用示例数据生成球面航线图。

```bash
mkdir -p work
printf '%s\n' '{"domain":"globe","effect":"flight","title":"全球航空连接"}' > work/flight-spec.json
python3 scripts/build_visual_html.py examples/data/flights.json \
  --spec work/flight-spec.json --out work/flight.html
```

迁移已有脚本时，将标题、主题、指标字段等展示参数写入[可视化配置](references/generation.md)。镜头计划和 GeoJSON 数据分别使用 `build_scene_video.py` 和 `build_geojson_video.py` 生成视频工程。

### 源码结构

| 目录 | 职责 |
| --- | --- |
| [src/](src/) | JavaScript 组件、图商接入与跨类别公用模块 |
| [scripts/](scripts/) | 顶层是 Python 命令，[mapdataflow/](scripts/mapdataflow/) 负责数据处理与生成 |
| [templates/](templates/) | HTML 页面和两类 Remotion 工程模板 |
| [examples/assets/](examples/assets/) | 品牌图片及示例缩略图 |
| [examples/](examples/) | 可独立部署的示例站、数据与构建脚本 |
| [references/](references/) | Skill 选型、接口和使用指引 |
| [bin/](bin/) | npm 安装器 |
| [tests/](tests/) | Python、JavaScript 和浏览器回归测试 |

以上入口适用于当前源码。升级时请按[组件架构](references/architecture.md)更新导入路径和类名。已发布的 npm 版本可能与源码不同。

### 回归测试

在源码目录使用 Node.js 20.10+ 和 Python 3.10+ 运行回归测试。

```bash
npm ci
npx playwright install chromium
npm test
```

测试覆盖跨图商生成请求、按类重建示例、源码依赖边界和从 npm 归档安装 Skill。浏览器测试使用本地 MapLibre SDK 验证快照筛选、图层与主题切换、曲面渲染、网格切换、轨迹定位和故事章节导航。高德、百度、Google 和腾讯的 SDK 测试使用模拟对象验证配置、加载与拾取。地球测试覆盖模块加载、脚本语法和图层清理。山地飞越使用模拟地图检查初始视角、播放和进度切换。

欢迎通过 [GitHub Issues](https://github.com/FloraCat526/MapDataFlow/issues) 提交问题或建议；反馈地图问题时，请提供脱敏数据样例、图商、预期效果和错误信息，不要附上私密凭证。

中国地图相关任务须遵循适用的地图合规要求，保留必要的版权、地图标识和审图信息；宿主提供内置地图合规 Skill 时，按其指导执行。示例数据的来源和许可单独记录在 [来源说明](examples/SOURCES.md)。

## 许可证

项目代码与文档采用 [MIT License](LICENSE)，版权署名为 FloraCat526。复制或分发本项目代码时保留许可声明；生成器会将声明内嵌在 HTML 注释中，不占用地图界面。Remotion、第三方地图 SDK、影像、DEM、字体、媒体和示例数据遵循各自许可与服务条款，用户上传的数据不因使用本 Skill 而改变权属或许可。
