# MapDataFlow 组件架构

先按用户要看的内容选择组件，再选择渲染引擎、底图和交付形式。三类组件共用[组件目录](../assets/components/index.mjs)，各自维护注册表、输入契约和生命周期。

| 类别 | 解决的问题 | 公开入口 | 注册表 | 组件数 |
| --- | --- | --- | --- | --- |
| 地图数据可视化 | 地点、密度、连接、区域差异和局部空间分布 | [map/index.mjs](../assets/components/map/index.mjs) | `VIZ_COMPONENTS` | 13 |
| 地球数据可视化 | 在球面上比较跨洲连接、全球分布和事件强度 | [globe/index.mjs](../assets/components/globe/index.mjs) | `GLOBE_COMPONENTS` | 3 |
| 场景叙事可视化 | 按日期、章节或镜头顺序讲述空间变化 | [scene/index.mjs](../assets/components/scene/index.mjs) | `SCENE_COMPONENTS` | 3 |

## 组件选择

同一份航线数据可以由 `COMPONENTS.map.flight` 展示平面连接，也可以由 `COMPONENTS.globe.flight` 展示球面弧线。沿航线逐章介绍地点，且数据中已有路线与镜头计划时，选 `COMPONENTS.scene.narrative`。调用方同时保留类别和组件标识，避免同名效果冲突。

```js
import {COMPONENTS, map, globe, scene} from './assets/components/index.mjs';

Object.keys(COMPONENTS.globe); // ['flight', 'choropleth', 'spikes']
COMPONENTS.map.flight === map.FlyLineViz;
COMPONENTS.globe.flight === globe.GlobeFlightLayer;
COMPONENTS.scene.story === scene.StoryTimelineLayer;
```

`assets/components/index.mjs` 提供三类组件的总目录。作品可直接从所属类别导入。独立地图 HTML 按普通 GL 图层、MapLibre 特效和图商原生图层分别打包。普通 GL 页面仅在主效果或备选项使用加法叠加时包含对应渲染代码。

### 在浏览器中创建地图

下面的 `host` 是有宽高的 DOM 容器，`data` 是已经确认 WGS84 的规范化点数据。省略图商时使用 MapLibre 和在线底图，无需传入密钥。

```js
import {map} from './assets/components/index.mjs';

const view = await map.createProviderMap(host, {data});
const layer = map.createViz(view.map, {effect: 'points', data});
await layer.ready;

// 页面卸载时先释放图层，再释放地图。
function dispose() {
  layer.destroy();
  view.destroy();
}
```

同一张地图需要切换多种普通图层时，用 `map.createVizSwitcher(view.map, data)`，调用 `await switcher.show({effect: 'points'})` 展示选定效果。自定义图商、地域和相机的参数见[图商接入](providers.md)。

## 图商和效果的组合

业务类别与底图服务分别选择。`map.flight` 与 `globe.flight` 使用不同的数据和渲染目标。各生成入口按[同一份清单](../assets/providers/capabilities.json)判断具体效果与输出能否由所选服务实现。跨图商的能力范围见[图商接入](providers.md)。

```text
业务数据 + domain / effect / provider / output
  → provider_config.py  校验请求、显式配置与能力清单
  → coordinate_contract.py  核对坐标声明和目标地域
  → 地图         map_input.py 或 effect_input.py
      ├─ MapLibre、Mapbox        gl_html.py / map_effects.py
      └─ 高德、百度、Google、腾讯  build_native_html.py
  → 地球         build_globe_html.py / Globe.GL
  → 场景叙事     行程、时间轴或镜头生成器
  → 输出文件与验收状态
```

### 统一 HTML 请求

使用 `scripts/build_visual_html.py DATA --spec REQUEST.json --out OUTPUT.html`。省略 `domain` 时使用地图数据可视化。`output` 缺省为 `html`。视频仍由独立工程入口交付。下表中的每行分别是一个完整请求，数据文件由命令第一个参数传入。

| 数据 | REQUEST.json |
| --- | --- |
| 规范化点 | `{"effect":"points","title":"门店","description":"已核实的门店位置"}` |
| 同一份点数据，指定百度 | `{"domain":"map","provider":"baidu","effect":"points","title":"门店","description":"已核实的门店位置"}` |
| 起终点 | `{"domain":"globe","effect":"flight","title":"全球航线"}` |
| 故事章节 | `{"domain":"scene","effect":"story"}` |

### 代码职责

- `assets/providers/` 保存能力清单、浏览器 SDK 加载和商业地图页面模板。可执行 `python3 scripts/provider_config.py --domain map` 或调用 `await getCapabilities()` 查询。Python 生成器不自动扫描本地凭据。
- `assets/basemaps/coordinates.mjs` 从原始要素派生目标坐标副本。GL 底图资源仍由 `assets/shared/basemap.mjs` 处理。通过 `map.createProviderMap` 创建地图并控制视角，`map.providerCrs` 按图商和地域确定显示坐标系。
- `assets/components/map/index.mjs` 对外提供工厂。`gl.mjs` 实现九种标准 GL 组件，`effects.mjs` 注册四种 MapLibre 特效，`assets/renderers/provider-layer.mjs` 负责其他图商的投影、筛选、回调和重建。`assets/renderers/native.mjs` 实现点线面，计数热力复用 `assets/recipes/official-layers.mjs`。
- 地图模板分别打包 GL 与商业地图所需代码。商业地图在浏览器端只请求当前服务的 SDK 和所需扩展。缺少凭据或地域时先显示配置提示。生成结果和浏览器验收分开记录。
- `scene_plan.py` 在校验相机前解析用户选择。默认生成的未绑定镜头计划保留后续选择图商的机会，显式选择冲突时报告错误。

## 从数据到作品

### 1. 地图数据可视化

- `profile_geo.py` 分析字段与几何，按[选型指南](selection.md)确认指标、坐标和聚合规则。`scripts/build_visual_html.py` 统一受理页面请求，地图生成内部使用 `gl_html.py`、`build_native_html.py` 和 `map_effects.py`。`visual_bundle.py` 只为地图页面组装模块。
- 从 `map/index.mjs` 调用 `createViz(mapInstance, {effect, data, ...options})`，同一数据上的兼容效果可用 `createVizSwitcher` 切换。公共接口包括 `ready`、`setData`、`setFilter`、`setTheme`、`inspect` 和 `destroy`。具体输入与图商范围见[地图组件清单](visualizations.md)。
- 点线面复用 `assets/recipes/gl-layers.mjs`。`map/maplibre-effects.mjs` 负责飞线、呼吸点、雷达和蜂窝，`map/point-glow.mjs` 负责可选的散点加法叠加。MapLibre 可使用全部 13 个组件，Mapbox 适用范围见[类参考](class-reference.md)。高德、百度、腾讯、Google 的直接生成范围按[能力清单](../assets/providers/capabilities.json)判断。

### 2. 地球数据可视化

- `scripts/build_globe_html.py` 校验起终点、面或点数据，生成使用 Globe.GL 的独立页面。先用 `createGlobe(host, options)` 创建球体，再用 `createGlobeViz(globeInstance, {effect, data, ...options})` 挂载效果。输入见[地球组件](globe-effects.md)。
- `flight` 使用弧线和端点，`choropleth` 使用面，`spikes` 使用点绘制指标柱。Globe.GL 的每个通道只保留最后写入的数据。飞线端点与指标柱共享点通道。图层销毁只清理自己仍持有的通道，球体自动旋转由所有图层共享。

### 3. 场景叙事可视化

| 标识 | 公开类 | 准备与生成 |
| --- | --- | --- |
| `itinerary` | `TravelItineraryLayer` | [行程](travel-itinerary.md) · `prepare_itinerary.py` → `build_itinerary_html.py` |
| `story` | `StoryTimelineLayer` | [故事](story-timeline.md) · `prepare_story.py` → `build_story_html.py` |
| `narrative` | `SceneNarrativeViz` | [镜头](scene-narrative.md) · `prepare_scene.py` → `build_scene_html.py` 或 `build_scene_video.py` |

行程和故事接收已加载的 MapLibre 实例。镜头叙事通过 `createSceneTarget` 适配地图、静态图片和 Cesium 等目标，按秒采样章节、路线进度和相机。Cesium 三维飞越归入镜头叙事。视频工程有两种入口。

- `build_scene_video.py` 复用 `scene.json` 和 `assets/video/`，与场景 HTML 共享采样逻辑。
- `create_remotion_project.py` 保留原始 GeoJSON 属性，在 `assets/remotion/` 中按源时间编排。`assets/video-common/` 提供编译配置和渲染记录脚本，`assets/shared/map-frame.mjs` 负责等待地图帧就绪。`scripts/scene_runtime.py` 按工程复制独立运行所需的模块。视频依赖仅在工程中安装。详见[原生 Remotion 叙事](remotion-narratives.md)与[视频验收](video-export.md)。

## 维护边界

1. 新增组件时，在所属类别内实现并注册，补齐相应生成器的输入校验、生命周期测试和[类参考](class-reference.md)。总目录直接引用三个注册表，避免重复维护类名。
2. 跨组件的底图、颜色、主题和统计放在 `assets/shared/`。图商图层复用放在 `assets/recipes/`，坐标转换放在 `assets/basemaps/`，SDK 加载和地图视角控制放在 `assets/providers/`。底图风格、SDK 和输出格式均是独立配置。坐标声明由 `scripts/coordinate_contract.py` 和 `assets/shared/crs.mjs` 分别在生成和加载时校验。
3. 源码中的示例中心按相同三类构建。`examples/maps/` 保留既有访问路径。修改生成器或组件后运行 `npm run examples:build` 和 `npm test`，检查页面可重建、公开接口、安装包完整及关键交互。示例与开发测试仅随源码提供。
