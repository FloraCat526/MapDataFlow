# 高德 Loca / 百度 MapVGL 图层实现

[地图生成器](generation.md#默认路由与平面可视化统一入口)在高德和百度上优先使用原生覆盖物绘制散点、分类点、数值着色点、线和面。只有 `heatmap` 且 `weight: "count"` 时，生成器才加载高德 Loca 或百度 MapVGL，由 `assets/renderers/native.mjs` 调用 `mountOfficialRecipe`。返回的 `rendererOwner` 为 `provider-official-extension`。加权热力需要另行实现，不能改成按记录数计数。

## 自定义页面使用扩展图层

`assets/recipes/official-layers.mjs` 还提供以下可单独复用的扩展配方。直接调用时由宿主创建地图、加载对应 SDK 和扩展，并按[图商坐标契约](providers.md#坐标与页面参数)提供坐标依据。以下范围仅指该模块可手动挂载的图层。

| effect | 高德 Loca 2.x | 百度 MapVGL | 配方边界 |
| --- | --- | --- | --- |
| points / point-color | PointLayer | PointLayer | 支持固定、类别、连续/阈值颜色；等大点 |
| line | LineLayer | SimpleLineLayer | 原始线；不推断方向和轨迹时间；百度此配方不承诺线拾取 |
| fill | PolygonLayer | PolygonLayer | 原始环与洞保留；高度为 0；无指标用 colorBy: constant/category |
| heatmap | HeatMapLayer | HeatmapLayer | weight: count，每个输入点记录等权；二维，不表示数值等价的跨图商密度 |

代码依据：[Loca 2.x API](https://a.amap.com/Loca/static/loca-v2/doc/html/index.html)、MapVGL [PointLayer](https://mapv.baidu.com/gl/docs/PointLayer.html)、[SimpleLineLayer](https://mapv.baidu.com/gl/docs/SimpleLineLayer.html)、[PolygonLayer](https://mapv.baidu.com/gl/docs/PolygonLayer.html)、[HeatmapLayer](https://mapv.baidu.com/gl/docs/HeatmapLayer.html)、[拾取](https://mapv.baidu.com/gl/docs/Pick.html)、[View](https://mapv.baidu.com/gl/docs/View.html)。2026-09-21 核查接口，模拟 SDK 测试覆盖绑定、几何保留、过滤和清理；真实 Key 与具体 SDK 版本组合仍须在目标作品验收。

```js
import {mountOfficialRecipe} from './assets/recipes/official-layers.mjs';
const layer = mountOfficialRecipe({
  provider: 'amap', map, SDK: Loca, data: normalized,
  spec: {effect: 'points', colorBy: 'category'},
  targetCrs: 'gcj02',
  coordinateEvidence: '填写该地域、数据来源与目标 SDK 的坐标依据',
  transformPosition: (position, from, to) => verifiedConvert(position, from, to),
  onPick: ({items}) => showSafeText(items)
});
layer.setFilter(f => f.properties.__viz.category === '餐饮');
// Loca 拾取：传地图容器内的 [x,y]，绑定并清理本页的地图事件。
layer.pick([x, y]);
// 百度点/面已通过 onClick 回调拾取；不要再重复绑定点击。
layer.destroy(); // 先销毁配方，再销毁底图
```

百度使用 `provider:'baidu', SDK:mapvgl`。示例中的 `verifiedConvert` 与 `showSafeText` 由宿主提供。源与目标坐标系不同时，转换函数必须返回新坐标副本。输入已经是目标显示副本时应省略 `transformPosition`，防止重复偏移。模块不会联网转换或搜索凭据。

颜色规则与 [GL 配方](mapbox-recipes.md) 共用 `assets/shared/color-scale.mjs`。为使用各层已确认的常量样式契约，按颜色分组挂载；超过 64 组会要求使用分级色阶或按当前 SDK 实现逐要素样式，不静默降低色阶精度。过滤保持全量色域；MultiLineString/MultiPolygon 拆为保留业务 ID 的几何部分，洞不拆。计数热力的 max 固定为全量点部分数量，是可修改的起点，需按实际分布核验视觉灵敏度；此配方不支持业务加权热力、气泡面积、聚合、拉伸或动画，按对应能力文档另行实现。

使用时保持 `assets/recipes/official-layers.mjs` 与 `assets/shared/color-scale.mjs` 的相对目录关系，通过 HTTP 提供文件。`inspect()` 记录扩展归属、类名、图层数量和目标坐标系，其 pending-browser 状态不能作为实际底图验收成功。
