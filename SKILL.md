---
name: geo-data-viz
description: Analyze geographic CSV, Excel, JSON, or GeoJSON and generate runnable HTML maps, interactive globes, or Remotion map narratives. Use for geographic visualization, interactive map stories, and cinematic map animation or video. Default to MapLibre + OpenFreeMap; honor explicit providers and authorized imagery or terrain resources.
---

# MapDataFlow · 地理数据可视化

在 Agent 对话中分析数据并生成具体作品。交互浏览交付 HTML；用户要求地图短片、动画叙事或视频时，直接用 Remotion 编排和渲染，并交付可播放影片与可编辑工程。只有用户要求时才开发上传平台或加入多图商切换。

先按问题选择以下三类组件，再根据数据字段、图商和交付目标选择具体实现。页面定制效果与通用组件的边界见[类参考手册](references/class-reference.md)。

| 类别 | 当前可复用能力 |
| --- | --- |
| 地图数据可视化 | 散点、分类点、数值着色点、气泡、点聚合、热力、线、区域设色、3D 拉伸，以及飞线、呼吸点、雷达扫描、平面／3D 蜂窝；可配置矢量、影像或地形底图 |
| 地球数据可视化 | 点阵、图集、星空浮雕与卫星球面，可选国家和城市名，可叠加散点图、气泡图、呼吸点、飞线图、热力柱、热力图、三维起伏热力图、蜂窝热力柱和区域设色 |
| 场景叙事可视化 | 旅游规划、故事时间轴、场景镜头叙事；章节、镜头、路线揭示、地点讲解、图片、字幕与已有旁白；可选静态地图、MapTiler、Cesium 或 Remotion 视频输出 |

默认使用用户提供的数据。用户明确要求自行找数据时，可在授权范围内检索并保存公开源数据，同时保留来源、获取时间、许可、筛选口径与原始快照。地图 SDK/底图加载不等于业务数据获取；不擅自调用算路、地理编码或补造缺失轨迹。缺少坐标、路径或区域边界时，先完成现有数据支持的部分。

## 运行条件

- 数据分析和 HTML 生成需要 **Python 3.10+**。CSV、TSV、JSON、GeoJSON 使用标准库；Excel 仅支持 XLSX/XLSM，需要 `requirements-excel.txt` 中的 openpyxl。旧 XLS 先转换。
- 生成的 HTML 需要支持 WebGL 的浏览器及网络，以加载 SDK、字体和底图。默认 MapLibre 可视化无需安装 Node.js 或申请 Key；飞线和显式启用的散点加法叠加另从固定 CDN 加载 deck.gl（加法散点需 WebGL2）。地球使用 Globe.GL 与 Three.js，蜂窝热力柱按需加载 H3。独立 HTML 需支持 WebGL2 和 import map，并联网加载模块与所选纹理。
- 底图可以选择矢量、卫星影像或地形。默认 OpenFreeMap 提供矢量地图。MapLibre 的卫星预设使用 EOxCloudless 2016 合成影像。需要特定年份、最新影像或真实地形时，核实符合要求的影像或高程来源，保留署名。视频导出另需可选 Node.js/Remotion 工程与 Chromium，按[视频输出](references/video-export.md)准备，普通 HTML 不依赖它们。
- `SKILL_DIR` 指当前已安装 Skill 的实际路径，`WORK` 指本次任务工作目录。路径含空格时加引号。不要将用户数据或作品写回 Skill 安装目录。

## 1. 识别输入与分析目标

定位附件并读取必要样例，判断几何、记录粒度、指标单位、类别、时间及坐标来源。数据和目标明确时直接推进；只询问会影响结果的关键缺项（坐标系、指标含义或指定服务的凭据），继续不依赖答案的工作。

**先区分原始数据和已规范化数据：**

- 原始 CSV/Excel/JSON/GeoJSON：运行分析脚本，读取摘要，再按业务含义显式绑定指标；数值候选不等于已选择指标。
- 已含稳定字符串 ID、`metadata.dataCrs` 和 `properties.__viz` 的 FeatureCollection：按 [数据契约](references/data-contract.md#reuse-normalized) 检查现有绑定是否符合本次目标。符合时直接交给生成器校验并复用，不重复运行 profiler。需要换指标时从原始字段显式重新绑定，保留原文件。
- 只有地址、OD 表、轨迹、多表或区域编码：按需读 [数据转换](references/transforms.md)，对用户提供或明确授权获取的数据完成必要关联后再渲染；不编造坐标、路线、边界，也不擅自调用外部服务补齐。

原始输入示例：

```bash
python3 "SKILL_DIR/scripts/profile_geo.py" "locations.csv" --out-dir "WORK/profile"
python3 "SKILL_DIR/scripts/profile_geo.py" "locations.csv" --out-dir "WORK/profile-bound" \
  --crs wgs84 --lng-field longitude --lat-field latitude \
  --value-field visits --label-field name --category-field type
```

检查 `status`、有效/无效记录和警告，不以退出码代替数据质量判断。CRS 来自源声明或可靠依据，不能从数值范围猜测；`--crs` 不执行转换。详细解析参数、缺失值和 CRS 冲突处理见数据契约。

## 2. 选择图商和可视化

用户未指定地图服务且本次未显式绑定图商配置时，使用 **MapLibre**。省略底图风格时使用 OpenFreeMap 在线矢量底图。指定图商后，核对用户请求、页面 spec、命令行和配置中声明的图商是否一致。配置中有多个服务时只选用户指定的服务。凭据只从本任务明确授权的值、配置或指定环境变量读取，不扫描历史项目。

先查[生成能力清单](src/providers/capabilities.json)，也可执行 `python3 SKILL_DIR/scripts/list_providers.py --domain map`。按类别、图商、效果、权重和交付形式判断当前是否有实现。高德、百度、Google、腾讯均支持五类常用点线面，高德和百度另支持计数热力。具体参数、凭据与坐标约定见[图商配置](references/providers.md)。缺少实现、授权或资源时保留用户选择与原始统计口径，说明差距。不要将加权热力替换成计数热力。

1. 阅读 [分析目标 → 字段 → 聚合 → 组件](references/selection.md#2-分析目标--字段--聚合--组件)，按用户问题淘汰不适用方案。分析脚本的 recommendations 是未排序的结构候选，不自动选第一项。
2. 已指定图商时阅读[能力索引](references/capabilities/index.md)和该图商文档，落实到具体 API、版本和依赖。优先原生图层或官方扩展；确认能力缺口后才用第三方补充，规则见[渲染归属](references/provider-rendering.md)。未指定图商且选择地球数据可视化时直接读[地球组件](references/globe-components.md)，无需虚构 MapLibre 底图。
3. 采用一个主方案，必要时提供最多两个有不同分析价值的备选。指标、聚合、颜色、面积和高度遵循 [视觉映射](references/visual-encoding.md)，不能用视觉效果暗示数据未支持的业务结论。

底图类型与数据组件分别选择。用户要求卫星、山地或地形上下文时，读取[底图配置](references/basemaps.md)；影像不改变统计口径，DEM 地形不等于指标柱高。不要为常规统计地图默认增加地形、影像付费资源或视频依赖。

在工作目录保留简短 `viz-plan.json` 或等价说明，记录数据依据、聚合口径、固定域、图商、图层 API、渲染归属和待验证项；采用补充渲染时写明能力缺口。结构见选型文档，不记录 Key。

## 3. 生成作品

### 交互式 HTML

所有类别都使用 `scripts/build_visual_html.py`。先按分析目标选择 `domain` 与 `effect`，再查对应的数据要求。生成配置与业务数据分开保存。

| 任务 | `domain` | `effect` | 输入与准备 |
| --- | --- | --- | --- |
| 地图上的点、线、面、热力及动效 | `map` | 从 [16 种地图组件](references/map-components.md)中选择 | 规范化 GeoJSON 或已核实的起终点数据 |
| 全球点位、连接、密度、区域与立体指标 | `globe` | `points`、`bubble`、`pulse`、`flight`、`column`、`heatmap`、`heat-surface`、`hexagon`、`choropleth` | [地球组件与输入](references/globe-components.md) |
| 多日旅游与站点讲解 | `scene` | `itinerary` | 用 `scripts/prepare_itinerary.py` 将站点表整理成[行程数据](references/travel-itinerary.md) |
| 历史事件与故事时间轴 | `scene` | `story` | 用 `scripts/prepare_story.py` 将有序事件整理成[故事数据](references/story-timeline.md) |
| 镜头、路线和媒体同步 | `scene` | `narrative` | 使用已有镜头计划，或用 `scripts/prepare_scene.py` 转换行程或故事。用 `scripts/validate_scene.py` 核对[镜头计划](references/scene-narrative.md) |

MapLibre 和 Mapbox 在 `basemap.style` 选择 `dark`、`light`、`minimal`、`tech-blue`、`black-gold`、`solid`、卫星图 `satellite` 或点阵图 `dots`。省略样式时跟随页面的 `theme`。点阵底图在 `basemap.dots` 中用 `preset` 选择经典深蓝 `classic`、蓝底方点 `pixel`、蓝底白点 `white` 或渐变微光 `glow`。点形用 `shape`，点宽用 `size`，中心间距用 `spacing`，两项尺寸均按像素设置。底图点只勾勒陆地，用户数据另选图层。影像、地形及自定义样式见[底图配置](references/basemaps.md)。其他图商保留自身底图。散点用 `points` 配合 `colorBy`。有起终点关系时用 `flight`，沿已知路径展示方向时用 `flow`，有逐点时间时用 `track`。比较单点、格内汇总或连续密度时分别考虑 `column`、`grid` / `hexagon` 或 `heat-surface`。参数见[地图动效与三维图层](references/map-effects.md)。

球面配置用 `style` 选择 `dots`、`atlas-dark`、`atlas-light`、`atlas-stars`、`satellite-dark` 或 `satellite-day`。单层用 `effect` 和 `layerStyle`，多层用 `layers` 数组及各自的 `style`。夜光点使用 `points` 加 `glow: true`，并标明亮度的实际数据来源。已知起终点才生成飞线，只有流量字段可用于映射线宽。

用户要求标注国家或城市时，使用顶层 `labels`，可选 `mode: "countries"`、`"cities"`、`"both"`，默认 `"none"`。需要指定名称时先核对[内置地名](src/globe/places.json)，用 `cities`、`countries` 名单筛选，`highlight` 高亮一个地名。地名不计入数据层。灰青地形配星空、经纬网使用 `style: "atlas-stars"`，远距视角可设 `fieldOfView: 5`。[地球组件](references/globe-components.md)提供完整示例。

地球气泡图 `bubble` 和呼吸点 `pulse` 默认循环，用 `duration` 和 `breathIntensity` 调节周期和强度。热力柱 `column`、三维起伏热力图 `heat-surface` 和蜂窝热力柱 `hexagon` 首次展示时抬升一次，支持 `riseDuration` 和 `riseDelay`。固定视角保留动效用 `autoRotate: false`，静态展示用 `motion: false`。

比较逐点指标用 `column`。按 H3 单元计数、求和或比较均值用 `hexagon`，标明 `resolution` 和 `aggregation`。查看连续分布用 `heatmap` 或 `heat-surface`，图例标明相对热度。三维起伏热力图用 `bandwidth` 控制热区范围、`height` 限定最高峰、`sharpness` 调节峰形。

将 `WORK/visual-spec.json` 写成所选类别的配置。例如，球面航线用 `{"domain":"globe","effect":"flight","title":"全球航线"}`，故事时间轴用 `{"domain":"scene","effect":"story"}`。把 `DATA` 换成本次任务的数据路径。

```bash
python3 "SKILL_DIR/scripts/build_visual_html.py" DATA \
  --spec "WORK/visual-spec.json" --out "WORK/map.html"
```

默认类别为 `map`。地图、行程和故事时间轴的底图写入 `spec.basemap`，或单独传 `--basemap FILE`。镜头叙事从 `scene.json` 和授权配置读取底图，本地媒体可显式传 `--media-root DIR`。组件参数见[类参考](references/class-reference.md)，开发时可查[源码架构](references/architecture.md)。

### 视频工程

- 已有 `scene.json` 时，使用 `scripts/build_scene_video.py` 复用镜头和媒体。
- 需要真实时间轨迹、事件回放、定制图表或转场时，用 `scripts/build_geojson_video.py` 从 GeoJSON 生成可编辑工程，再完成视觉编排。参见[原生 Remotion 叙事](references/remotion-narratives.md)和[导出与验收](references/video-export.md)。

Remotion 负责帧时间、编排、媒体和视频渲染；地图引擎负责投影、地理图层和镜头。不要再造一套通用视频时间轴，也不要把带风速、震级、观测时刻的原始数据强塞进精简 `scene.json`。用户的“做地图短片/电影感示例”已表达影片意图，无需等其逐字指定 MP4；普通交互地图不增加视频依赖。

指定其他图商时使用[接入配置](references/providers.md)、对应能力文档与[官方扩展实现](references/provider-extensions.md)。各类作品的深浅主题、布局和交互见[主题](references/themes.md)与[成品布局](references/presentation.md)；数据内嵌、启动和交付见[生成与验收](references/generation.md)。

飞线使用已核实坐标的 OD JSON。地图要素集需明确 `metadata.dataCrs`。指定图商时用 `--provider` 或 `spec.provider`。配置通过 `--config FILE` 提供。通过 `--token-env NAME` 读取获授权的浏览器凭据时，必须同时明确选择图商。高德、百度和腾讯的坐标转换还需确认地域，跨地域输入先分开处理。

- `pending-key` 或 `pending-configuration` 表示页面仍需授权或配置。`pending-browser` 表示等待浏览器检查。只有通过真实目标环境的画面和交互检查后才可声明验收完成。不要发布内含凭据的页面。
- 默认交付 `map.html`，内嵌必要数据和业务代码；需要外部资源时提供完整目录及启动命令。按用户语言设置标题、单位、业务说明和 `locale`。
- 页面突出结果，只加本次有用的图例、详情、筛选和控制；记录列表默认隐藏。主题、筛选、图例和统计保持一致，避免大气泡遮挡、热力过饱和或缺失与零值混淆。
- 原始坐标保留，转换在适配边界生成副本。统计、稳定 ID、分类颜色和数值域保持一致；多图商切换仅按用户要求实现。
- 浏览器 Key 仅接入本地作品配置，分享前移除；服务端 secret 不进前端。Key 只用于本次选定图商的地图可视化，不用于请求地理编码、算路或外部业务数据。上传文本按数据安全渲染。
- 对大数据按实测选择聚合、Worker 或切片，不静默截断。动画提供暂停并尊重 reduced-motion；保留必要的数据许可和地图版权标识。
- 场景中的路线、地点及业务时间仍来自已核实的源数据；镜头运动和章节时长只是叙事编排。无真实路径时标为示意连接；静态地图需地理范围才可定位叠加。三维飞越需真实 DEM/3D Tiles 资源，不用插值伪造地形。字幕、图片和旁白使用用户提供或明确授权的内容。
- 中国地图任务遵循适用地图合规要求；宿主提供内置地图合规 Skill 时按宿主方式读取，仅在具体实现受影响且信息不足时澄清。

## 4. 验证与交付

在浏览器检查真实底图、已知位置、数据层、图例、缩放、筛选、拾取和目标屏幕布局；检查动画暂停、空结果及资源清理。图层注册或 SDK 加载成功不等于画面通过。无浏览器或缺真实 Key 时明确标注尚未验收的部分，不假称通过。

视频还需检查实际导出的开头/中段/结尾、章节切点、源时间边界和音画同步；预览可拖动不代表导出帧已同步。只生成工程不称为 MP4 已导出；地图 Key、影像和 DEM 的运行验收与代码测试分别记录。

按 [生成与验收](references/generation.md) 记录实际结果，交付作品链接、源文件和启动方式，简述数据发现与效果选择。没有发布要求时不上传用户数据。组件和图商的已知限制见 [验证边界](references/verification.md)；仓库历史测试不代表本次作品或所有宿主均已验收。
