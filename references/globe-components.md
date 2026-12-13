# 地球数据可视化

用 `style` 选择球面，用 `surface` 调整陆地、海洋和光照。数据效果通过 `addLayer` 独立叠加。更换球面时，现有数据、筛选和相机保持不变。

运行 `python3 scripts/list_providers.py --domain globe` 可查询球面、图层 ID 及对应的中文名 `effectLabels`。六种球面和九种图层使用同一套 [JavaScript 入口](../src/globe/index.mjs)。[Globe.GL](https://globe.gl/) 负责球体、相机和原生图层，Three.js 渲染自定义几何和着色器，蜂窝热力柱使用 [H3](https://h3geo.org/docs/api/indexing/)。渲染归属为 `third-party`，图商标识为 `globe.gl`。指定其他图商时先核对[图商能力](providers.md)，生成器会拒绝不匹配的指定。

## 1. 初始化与切换球面

| `style` | 外观 | 适用场景 |
| --- | --- | --- |
| `dots`（默认） | 疏朗点阵勾勒大陆，无国界 | 呼吸点、跨洲飞线、对比节点 |
| `atlas-dark` | 深蓝海陆与地形明暗 | 地震密度、带发光顶端的热力柱 |
| `atlas-light` | 浅蓝海洋、浅色浮雕陆地 | 蜂窝热力柱、逐点热力柱 |
| `atlas-stars` | 星空浮雕，灰青地形、深色海洋与经纬网 | 城市与国家定位、航空网络、地理叙事 |
| `satellite-dark` | 调暗的自然色影像 | 发光散点、消费或人口分布 |
| `satellite-day` | 自然色影像 | 三维起伏热力图和事件分布 |

直接集成时，在使用 ES 模块的应用中提供 `globe.gl@2.46.2` 和 `three@0.185.0`。使用蜂窝热力柱时另传入 `h3-js@4.3.0`。以下示例假设容器 ID 为 `earth`，使用两条演示记录。包路径指当前源码构建的包，也可在仓库根目录导入 `./src/globe/index.mjs`。

```js
import Globe from 'globe.gl';
import * as three from 'three';
import { createGlobe } from '@floracat/geo-data-viz/globe';

const globe = createGlobe(document.getElementById('earth'), {
  GlobeCtor: Globe, three,
  style: 'satellite-dark',
  surface: { backgroundColor: '#060d19', rimIntensity: 0.32 },
  center: { lat: 30, lng: 112, altitude: 1.9 },
  autoRotate: false
});
await globe.surfaceReady;

const cities = {
  type: 'FeatureCollection',
  metadata: { dataCrs: 'wgs84' },
  features: [
    { type: 'Feature', id: 'a', geometry: { type: 'Point', coordinates: [121.47, 31.23] },
      properties: { name: '上海', weight: 82 } },
    { type: 'Feature', id: 'b', geometry: { type: 'Point', coordinates: [103.82, 1.35] },
      properties: { name: '新加坡', weight: 28 } }
  ]
};
const lights = globe.addLayer({
  id: 'cities', effect: 'points', data: cities,
  valueField: 'weight', minValue: 0, maxValue: 100,
  style: {
    colors: ['#ffac59', '#fff2c1'], scale: 'sqrt',
    radius: [0.6, 3.5], intensity: [0.25, 1.4],
    glow: true, glowColor: '#ffa453', glowRadius: 9,
    glowIntensity: 0.55, falloff: 3.6, blend: 'additive'
  },
  onPick: row => console.log(row.label, row.value)
});
```

夜光效果由散点的点芯与光晕共同绘制。`radius` 控制点芯，`intensity` 控制每个点的亮度，`glowIntensity` 控制光晕相对强度。密集区用 `additive` 叠加，更容易形成连续灯带。底图不会预先画入灯光。按人口或权重发光时，图例要标注真实指标。卫星辐亮度栅格需先按地理参考采样、处理无效值并保留单位，组件不直接解析 GeoTIFF。

| 初始化参数 | 说明 |
| --- | --- |
| `center` | JS 使用 `{lat,lng,altitude}`，高度以地球半径为单位。HTML 配置使用 `[纬度,经度,高度]`。数据坐标始终用 `[经度,纬度]` |
| `fieldOfView` | 垂直视场角 5°–85°，默认 50°。角度越小，呈现相同球体大小所需的相机距离越远 |
| `labels` | 地名标注对象，默认关闭。见下方配置 |
| `surface.stars` | 星空背景开关，星空浮雕默认开启。可与 `surface.graticules` 分别控制 |
| `autoRotate`、`rotationSpeed`、`motion`、`pixelRatio` | 默认自转、速度 0.16、开启动画，像素比上限 1.75。关闭自转可保留呼吸和飞线动画 |
| `surface.backgroundColor`、`landColor`、`oceanColor` | 六位十六进制颜色。卫星影像自带海陆颜色 |
| `surface.dotSpacing`、`dotRadius`、`dotOpacity` | 仅点阵。间距、半径以球面角度表示，默认 1.55°、0.18°、0.75。点阵不参与数据统计和拾取 |
| `surface.atmosphere`、`atmosphereColor`、`atmosphereAltitude` | 球外大气开关、颜色、相对高度 |
| `surface.rimColor`、`rimIntensity`、`rimPower` | 球缘高光的颜色、强度和收束程度。强度为零可关闭 |
| `surface.ambientLight`、`directionalLight`、`bumpScale`、`graticules` | 环境光、方向光、地形明暗、经纬网。`bumpScale: 0` 跳过地形纹理加载 |
| `texture` | 仅 JS，卫星风格可传允许跨域的 HTTP(S) 等距圆柱投影影像 URL |

### 地名标注与星空浮雕

地名属于地球视图，独立于九种数据图层。六种球面都能使用标注。切换风格、暂停动效或关闭业务图层时，地名设置保持不变。它们不会加入 `getLayers()`、参与统计或拦截数据点击。

`atlas-stars` 用灰青浮雕陆地、深蓝海洋、细经纬网和星空表现地球。下面的视角适用于接近方形的画布，使用较窄的透视视角让欧亚大陆和澳大利亚同时入镜。`center.altitude` 仍以地球半径为单位。可直接用下列配置初始化一个只显示地名的地球，再按需添加数据图层。

```js
import Globe from 'globe.gl';
import * as three from 'three';
import { createGlobe, listGlobePlaces } from '@floracat/geo-data-viz/globe';

const earth = createGlobe(document.getElementById('earth'), {
  GlobeCtor: Globe, three, style: 'atlas-stars',
  fieldOfView: 5, center: { lat: 28, lng: 101, altitude: 24.65 },
  autoRotate: false,
  labels: {mode: 'cities', language: 'zh', highlight: '北京'}
});
await earth.surfaceReady;
```

需要调整时，按需调用下面的接口。最后一行会隐藏地名。

```js
const {cities, countries} = listGlobePlaces('zh');
earth.setLabels({mode: 'countries', highlight: '中国'});
earth.setLabels({
  mode: 'both', cities: ['北京', '东京', '新加坡', '悉尼'],
  countries: ['中国', '印度', '澳大利亚'], highlight: '北京'
});
console.log(earth.getLabels());
earth.setLabels({mode: 'none'});
```

| `labels` 参数 | 用法 |
| --- | --- |
| `mode` | `none`（默认）、`countries`、`cities`、`both`，依次表示关闭、仅国家、仅城市和同时显示 |
| `language` | `zh`（默认）或 `en`。切换语言时按同一位置显示译名 |
| `countries`、`cities` | 分别从内置名称中选取，接受中英文名称数组。传 `[]` 恢复该类的自动选择。`listGlobePlaces('zh')` 和 `listGlobePlaces('en')` 返回可用名单 |
| `highlight` | 传入一个名称，优先标注并高亮。传 `''` 取消。仍遵循显示模式、名单和可见半球限制 |
| `fontSize`、`maxCount` | 基础字号为 9–28 的整数，单位为 CSS 像素。显示上限为 1–64 的整数。省略时随画布及球体大小调整，放大后可显示更多地名 |
| `color`、`highlightColor` | 六位十六进制颜色。普通地名默认适配深浅底色，选中地名默认使用暖金色 |

`setLabels(patch)` 合并更新，`getLabels()` 返回当前设置的副本。标注先按高亮、指定名单与内置顺序排序，再剔除球背、画布外和相互遮挡的文字。国家名使用代表点，城市名带定位圈。代表点不表示首都。名单仅控制候选范围，无法保证所有名字同时可见。切换标注不会改变镜头，也不会绘制国界。

在 Skill 的 JSON 中，将 `labels`、`fieldOfView` 与 `style` 放在顶层。下面的配置可配合仓库中的 `examples/data/flights.json` 使用。生成的 HTML 左下角可切换地名模式。页面按屏幕自动调整起始距离。

```json
{
  "domain": "globe",
  "style": "atlas-stars",
  "fieldOfView": 5,
  "center": [28, 101, 2.1],
  "autoRotate": false,
  "labels": {"mode": "cities", "language": "zh", "highlight": "北京", "maxCount": 10},
  "title": "全球航空连接",
  "effect": "flight"
}
```

## 2. 选择图层

| 图层 | `effect` 与公开类 | 数据与编码 | 主要样式参数 |
| --- | --- | --- | --- |
| 散点图 | `points` · `PointsViz` | 一个点对应一个位置，可按指标映射发光强度 | `radius`、`intensity`、`strokeWidth`、`strokeColor`、`glow` |
| 气泡图 | `bubble` · `BubbleViz` | 按非负指标插值气泡面积，默认下界为 0 | `radius`、`duration`、`breathIntensity`、`pulse`、`glow` |
| 呼吸点 | `pulse` · `PulseViz` | 点芯表示位置和规模，光晕和扩散环提示关注 | `pulseRadius`、`rings`、`duration`、`breathIntensity` |
| 飞线图 | `flight` · `FlightViz` | 以有向起终点连接两地，支持流量线宽和流光 | `width`、`altitude` 或 `arcScale`、`trail`、`trailLength`、`trailWidth`、`trailColor`、`duration`、`trailGlow`、`lineOpacity`、`endpoints`、`endpointRadius`、`originRadius`、`originColor` |
| 热力柱 | `column` · `ColumnViz` | 每个点沿球面法线升起一根柱，柱高表示单点指标 | `radius`、`height`、`sides`、`altitude`、`tipRadius`、`glow`、`riseDuration`、`riseDelay` |
| 热力图 | `heatmap` · `HeatmapViz` | 贴地显示球面高斯核密度 | `bandwidth`、`intensity`、`altitude`、`colors` |
| 三维起伏热力图 | `heat-surface` · `HeatSurfaceViz` | 连续热区按相对热度隆起，可调整峰形 | 热力图参数及 `height`、`heightScale`、`threshold`、`sharpness`、`riseDuration`、`riseDelay` |
| 蜂窝热力柱 | `hexagon` · `HexagonViz` | 按 H3 单元聚合，每个非空单元用一根柱表示统计值 | `resolution`、`aggregation`、`gap`、`height`、`strokeColor`、`sideColor`、`riseDuration`、`riseDelay` |
| 区域设色 | `choropleth` · `ChoroplethViz` | 按 Polygon 或 MultiPolygon 的非负区域指标设色。默认对数色阶，区分缺失值和零 | `missingColor`、`height`、`strokeColor`、`sideColor` |

**字段和统计口径**

- 先按[数据契约](data-contract.md)确认 WGS84。GeoJSON FeatureCollection 要声明 `metadata.dataCrs`，JS 也接受已核实的 Feature 数组。`valueField`、`labelField` 指向 properties 中的字段。省略数值字段时优先用 `__viz.value`、`value`，区域还识别 `population`。以震级为指标时显式指定 `valueField: 'mag'`。
- 飞线输入为 `[{id,source:[lng,lat],target:[lng,lat],category,value}]`。也接受 `{origin:{position},routes:[...]}` 与 `airport.position`。ID 可省略，显式 ID 必须唯一。`valueField` 读取每条记录的非负流量。设定区间线宽时每条路线都要有权重。弧高、方向动画和速度只表示视觉效果。
- 热力图和三维起伏热力图默认按记录计数。指定 `valueField` 后按值加权，也可用 `weight: 'value'` 读取默认指标。权重需非负。两者共用球面高斯核密度计算，`bandwidth` 默认 3.4°。两张图仅在数据、筛选、带宽、权重和色阶一致时可按相同口径解读。拾取值是本层相对热度。
- 热力柱适合比较逐点指标。设置较小的 `radius` 并开启 `glow` 可以突出少量事件，`tipRadius` 控制顶端光点。
- 蜂窝热力柱适合比较单元统计值。`resolution` 取 0–15，默认 2。`aggregation` 支持 `count`、`sum`、`mean`、`min`、`max`。计数时省略 `valueField`。`gap` 控制单元间距比例。拾取返回单元 ID、中心、统计值和记录数。H3 在部分位置会出现五边形。

### 三维起伏热力图的峰形与颜色

默认高度按相对热度线性变化。相邻点会共同形成峰，峰顶可能位于观测点之间。绘制其中一个位置的精确数值时请选择热力柱。

下面使用初始化示例中的 `cities` 和 `globe`。先用 `bandwidth` 选定热区范围，再单独调节高度和色带。人口、订单量等非负权重用 `valueField` 绑定。若每个点代表一次事件，省略 `valueField` 并选用 `weight: 'count'`。

```js
lights.setVisible(false);
const peaks = globe.addLayer({
  id: 'city-density', effect: 'heat-surface', data: cities, valueField: 'weight',
  style: {
    bandwidth: 1.55, height: 0.2, heightScale: 'sqrt', threshold: 0.045, sharpness: 1.65,
    scale: 'sqrt', intensity: 1.16, opacity: 0.95, pickable: true,
    colors: ['#0b1b64', '#2358ff', '#0ddafa', '#ffed51', '#ff972a', '#fa142b']
  },
  onPick: ({ lat, lng, value }) => console.log(lat, lng, value)
});
peaks.setStyle({ sharpness: 2, height: 0.22 });
```

| 参数 | 用法 |
| --- | --- |
| `bandwidth` | 三维起伏热力图取 0.9°–45°。贴地热力图取 1.5°–45°。增大时邻近热点更容易连成片，减小时能分辨更近的峰 |
| `height`、`altitude` | 峰高上限为地球半径的 0.001–2 倍，取单值，默认 0.12。`altitude` 抬升整张热面，默认 0.002 |
| `threshold` | 按原始相对热度取 0–0.95，默认 0。低于该值的热区仍有颜色，保持贴地 |
| `heightScale` | 取 `linear`、`sqrt` 或 `log`，默认 `linear`。一个峰特别突出时可用 `log` 抬高其余峰 |
| `sharpness` | 取 1–6，默认 1。数值越大，坡面越窄。设为 2 可让峰顶更尖。改变峰形不会改变热度读数 |
| `scale`、`intensity`、`colors` | 分别调节颜色映射、色带强度和由低至高的颜色。单独改变这些参数会保留峰高 |
| `pickable` | 默认关闭。开启后返回交点的经纬度与 0–1 的相对热度。全零权重不显示热区 |

### 蜂窝热力柱

JS 初始化时先导入 `import * as h3 from 'h3-js'`，将 `h3` 传给 `createGlobe`。以下示例以每个单元内的指标总和决定柱高和颜色。最后一行演示切换到均值。生成独立 HTML 时会按需加载 H3。

```js
const cells = globe.addLayer({
  effect: 'hexagon', data: cities, valueField: 'weight',
  style: {
    resolution: 2, aggregation: 'sum', height: [0.012, 0.16],
    gap: 0.06, strokeColor: '#bcf1ff', riseDuration: 1500
  },
  onPick: ({ id, count, value }) => console.log(id, count, value)
});
cells.setStyle({ aggregation: 'mean' });
```

### 循环动效与首次抬升

| 效果 | 默认表现 | 图层 `style` 参数 |
| --- | --- | --- |
| `bubble` | 高光缓慢移动，外缘随亮度起伏。气泡面积始终对应同一个值 | `duration: 3100`、`breathIntensity: 0.78` |
| `pulse` | 点芯明暗交替，光晕和两道波纹依次向外扩散 | `duration: 2200`、`breathIntensity: 0.88`、`rings: 2`、`pulseRadius: 16` |
| `column` | 底部固定，柱顶和顶端光点沿球面法线升至目标高度 | `riseDuration: 1500`、`riseDelay: 0` |
| `hexagon` | 蜂窝柱和顶面描边一同升高，拾取值始终对应整个单元 | `riseDuration: 1500`、`riseDelay: 0` |
| `heat-surface` | 先铺开热区，再按相对热度抬升。色带和热度读数保持稳定 | `riseDuration: 1500`、`riseDelay: 0` |

- 时间单位为毫秒。`duration` 是循环周期，范围 100–120000。`breathIntensity` 取 0–1，设为 0 关闭明暗起伏。扩散环由 `pulse` 独立开关。各点错开相位，坐标和点击范围保持稳定。
- `riseDelay` 和 `riseDuration` 各取 0–120000。底图就绪且图层首次可见后开始计时。`riseDuration: 0` 会跳过等待，直接显示完整高度。完成后再更新数据、改样式、隐藏或显示图层都不会重播。贴地热力 `heatmap` 始终贴合球面。
- `autoRotate: false` 只关闭自转。关闭整球或单层动画用相应层级的 `motion: false`。`globe.pause()` 和 `layer.pause()` 暂停进度，`play()` 从原处继续。`globe.pause({ finishRise: true })` 可直接完成所有抬升。生成的 HTML 会响应系统的“减少动态效果”设置并展示最终高度。

下面两种写法任选其一，沿用初始化示例中的 `cities` 和 `globe`。

```js
globe.addLayer({
  effect: 'bubble', data: cities, valueField: 'weight',
  style: { duration: 3000, breathIntensity: 0.92 }
});
```

```js
globe.addLayer({
  effect: 'heat-surface', data: cities, valueField: 'weight',
  style: { height: 0.16, riseDelay: 120, riseDuration: 1620 }
});
```

## 3. 自定义参数和更新

- 图层通用参数有 `id`、`visible`、`motion`、`unit`。同一地球上的 ID 必须唯一，默认使用效果名。同类图层可用不同 ID 多次添加。
- `style.color` 为单色，`style.colors` 为含 1–16 个 `#RRGGBB` 的色带，二选一。`opacity` 为 0–1。`pickable` 控制拾取，热力层默认关闭，避免挡住其他数据。
- `style.scale` 可选 `linear`、`sqrt`、`log`。后两种要求非负数。非热力图层可用 `minValue`、`maxValue` 固定数值范围。`filter: {min,max}` 在绘制前按原始数值筛选，范围包含端点，不适用于 H3 和计数热力。
- 点半径、点亮度、热力柱的半径与高度、蜂窝热力柱和区域高度、飞线宽度可给常量或 `[低值对应样式, 高值对应样式]`。点芯、描边、光晕、脉冲、柱顶光点半径、飞线宽度和端点半径以 CSS 像素计。热力柱的半径用角度。高度用地球半径的比例。动画周期 `duration` 用毫秒。
- 点类支持 `pulse` 开关。`rings` 取 1–6。飞线的 `trailLength` 是弧长比例，`trailWidth` 是线宽倍数。`trailGlow` 控制尾迹的柔光范围，`lineOpacity` 单独设置流光下的底线透明度。`glow` 可用于点类、飞线端点和热力柱的顶端。`glowColor` 默认跟随点色，`falloff` 越大光晕收束越快。`blend` 支持 `normal`、`additive`。
- JS 可传取值函数覆盖对应映射。点类支持 `getColor`、`getRadius`、`getIntensity`，飞线支持 `getColor`、`getWidth`，热力柱支持 `getColor`、`getRadius`、`getHeight`，蜂窝热力柱与区域支持 `getColor`、`getHeight`。参数依次为规范化记录、筛选后的索引、原始 Feature 或 OD 行。蜂窝热力柱传聚合记录，第三项为空。取值函数返回单个合法样式值。JSON 只接受声明式配置。详见[共用参数规则](../src/globe/options.json)。

```js
// 可直接接在初始化示例后
await globe.setStyle('dots', { dotSpacing: 2.1, dotOpacity: 0.55 });
lights.setStyle({ glowRadius: 12, pulse: true, rings: 2 });
const flows = globe.addLayer({
  id: 'routes', effect: 'flight', valueField: 'flow',
  data: [
    { id: 'ab', source: [121.47, 31.23], target: [103.82, 1.35], flow: 64 },
    { id: 'ac', source: [121.47, 31.23], target: [139.69, 35.69], flow: 25 }
  ],
  style: { colors: ['#ffbb86', '#78baff'], width: [0.65, 2.4],
    arcScale: 0.35, trailLength: 0.16, trailColor: '#ffffff', duration: 2600 }
});
flows.setVisible(false);
globe.setLayerVisibility('routes', true);
```

| 操作 | 接口 |
| --- | --- |
| 管理球面 | `await globe.surfaceReady`、`await globe.setStyle(name, surface, texture)`、`globe.getStyle()` |
| 管理地名 | `globe.setLabels(patch)`、`globe.getLabels()`。用模块导出的 `listGlobePlaces(language)` 查询可选名称 |
| 管理图层 | `addLayer(spec)`、`getLayer(id)`、`getLayers()`、`setData(id, data)`、`setLayerStyle(id, patch)`、`setLayerVisibility(id, visible)`、`removeLayer(id)` |
| 直接操作图层 | `setData(data)`、`setStyle(patch)`、`setVisible(visible)`、`pause()`、`play()`、`inspect()`、`destroy()` |
| 交互 | `onPick(row, event, layer)` 返回对应图层的记录。地球支持 `pause()`、`play()`、`setAutoRotate(enabled, speed)`、`resetView(duration)`，退出时调用 `destroy()` |
| 双球对照 | 导出的 `const unlink = syncGlobeCameras(left, right)` 同步两个实例的镜头，调用 `unlink()` 解除。两侧数据独立。做年度散点比较时固定指标单位、色带、半径、亮度和上下界 |

## 4. 用 Skill 或命令行生成

把球面样式放在顶层 `style`。单层效果的样式用 `layerStyle`，例如 `{"domain":"globe","style":"satellite-dark","effect":"points","valueField":"weight","layerStyle":{"glow":true,"blend":"additive"}}`。多层时把效果放入 `layers`，每层各自指定 `style`。以下配置使用带有 `mag` 字段的 WGS84 地震点。

```json
{
  "domain": "globe",
  "style": "atlas-dark",
  "center": [13, 157, 1.85],
  "title": "全球地震事件",
  "layers": [
    {"id":"density","effect":"heatmap","weight":"count","style":{"bandwidth":1.75}},
    {"id":"major","effect":"column","valueField":"mag","filter":{"min":6},
     "style":{"glow":true,"radius":0.24,"tipRadius":2.25,"color":"#ffbb88","height":[0.04,0.19]}}
  ]
}
```

保存配置至 `WORK/spec.json`，将数据放在 `WORK/events.geojson`，在仓库或已安装 Skill 的根目录运行以下命令。

```bash
python3 scripts/build_visual_html.py WORK/events.geojson --spec WORK/spec.json --out WORK/events.html
```

不同图层使用各自的数据时，输入文件可写成 `{"sources":{"cities":...,"routes":...}}`，各层用 `source` 引用名称。图层只嵌入展示所需字段和通过筛选的记录。热力图和蜂窝热力柱仍会嵌入点坐标与权重，涉及敏感位置时要在生成前做空间聚合或脱敏。已有输出需显式传 `--overwrite`。HTML 支持多层切换、旋转、缩放、复位和减少动态效果偏好。打开 HTML 需要支持 WebGL2 和 import map 的浏览器，联网加载 esm.sh、jsDelivr 上的依赖和选定纹理。

[地名表](../src/globe/places.json) 从 Natural Earth [1:10m 人口聚居地](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-populated-places/)和 [1:110m 国家标注点](https://www.naturalearthdata.com/downloads/110m-cultural-vectors/110m-admin-0-countries/)中选取，包含 150 座城市和 138 个国家的中英文名称。为球面显示调整了部分名称、代表点和标注顺序。这是一份精选名单，不表示人口排名。

点阵和图集使用 [Natural Earth 公共领域陆地轮廓](https://www.naturalearthdata.com/about/terms-of-use/)，由 [world-atlas](https://github.com/topojson/world-atlas) 的 1:110m 陆地数据转换得到，不含国界。自然色和地形纹理来自 [three-globe](https://github.com/vasturiano/three-globe/tree/master/example/img)。发布前应核对数据与纹理来源，并检查另一半球、交互拾取、窄屏可见性及目标设备帧率。
