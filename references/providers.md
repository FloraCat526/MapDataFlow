# 跨地图接入与兼容性

## 地图 HTML 支持范围

[能力清单](../src/providers/capabilities.json)记录当前仓库可以生成的组合。按 `domain`、`provider`、`effect` 和输出形式查找，再核对底图、热力权重及授权要求。下表中的数量只统计地图 HTML 的效果标识。真实商业底图仍需使用本次授权和目标环境验收。

六种图商均支持 `points`、`bubble`、`line` 和 `fill`。`points` 的三种配色使用 `colorBy` 参数。各图商能生成的完整效果列表可通过 `getCapabilities()` 查询。

| 图商参数 | 效果数 | 额外能力 | 底图与授权 |
| --- | ---: | --- | --- |
| `maplibre` | 16 | [全部地图组件](map-components.md) | 8 种预设，矢量和卫星预设均免 Key。点阵图使用 OpenFreeMap，卫星图使用 EOxCloudless 2016 |
| `mapbox` | 16 | 全部地图组件 | 8 种预设，另可配置影像或地形。卫星图需要已授权的浏览器 `token` |
| `amap` | 5 | Loca 计数热力 | 矢量，使用 `key` 与 `region` |
| `baidu` | 5 | MapVGL 计数热力 | 矢量，使用 `key` 与 `region` |
| `google` | 4 | 基础四项 | 矢量，使用 `key` |
| `tencent` | 4 | 基础四项 | 矢量，使用 `key` 与 `region` |

MapLibre 和 Mapbox 支持 `weight: "count"` 及 `weight: "value"`。高德和百度的热力图仅接受 `weight: "count"`。用户需要按人口、金额等数值加权时须保留原指标，不能改为统计记录数。详见[生成命令与状态](generation.md#统一-html-入口)。

### 图商选择与授权

- 未指定图商，也没有为本次任务显式传入图商配置时，使用 MapLibre + OpenFreeMap。生成器不会扫描历史项目、凭据目录或其他环境变量。
- `--provider`、页面 `spec.provider` 和配置文件中的 `provider` 必须一致。冲突时先核对用户选择。缺少凭据、效果或资源时保留图商，报告缺项。
- 通过 `--config FILE` 显式传入单个命名配置，如 `{"amap":{"region":"mainland"}}`，即选择该服务。文件包含多个图商配置时需明确指定其中一个。命名配置和顶层参数不能混用，顶层可保留 `provider` 作为选择器。
- 直接配置也可写成 `{"provider":"amap","region":"mainland"}`。浏览器凭据可放在相应配置内，或通过 `--token-env NAME` 只读取一个获授权的环境变量。两种来源不能同时提供。Mapbox 使用 `token`。使用环境变量时仍需通过命令行、请求或配置明确图商。
- 高德可按授权要求提供 HTTPS `serviceHost`，服务端密钥留在代理服务。海外显示开关 `showOversea` 是布尔值，独立于坐标地域和实际海外底图权限。生成时传入的浏览器凭据会写入 HTML，分享前请重新生成不含凭据的版本。

### 坐标与页面参数

地图要素集必须提供已核实的 `metadata.dataCrs: "wgs84"`。若来源声明冲突、`status` 为 `needs_crs` 或 `source.crsResolution.action` 为 `unresolved`，先按[数据契约](data-contract.md)解决。不要只改坐标系标签。已核实的飞线起终点可沿用 OD 数组格式。

高德、百度和腾讯要求按实际地域与 SDK 契约选择 `region`。`mainland` 下高德和腾讯派生 GCJ-02 显示副本，百度派生 BD-09 副本。`overseas` 保留 WGS84。混合地域数据先拆分，无法确认时等待补充。`src/providers/coordinates.mjs` 提供本地近似转换，矩形范围只能用于排除，不能据此认定某个点应转换。MapLibre、Mapbox 和 Google 直接使用 WGS84。

高德、百度、Google 和腾讯的地图 HTML 支持单个效果，底图可省略或写为 `{"type":"vector"}`。在页面 spec 指定 `title`、`description` 和 `effect`，按数据补充 `unit`、`sourceLabel`、`detailFields`、`theme`、`locale`。点线面支持 `colorBy`、`color`、`colorScale`、`missingColor` 和 `opacity`。散点可配 `pointRadius`、`sizeBy` 和 `minRadius`。气泡可配 `maxRadius` 和 `sizeMode`。线可配 `lineWidth`、`widthBy`、`minLineWidth`、`widthMaxValue` 和 `missingLineWidth`。面板主题与各家底图风格分别生效。请确认纬度在 ±85.051129° 内。GL 主题切换、`alternatives`、自定义 GL 样式、卫星影像和地形不适用于这四个模板。

## 共用实现与切换约定

采用“原始数据及 CRS → 规范化业务要素/统一统计 → 目标地图坐标副本 → 当前图商原生数据层或官方可视化扩展”。共用数据、指标、图例和筛选状态；优先创建对应 SDK 数据层，确认图商不支持目标效果后允许接入适配该地图的补充渲染器。完整边界见 [渲染归属](provider-rendering.md)。

- 保存 sourceCrs，不能从数值猜测 WGS84/GCJ02/BD09；不得覆盖原坐标。Google 与腾讯 LatLng 构造器纬度在前，其余按各自契约传入。
- 按地理 bounds 恢复范围，各家 zoom 不直接等价。样式及俯仰按所选原生层支持情况配置，不能为了共用屏幕层一律锁死为零俯仰。
- 新 SDK 和对应数据层就绪后替换旧实例；先清理旧图层、事件与动画，再销毁地图。迟到 loader 或数据请求不得重新挂载旧图层。
- 单页 SDK 全局配置可能不能重绑定 Key；同厂商切配置按契约用重载/隔离 iframe。不能靠删除 script 假装 SDK 已卸载。
- 保留厂商版权、logo 与审图号；3D、地形、遮挡按实际图层能力验收，不声称各家相同。

## 浏览器 SDK 与原生接入

从 `src/map/index.mjs` 调用 `createProviderMap(host, options)` 即可加载 MapLibre、Mapbox、高德、百度、Google 或腾讯的 SDK 并创建二维地图。已有地图实例可直接使用 `createViz`。高德、百度、Google 和腾讯通过 `src/map/layers/native.mjs` 挂载原生图层或官方扩展。切换图商时重建相应地图实例。

- `options` 包含 `provider`、`config`、`region`、`data`、`camera`、`theme` 和 `effect`。省略 `provider` 时使用 MapLibre。Mapbox 的浏览器令牌放入 `config.token`，其余商业服务的浏览器密钥放入 `config.key`。高德、百度和腾讯需要声明 `region` 为 `mainland` 或 `overseas`。
- 传入 `data` 时使用已确认 WGS84 的规范化 GeoJSON。句柄的 `projected` 为显示坐标副本。`camera`、`getView()` 和 `setView({center, zoom})` 中的 `center`，以及 `project([lng, lat])` 的输入，均使用句柄标明的 `dataCrs`。`project` 返回像素坐标 `{x, y}`。
- `onChange(fn)` 返回取消监听函数。可以调用 `resize()` 适配容器大小，卸载图层后调用 `destroy()`。挂载原生图层时，`createViz` 的选项顶层传入 `provider`、`SDK`、所需 `region` 与原始 `data`，视觉参数放入 `spec`。

| 提供商 | 本仓库地图页面的绘制路径 | 生命周期与参考 |
| --- | --- | --- |
| MapLibre + OpenFreeMap | GeoJSON 数据源和原生样式层，飞线与加法散点按需使用 deck.gl | 移除图层、源及事件后销毁地图。见[免 Key 能力](capabilities/maplibre.md) |
| Mapbox | Mapbox GL JS 数据源及样式层 | 按 SDK 契约处理聚合和事件。见[图层实现](gl-layers.md) |
| 高德 | JSAPI 2.0 点线面覆盖物，计数热力使用 Loca | 先销毁图层，再销毁地图 |
| 百度 | JSAPI 4.0 的 BMapGL 兼容入口，计数热力使用 MapVGL | 创建地图前确定兼容模式，先销毁覆盖物或扩展视图 |
| Google | Maps JavaScript API 的 Data 图层 | 解除图层、事件和地图绑定 |
| 腾讯 | TMap 的 MultiMarker、MultiPolyline、MultiPolygon | 先移除数据层和事件，再销毁地图 |

地图底图可按[影像/地形配置](basemaps.md)为 MapLibre/Mapbox 加载 raster 与 DEM；默认 OpenFreeMap 是矢量背景。场景叙事另提供[MapTiler SDK](capabilities/maptiler.md)、[CesiumJS](capabilities/cesium.md)和具有地理范围的静态地图目标。在 `build_visual_html.py` 的请求中设置 `{"domain":"scene","effect":"narrative"}` 即可使用这些镜头目标。各目标适用的效果和地图图层仍由[图商清单](../src/providers/capabilities.json)分别约束。

[地球数据可视化](globe-components.md)的 HTML 使用 Globe.GL 2.46.2 和 Three.js 0.185.0，蜂窝热力柱按需加载 h3-js 4.3.0。旅游行程和故事时间轴 HTML、原生 Remotion 视频模板使用 MapLibre。选择输出格式时核对 `outputsByEffect`。`videoTemplates` 列出图商可用的视频模板。`scene` 接受镜头计划，`geojson` 接受 GeoJSON 数据，后者仅支持 MapLibre。

## 近期变更与坐标限制

- Google 官方弃用总表明确：`google.maps.visualization.HeatmapLayer` 于 2025-05 弃用、2026-05 起不可用。新 Skill 禁止生成此 API；官方推荐的 deck.gl 是可评估的第三方补充路线，需核验集成与版本并标明非原生；原生聚合/Data 网格统计也可按目标选择，但不能冒充连续热力。热力旧指南仍保留代码不代表 API 仍可用。[弃用总表](https://developers.google.com/maps/deprecations)
- 百度 4.0 默认命名空间为 `BMap`，`BMapGL` 为兼容入口；如复用 GL 代码，可在任何地图创建前设置 `BMapGL.apiVersion='gl'`，且运行期间不能修改。新代码应针对 4.0 测试。[升级指南](https://lbs.baidu.com/docs/jsapi?title=jsapi4/upgrade)
- 高德未提供任意坐标系转回 GPS 的官方接口。若输入是 GCJ02/BD09，要显示在 WGS84 地图上，不能声称“无损官方转换”。可保留原坐标并提示转换方法与精度边界；优先使用用户提供或授权的 WGS84 源。[转换说明](https://lbs.amap.com/api/javascript-api-v2/guide/transform/convertfrom)、[官方常见问题](https://lbs.amap.com/faq/search?s=%E9%AB%98%E5%BE%B7%E5%9D%90%E6%A0%87%E8%BD%AC%E6%8D%A2)
- 百度全球数据不要无条件 WGS84→GCJ02→BD09。其当前文档明确非中国地区使用 WGS84；矩形判断是否在中国只是一种近似，不能称为精确国家边界判断。[百度坐标约定](https://lbs.baidu.com/docs/jsapi?title=jsapi4/guide/concept/coord)

## 按平台查可视化能力

下列资料用于核实图商的 API、版本和限制。需要新增模板时，先核对官方文档与目标 SDK。

- [能力总表](capabilities/index.md) 与 [数据匹配规则](selection.md)。
- [Google](capabilities/google.md)、[Mapbox](capabilities/mapbox.md)。
- [MapTiler 场景](capabilities/maptiler.md)、[Cesium 三维场景](capabilities/cesium.md)。
- [百度](capabilities/baidu.md)、[高德](capabilities/amap.md)、[腾讯](capabilities/tencent.md)。

## 来源与实现检查入口

- Google：[加载](https://developers.google.com/maps/documentation/javascript/load-maps-js-api)、[OverlayView 与 projection](https://developers.google.com/maps/documentation/javascript/reference/overlay-view)、[坐标标准](https://developers.google.com/maps/documentation/javascript/coordinates)。
- Mapbox：[Map API](https://docs.mapbox.com/mapbox-gl-js/api/map/)、[坐标类型](https://docs.mapbox.com/mapbox-gl-js/api/geography/)、[归属标识](https://docs.mapbox.com/help/dive-deeper/attribution/)。默认保留 Mapbox logo 与文字归属，不能隐藏后换自写小字。
- 百度：[4.0 Map API](https://lbs.baidu.com/jsapi/refdoc/v4/classes/BMap.Map.html)、[4.0 展示地图](https://lbs.baidu.com/docs/jsapi?title=jsapi4/guide/map/show)、[4.0 loader](https://lbs.baidu.com/docs/jsapi?title=jsapi4/guide/concepts/load)。当前参考已核实 `pointToPixel`、`destroy`、`setViewport`、`moving/zooming/zoomend/resize` 和事件解绑。兼容模式的官方顺序是加载 4.0 → `BMapGL.apiVersion='gl'` → 创建地图；`setMapStyleV2` 已不在 4.0 参考列出，升级指南说明旧版接口继续兼容，仍应进行方法检测。4.0 loader 文档还提供 `@baidumap/jsapi-loader` 的 `load({ak,version:'4.0'})`，resolve 默认 BMap；异步 script 示例含遗留 GL URL，应以同页“与同步地址一致、额外 callback”的说明和升级指南为准。
- 高德：[loader](https://lbs.amap.com/api/javascript-api-v2/guide/abc/load)、[安全配置](https://lbs.amap.com/api/javascript-api-v2/guide/abc/jscode)、[2.0 类参考](https://a.amap.com/jsapi/static/doc/index.html)、[基础坐标](https://lbs.amap.com/api/javascript-api-v2/guide/abc/basetype)。
- 腾讯：[Map 正确路径](https://lbs.qq.com/webApi/javascriptGL/glDoc/docIndexMap)、[基础入门](https://lbs.qq.com/webApi/javascriptGL/glGuide/glBasic)、[基础类](https://lbs.qq.com/webApi/javascriptGL/glDoc/glDocClass)。因网页正文动态加载，本次通过其官方公开 `api/site/category/infoByMap` → `api/site/article/list` → `api/site/article/content` 读取上述页面正文，仅提取需要的 API 说明。

所有厂商默认保留 SDK 生成的 logo、版权/审图信息；共用面板应给这些元素留空间。浏览器 key 不是服务端 secret；配置需要对应浏览器平台、域名限制、开通状态和用户可用额度。不要从仓库、历史记录或其他项目搜 key；不要把用户 key 写进技能包、提交、日志或演示数据。实际验收应逐家记录“未配置 / 加载失败 / SDK 已加载 / 底图可见 / 交互已验证”，不能仅靠构造器成功标记通过。
