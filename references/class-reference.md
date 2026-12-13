# MapDataFlow 类参考手册

项目分为 28 个公开组件，包括地图 16 个、地球 9 个、场景叙事 3 个。下文 `spec` 指 JavaScript 组件的图层参数。生成单文件 HTML 时，在[页面配置](generation.md)顶层写相同的参数。选型见[数据条件](selection.md)。

三个类别都提供 `COMPONENTS` 注册表和 `createViz(target, {effect, data, ...options})` 工厂。类名与效果标识对应，用类别限定同名的类。例如 `map.FlightViz` 和 `globe.FlightViz` 分别绘制平面和球面飞线。

## 1. 地图数据可视化

### 初始化地图和数据层

[公开入口](../src/map/index.mjs)提供 `MAP_STYLES`、`normalizeBasemap`、`createMapStyle` 和 `createProviderMap`。地图只创建一次，可以叠加多个数据图层，或保持同一份数据切换表达方式。下面假设 `host` 是有尺寸的容器，`data` 是含非负指标的 WGS84 规范化点数据。

```js
import { createProviderMap, createViz, createVizSwitcher } from './src/map/index.mjs';

const provider = 'maplibre';
const view = await createProviderMap(host, {
  provider, data, basemap: { style: 'tech-blue' }
});
const columns = createViz(view.map, {
  provider,
  effect: 'column',
  id: 'volume',
  data,
  spec: { radiusMeters: 120, sides: 6, heightScale: 20, introDuration: 900 },
  onPick: ({ items }) => console.log(items[0])
});
await columns.ready;
columns.setFilter(feature => feature.properties.__viz.value > 0);
columns.destroy();

const switcher = createVizSwitcher(view.map, data, { provider });
await switcher.show({ effect: 'points', colorBy: 'category' });
await switcher.show({ effect: 'bubble', unit: '单', maxRadius: 30 });
switcher.destroy();
view.destroy();
```

### 调用与生命周期

- `createViz(map, {effect, data, provider, id, theme, spec, onPick, onError})` 与 `new PointsViz(map, {data, spec})` 等类共用图层实现。`provider` 放在顶层。JavaScript 中 `basemap` 属于创建地图的参数。
- 对于原生图商，用工厂传 `provider`、`SDK: view.SDK` 及所需的 `region`，数据保留原始坐标。工厂完成投影与拾取映射。各平台范围见[图商接入](providers.md)。
- `ready` 完成后可调用 `setData(data)`、`setFilter(predicate)`、`setTheme(theme)`、`inspect()` 和 `destroy()`。无参数的 `setFilter()` 恢复所有数据。`setTheme` 更新图层，底图主题由地图所有者控制。异步瓦片需另等地图空闲。
- `points`、`bubble`、`cluster`、`heatmap`、`line`、`fill`、`extrusion` 支持 `setSelected(ids)` 和 `legend`。聚合点拾取返回 `loadLeaves`，可按页查询原始成员。
- 其他九种效果在 GL 地图完成初始化后构造。持续动效可暂停，轨迹可定位，格网可以重设边长和模式。API 和输入见[动效和三维图层](map-effects.md)。
- `createVizSwitcher(map, data, options)` 用同一份数据切换兼容效果。下一层成功后才移除上一层。图层实现和输入要求见[16 种地图组件](map-components.md)。

### 类与 `spec` 参数

| 类 | 关键设置 |
| --- | --- |
| `PointsViz` | `colorBy` 选 `constant`、`category` 或 `value`。`pointShape` 选 `circle`、`square` 或 `diamond`。`sizeBy: 'value'` 使用非负指标，半径按平方根映射至 `minRadius` 和 `pointRadius` 之间 |
| `BubbleViz` | `maxRadius` 默认 28 像素。负值须显式用 `sizeMode: 'absolute'` 和数值色阶保留正负含义。`introDuration` 控制入场时长 |
| `ClusterViz` | `clusterRadius` 默认 50 像素，`clusterMaxZoom` 默认 14 |
| `HeatmapViz` | 显式传 `weight`。`heatRadius` 默认 22 像素，`heatIntensity` 控制强度，`colors` 覆盖色带 |
| `LineViz` | `lineWidth` 默认 3 像素。`widthBy: 'value'` 从 `minLineWidth` 线性映射到最大宽度。`gradient` 沿路径插值，与类别或指标颜色互斥 |
| `FillViz` | `fillOpacity`、`outlineMode`、`outlineColor`、`outlineWidth`、`outlineGlow` 控制填色和边界。`labelBy` 可选 `label` 或 `value` |
| `ExtrusionViz` | `heightScale` 为每指标单位映射的米数，需提供 `unit`。可用 `introDuration` 设置抬升时长 |
| `PulseViz`、`FlightViz`、`RadarViz` | 持续效果支持 `pause()`、`play()`。飞线在 `spec.deck` 传入依赖 |
| `FlowViz`、`TrackViz` | 通过 `duration` 设置播放周期，轨迹支持 `seek(progress)`，范围从 0 到 1 |
| `ColumnViz`、`HeatSurfaceViz` | 前者按点独立立柱，后者绘制连续密度曲面。支持 `scale`、`colors` 和 `introDuration` |
| `GridViz`、`HexagonViz` | 方形或六边形格网，支持 `setCellSize(metres)` 及 `setMode('flat' / '3d')` |

### 散点外观：光晕与颜色叠加

`PointsViz` 的三种颜色映射共用以下参数。雷达也有 `opacity`，但它表示扇形面的峰值透明度，语义与下面的点透明度不同。

| 参数 | 默认值 | 含义与范围 |
| --- | --- | --- |
| `pointRadius` | `5` | 圆点半径，CSS 像素；有限数 `(0, 100]`。支持小数。 |
| `opacity` | `1` | 核心透明度，有限数 `[0, 1]`；光晕透明度也乘此值。 |
| `glow` | `false` | 是否增加柔和光晕；布尔值。开启后去除普通点的描边。 |
| `glowRadius` | `6` | 光晕在核心半径外增加的 CSS 像素，有限数 `(0, 100]`。不表示地理覆盖范围。 |
| `glowIntensity` | `0.18` | 光晕强度，有限数 `[0, 1]`。 |
| `blendMode` | `'normal'` | `'normal'`：地图原生圆图层；`'additive'`：deck.gl 加法混合，重叠颜色累积变亮。 |

`normal` 使用 GL 原生图层，方形和菱形以符号绘制。使用 `strokeWidth` 和 `strokeColor` 调整边缘。加法叠加仅适用于无描边圆点。`additive` 须在 JavaScript 页面中先加载 `deck.gl@9.1.14`（全局 `window.deck`，包含 `MapboxOverlay/ScatterplotLayer`），以共享地图 WebGL2 上下文的补充层绘制，原生透明圆保留拾取、选中与筛选。HTML 生成入口会在本次 spec 或 alternatives 启用 additive 时按需加载该依赖；普通模式不加载。`ready` 包括 deck 初始化，`inspect()` 如实返回 `rendererOwner:'hybrid'`、补充原因和图层注册状态。点的颜色和指标色域仍按全量数据确定。

```js
const points = new PointsViz(map, {data: normalized, spec: {
  color: '#38bdf8', pointRadius: 1.5, opacity: 0.3,
  glow: true, glowRadius: 4, glowIntensity: 0.15, blendMode: 'additive'
}});
await points.ready;
```

加法叠加适合深色底图上的位置纹理，亮度反映屏幕重叠，随缩放、点大小和透明度改变；不是精确密度测量。多类别混色会削弱类别可读性，数值设色叠加也可能改变原有颜色含义：比较类别或单点指标时优先 normal，或提供筛选。加法模式当前限 Mercator 范围（纬度 `±85.051129°`）；百万级输入须单独验证加载、内存与交互，不承诺统一点数上限。原生 GeoJSON 拾取仍有开销，二进制 GPU 属性不等于整个导出流程已完成海量数据优化。

## 2. 地球数据可视化

从 [globe/index.mjs](../src/globe/index.mjs) 导入 `createGlobe` 与 `createViz`。`createGlobe(host, { GlobeCtor, three, h3, style, surface, center })` 接收 Globe.GL 构造器和 Three.js 模块。蜂窝热力柱需要传入 H3 模块。`globe.addLayer({id, effect, data, style})` 与 `createViz(globe, {id, effect, data, style})` 使用同一工厂。

| 公开类 | `effect` | 数据与拾取 |
| --- | --- | --- |
| `PointsViz` | `points` | 散点图。可按数值映射半径、颜色与发光强度 |
| `BubbleViz` | `bubble` | 气泡图。非负指标映射至面积，动态高光保留数值面积 |
| `PulseViz` | `pulse` | 呼吸点。点芯大小保持稳定，光晕和波纹提示位置 |
| `FlightViz` | `flight` | 飞线图。拾取返回起点、终点、类别和可选流量 |
| `ColumnViz` | `column` | 热力柱。一点一柱，拾取返回单点指标。支持顶端发光 |
| `HeatmapViz` | `heatmap` | 热力图。球面密度以颜色表示，可拾取相对热度 |
| `HeatSurfaceViz` | `heat-surface` | 三维起伏热力图。按相对热度调节高度和峰形 |
| `HexagonViz` | `hexagon` | 蜂窝热力柱。按 H3 单元聚合，可拾取单元 ID、中心、记录数和统计值 |
| `ChoroplethViz` | `choropleth` | 区域设色。拾取返回区域 ID、标签、指标和几何，缺失值与零分开显示 |

直接构造时用 `new PointsViz(globe, options).setData(data)`。图层均支持 `setData`、`setStyle`、`setVisible`、`pause`、`play`、`inspect`、`destroy`。`onPick(row, event, layer)` 可定位到具体图层。用 `syncGlobeCameras(left, right)` 同步两个实例的视角。完整可运行示例、样式单位、字段和方法见[地球组件](globe-components.md)。

## 3. 场景叙事可视化

公开入口为 [scene/index.mjs](../src/scene/index.mjs)。`COMPONENTS` 以 `itinerary`、`story`、`narrative` 分别注册以下三个类。行程与时间轴接收已加载样式的 MapLibre 实例。镜头叙事使用 `createSceneTarget` 创建的目标，支持 MapLibre、Mapbox、MapTiler、Cesium 或静态地图，通过 `ready` 等待就绪。

```js
import {scene} from './src/index.mjs';

const story = scene.createViz(mapInstance, {effect: 'story', data: timeline});
story.destroy();
```

| 类 | 构造参数 | 方法与回调 |
| --- | --- | --- |
| `ItineraryViz` | `new ItineraryViz(map, {data, provider:'maplibre', id:'geo-itinerary', padding:{top:110,right:420,bottom:90,left:60}, onSelect})`。`data` 必填。 | `setDay(dayId \| null, {fit:true})`：`null` 总览；`selectStop(stopId, {fly:true})` 返回站点并调用 `onSelect(stop)`；`fit()`、`inspect()`、`destroy()`。 |
| `StoryViz` | `new StoryViz(map, {data, provider:'maplibre', id:'geo-story', padding:{top:95,right:390,bottom:145,left:70}, onChange, onSelect})`。`data` 必填。 | `setProgress(value)`：有限数值，按 0–1 截取；`seekEvent(index, {select:false})` 返回事件，`select:true` 时调用 `onSelect(event)`；`play({duration:14000})`、`pause()`、`fit()`、`inspect()`、`destroy()`。`onChange({progress,eventIndex,event,position,playing})` 随进度更新。 |
| `NarrativeViz` | `new NarrativeViz(target, {data, provider, theme:'dark', id:'geo-scene', onChange})`。`target` 由 `createSceneTarget(container,{provider,config,basemap,theme,interactive,libraries})` 创建；`data` 必填，为章节、地点、路线、相机和媒体场景。 | `ready`；`seek(seconds)` 异步采样并更新镜头与路线；`play()`、`pause()`、`setData(data)`、`setTheme(theme)`、`inspect()`、`destroy()`。`onChange` 返回当前采样状态。 |

`ItineraryViz.data` 为 `{title?, days:[{id?, label?, date?, color?, stops:[{id,name,coordinates,time?,tag?,summary?,details?}], route?}]}`。每日至少一个站点；站点 ID 全局唯一，`coordinates` 为已核实 WGS84 `[经度,纬度]`；`date` 若有则为 `YYYY-MM-DD`；`details` 为 `{label,text}[]`；可选 `route` 是该日已提供的 GeoJSON `LineString` 几何。缺少路线时只绘制按站点顺序连接的**示意虚线**，不推断道路、距离或用时。[完整输入与转换](travel-itinerary.md)。

`StoryViz.data` 为 `{title?, subtitle?, metadata:{dataCrs:'wgs84'}, events:[{id,title,coordinates,date?,chapter?,summary?,details?,routeFromPrevious?}]}`。事件按数组顺序推进；`routeFromPrevious` 是连接上一事件的 GeoJSON `LineString` 几何，首事件不能设置，端点须与相邻事件吻合；未提供时为示意虚线。日期是章节标签，不用于推算速度。[完整输入与转换](story-timeline.md)。

`NarrativeViz.data` 为 `{schemaVersion:1,metadata:{dataCrs:'wgs84'},title,provider,theme?,basemap?,attribution?,duration,fps,width,height,locations,routes,chapters,audio}`。章节用 `start/end` 秒数、`camera.from/to` 与 `routeProgress.from/to` 定义；`camera.followRoute:true` 需 routeId，中心随该用户路线推进。真实路径与示意连接用 `routes[].kind` 区分。`sampleScene(data,seconds)` 返回时间、章节、相机及路线进度；Remotion 导出逐帧使用相同状态，不让真实时钟驱动动画。既有故事/旅游 JSON 可经 `prepare_scene.py` 生成可编辑计划。[完整场景与目标配置](scene-narrative.md)、[视频输出](video-export.md)。

## 使用边界

高德、百度、腾讯和 Google 的适配器由地图工厂调度。组件数按数据表达统计，颜色、尺寸、动效、快照和底图选择属于参数。平台扩展方案见[图商能力索引](capabilities/index.md)。
