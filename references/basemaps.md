# 矢量、影像与地形底图

底图配置属于**地图数据可视化**的背景能力，独立于散点、热力、线和区域等 16 个数据组件。选择依据是用户要观察的上下文；不因更换背景改变指标、聚合、色阶或原始几何。默认仍为 MapLibre + OpenFreeMap 矢量地图，只有用户要求或地貌是本次解释的关键因素时才加入影像/地形。

## 初始化风格

MapLibre 和 Mapbox 提供以下 8 种 `basemap.style`。初始化时只需传风格名。`satellite` 自动选择 `type: "imagery"`，其余预设使用 `type: "vector"`。

| 风格 | 参数 | 适用场景 |
| --- | --- | --- |
| 深色 | `dark` | 低亮环境或高对比的彩色数据 |
| 浅色 | `light` | 日常浏览和统计分析 |
| 极简 | `minimal` | 暖白陆地、灰蓝水面、弱化道路，突出密集散点和区域设色 |
| 科技蓝 | `tech-blue` | 深蓝陆地、暗水面、冷色主路，搭配热力与流动线 |
| 黑金 | `black-gold` | 炭黑背景和暖金线条，适合重点站点和立体指标 |
| 纯色 | `solid` | 不请求底图瓦片，只显示背景与数据。`backgroundColor` 可指定 `#RRGGBB` |
| 卫星图 | `satellite` | 卫星合成影像，适合观察地貌、海岸线和城市空间背景 |
| 点阵图 | `dots` | 四种陆地点阵预设，可单独设置点形、大小、间距和渐变，适合叠加飞线、呼吸点或高亮散点 |

```js
import { createProviderMap, createViz } from './src/map/index.mjs';

const view = await createProviderMap(host, { data, basemap: { style: 'minimal' } });
const layer = createViz(view.map, {
  effect: 'points', data, theme: 'light',
  spec: { colorBy: 'category', pointShape: 'diamond', pointRadius: 5 }
});
await layer.ready;
// 页面卸载时依次调用 layer.destroy() 和 view.destroy()
```

生成 HTML 时可传 `"basemap":{"style":"solid","backgroundColor":"#101828"}`。未指定风格时，普通地图随深浅主题切换。显式设置风格时，切换面板主题保留该底图。默认面板在 `minimal` 和 `light` 下使用浅色，在其他预设下使用深色，调用方可显式覆盖 `theme`。

若要手动设置 `styleUrl`、`imagery` 或 `terrain`，请省略 `style`。指定预设时可以省略 `type`，显式传入时必须和预设匹配。纯色免底图瓦片，但 SDK、业务标注字体或补充渲染库仍可能联网。其他图商使用自己的底图。

### 卫星图

```js
const view = await createProviderMap(host, { data, basemap: { style: 'satellite' } });
```

- **MapLibre 卫星图**通过 [EOX WMTS](https://cloudless.eox.at/documentation/usage) 请求 Web Mercator 影像，图层为 `s2cloudless_3857`，瓦片顺序为 `{z}/{y}/{x}`。该预设使用 **2016 年** Sentinel‑2 合成影像，最大原生请求级别为 14。继续放大只会放大已有图像。默认轻微降低亮度和饱和度，避免背景抢占数据颜色。需要核对近年的建设或环境变化时，请指定符合观测年份的影像源。
- **来源与署名**见 [EOX 使用说明](https://cloudless.eox.at/documentation/faq) 和 [2016 图层元数据](https://tiles.maps.eox.at/wmts/1.0.0/WMTSCapabilities.xml)。该图层使用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)，公共服务适用合理流量限制。保留地图上的来源、年份与许可，导出静态图和视频时也要显示署名。不同年份的许可条件有差异。
- **Mapbox 卫星图**加载 [Mapbox Satellite](https://docs.mapbox.com/map-styles/reference/satellite/) 的 `mapbox://styles/mapbox/satellite-v9`，生成时需明确授权的浏览器 Token。原有的 `type: "imagery"` 路径仍可使用带路网的卫星样式。

### 点阵图

`basemap.style` 设为 `dots` 后，在 `basemap.dots` 中选择预设和覆盖参数。MapLibre 使用 OpenFreeMap 的水域轮廓，Mapbox 使用 Mapbox Streets v8。引擎只在点中心位于陆地时绘制整个点，海岸边也能保留完整形状。底图点不参与拾取、聚合、筛选或统计。

| `preset` | 外观 | `shape` | `size` / `spacing`（px） | `layout` |
| --- | --- | --- | --- | --- |
| `pixel` | 蓝底浅蓝方点 | `square` | 3 / 5 | `grid` |
| `white` | 亮蓝底白色圆点 | `circle` | 5.4 / 7 | `grid` |
| `glow` | 深色底、蓝紫渐变和微光 | `circle` | 2.6 / 6 | `staggered` |
| `classic`（默认） | 深蓝海陆双色、浅蓝圆点 | `circle` | 2.1 / 8 | `staggered` |

```js
import { createProviderMap } from './src/map/index.mjs';

const view = await createProviderMap(host, {
  data,
  basemap: {
    style: 'dots',
    dots: { preset: 'glow', shape: 'diamond', size: 3.5, spacing: 7 }
  }
});

view.setDots({ size: 4 });          // 只改大小，保留菱形、配色和间距
view.setDots({ preset: 'white' });  // 切换为整套蓝底白点参数
```

在 HTML 生成器的页面配置中也可传 `"basemap": { "style": "dots", "dots": { "preset": "pixel", "size": 4, "spacing": 8 } }`。`dots` 只用于点阵底图，数据散点仍用图层自己的 `pointShape` 与 `pointRadius`。

| 参数 | 取值与效果 |
| --- | --- |
| `shape` | `circle` 圆形、`square` 方形、`diamond` 菱形、`hexagon` 六边形 |
| `size` | 1–32 CSS px，可用小数。圆形取直径，其他形状取水平宽度 |
| `spacing` | 2–64 CSS px 的整数，表示同行点的中心间距和相邻行距。显式设置时须 ≥ `size`。只调大点宽且超过原间距时，间距自动增至点宽的 1.5 倍并向上取整 |
| `layout` | `grid` 对齐，`staggered` 相邻行错开半个间距 |
| `color` | 单个 `#RRGGBB`，或 2–8 个这样的颜色组成的数组，按从左到右的顺序渐变 |
| `backgroundColor` / `landColor` | 水面与陆地衬底色，均为 `#RRGGBB`。初始化时只设 `dots.backgroundColor` 可使海陆同色 |
| `opacity` / `glow` | 不透明度与微光强度，范围均为 0–1。微光需要浏览器支持 Canvas 2D 滤镜 |

`createProviderMap` 和 HTML 生成器自动安装点阵。点阵地图的 `view.setDots(options)` 在原视角下更新底图，不重建数据图层。省略 `preset` 时只调整传入的参数，传入 `preset` 时先恢复该预设再应用其余参数。原生 GL 接入时配合下方的 `createMapStyle` 和 `applyBasemap` 使用，在 `await background.ready` 后调用 `background.setDots(options)`。

## 类型与资源

| `type` | 地图表达 | 必需资源 |
| --- | --- | --- |
| `vector` | 七种矢量预设或自定义样式 | MapLibre 默认 OpenFreeMap；Mapbox 使用已授权样式。可显式传 `styleUrl`。 |
| `imagery` | 卫星/航空影像背景，可保留底图标签 | 直接使用 `satellite` 预设，或指定带署名的 raster TileJSON、HTTPS Web Mercator XYZ 瓦片、已授权的 Mapbox 或 MapTiler 影像样式。 |
| `terrain` | DEM 驱动的真实地形，可选阴影及影像纹理 | raster-dem RGB 高程源与正确编码；`imagery` 可叠加。Mapbox 使用官方支持的 Terrain-DEM。 |

OpenFreeMap 默认样式不自带卫星影像或高程；MapLibre 是渲染引擎，不会自动提供这些资源。影像覆盖、采集年份、分辨率与 DEM 编码须根据实际来源确认。`exaggeration` 是地形视觉夸张倍数，指标组件的 `heightScale` 仍单独定义，两者不能混用。

## 配置结构

`build_visual_html.py` 将它放在页面 spec 顶层的 `basemap` 中；不要放进各组件的视觉 `spec`，也不要填写在 `alternatives` 中。例如，页面 `spec.json`：

```json
{
  "title": "用户提供的山地路线",
  "effect": "line",
  "lineWidth": 3,
  "theme": "light",
  "basemap": {
    "type": "terrain",
    "terrain": {
      "url": "https://your-authorized-host.example/terrain.json",
      "encoding": "terrarium",
      "tileSize": 256,
      "attribution": "高程资源的实际署名",
      "exaggeration": 1.5
    },
    "showHillshade": true
  }
}
```

以上 URL 是结构示意，需替换为本任务实际可用且授权的资源。MapLibre 的影像配置示意：

```json
{
  "type": "imagery",
  "imagery": {
    "tiles": ["https://your-authorized-host.example/imagery/{z}/{x}/{y}.jpg"],
    "tileSize": 256,
    "attribution": "影像资源的实际署名",
    "maxzoom": 18
  }
}
```

明确需要免 Key 地形时，可以使用 MapLibre 官方示例采用的公共 Mapterhorn DEM；这是独立高程来源，不是 OpenFreeMap 自带地形：

```json
{
  "type": "terrain",
  "terrain": {
    "url": "https://tiles.mapterhorn.com/tilejson.json",
    "encoding": "terrarium",
    "tileSize": 512,
    "attribution": "<a href=\"https://mapterhorn.com/attribution\">© Mapterhorn</a>",
    "exaggeration": 1.5
  },
  "showHillshade": true
}
```

[Mapterhorn](https://mapterhorn.com/) 提供公共全球高程瓦片，各地分辨率与来源许可不同，保留其[来源署名](https://mapterhorn.com/attribution/)。公共端点仍需联网且不等于可用性保证。免 Key 区域影像可按 [NASA GIBS 官方 MapLibre 示例](https://github.com/nasa-gibs/gibs-web-examples)选明确日期和 EPSG:3857 产品；其低分辨率背景适合区域镜头，不能称作城市级高清卫星图，具体瓦片地址需核对产品矩阵及缩放范围。

已授权 MapTiler 浏览器 Key 时，MapLibre/MapTiler 可直接使用其明确的官方影像样式，不必手抄样式内的瓦片：

```json
{
  "type": "imagery",
  "styleUrl": "https://api.maptiler.com/maps/satellite/style.json?key=YOUR_AUTHORIZED_BROWSER_KEY"
}
```

此处仅识别官方 satellite 样式；其他任意 style URL 不能自动宣称为影像，仍需明确 `imagery` 源。Key 在本地生成时使用，分享前移除，源样式自带的地图署名保留。

| 参数 | 约束与默认行为 |
| --- | --- |
| `type` | `vector`（默认）／`imagery`／`terrain`。vector 不接收 imagery/terrain 参数；影像＋高程使用 terrain。 |
| `styleUrl` | HTTPS 样式 URL；Mapbox 可用合法 `mapbox://styles/...`。MapLibre 缺省 Dark/Positron；Mapbox 按类型选 dark/light、satellite-streets 或 outdoors；MapTiler 必须明确授权样式。 |
| `imagery.url` / `imagery.tiles` | 二选一：HTTPS TileJSON 或 1–8 个 HTTPS XYZ 模板，每个模板有 `{z}/{x}/{y}`。 |
| `terrain.url` / `terrain.tiles` | 二选一：RGB DEM TileJSON/XYZ；Mapbox 当前限定 `mapbox://mapbox.mapbox-terrain-dem-v1`。MapLibre/MapTiler 须显式提供资源。 |
| `tileSize` | 与源相符的 256／512／514，默认 256。不能把普通影像当 DEM。 |
| `attribution` | 每个影像/DEM 源必填。支持纯文本及安全 HTTPS 链接；保留其要求的可见地图署名。 |
| `minzoom` / `maxzoom` | 可选 0–24 整数，min 不大于 max，遵循源覆盖。 |
| `terrain.encoding` | `mapbox`（默认）或 `terrarium`；须匹配源编码，Mapbox 仅支持本项目限定的官方 DEM。 |
| `terrain.exaggeration` | 默认 1.5，有限数 `(0,10]`。它不改变数据指标或统计结果。 |
| `showHillshade` | 可选布尔，仅 terrain 有效，默认 false。阴影源与地形源分开登记。 |

资源 URL 不接受账号密码、fragment 或非 HTTPS；不扫描其他项目或历史凭据。Key 缺失或配额失败不能当成图商没有该能力。输出中包含授权浏览器 Token 的页面仅作本地作品，分享前清理。

## 接入入口与生命周期

统一可视化入口沿用原命令：

```bash
python3 "SKILL_DIR/scripts/build_visual_html.py" "WORK/normalized.geojson" \
  --spec "WORK/spec.json" --out "WORK/map.html"
```

飞线等内部生成器以及旅游、故事生成器可使用 `--basemap WORK/basemap.json`；这是上述底图对象的独立 JSON，不是完整页面 spec。镜头叙事使用运行配置中的底图，见[场景组件](scene-narrative.md)。

已有地图 SDK 时，可直接从公开入口构造底图。

```js
import { normalizeBasemap, createMapStyle, applyBasemap } from './src/map/index.mjs';
const config = normalizeBasemap(userBasemap, {provider: 'maplibre', theme: 'light'});
const map = new maplibregl.Map({container: host, style: createMapStyle(config)});
const background = applyBasemap(map, config, {provider: 'maplibre'});
await background.ready;
// 再按已选组件添加用户数据；截图/视频仍需等待实际瓦片。
```

`applyBasemap` 返回 `{config,ready,inspect(),destroy()}`，点阵图另有 `setDots()`。它负责登记点阵、额外的影像与高程资源，在样式重载时恢复。卫星预设由 GL 样式直接加载，无需重复添加影像图层。`ready` 只确认资源登记，不表示瓦片/DEM 已下载。主题切换保留原有影像/DEM，不用 CSS 反色改变影像；页面 UI 与数据颜色可以深浅切换。卸载时先销毁数据组件和底图控制器，再移除地图。

## 验证范围

检查真实影像与 DEM 可见、署名保留、已知点位正确；倾斜和缩放后检查数据贴地、遮挡、标签可读性。原生 GL 点线面可由地图地形渲染，仍需按具体图层验收。deck.gl 发光加法散点和飞线当前没有额外采样 DEM 或使用地形扩展，**不保证山地端点自动贴地**；需要贴地时优先原生数据层，或按明确需求实现并验证补充层的地形适配。全球或极区需核对投影，当前 MapLibre/MapTiler 地形实现限定 Mercator；地形上的统计柱仍是指标，不称真实楼高。

视频采帧需等实际地图绘制结束，底图初始化/源登记成功不等于渲染完成。验收状态记录具体源与配置，缺授权资源时标注待运行验证。[验证边界](verification.md)。

官方依据：[MapLibre raster 源示例](https://maplibre.org/maplibre-gl-js/docs/examples/add-a-raster-tile-source/)、[MapLibre 3D terrain](https://maplibre.org/maplibre-gl-js/docs/examples/3d-terrain/)、[Mapbox terrain](https://docs.mapbox.com/mapbox-gl-js/example/add-terrain/)、[MapTiler 影像](https://docs.maptiler.com/sdk-js/examples/satellite-map/)。

底图控制器可通过 `applyBasemap(map, config, {timeoutMs})` 设置初始化等待时长（默认 20000，范围 1000–300000 毫秒）；叙事目标沿用运行配置 `timeout`，不会在地图资源未加载完成时继续截图。
