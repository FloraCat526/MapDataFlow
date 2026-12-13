# 地图数据可视化

先选[底图](basemaps.md)，再按[数据条件](selection.md)选择图层。`basemap.style` 控制背景，`effect` 选择组件，`theme` 控制页面和图层的默认配色。用户省略图商时，默认使用 MapLibre + OpenFreeMap。已指定图商时，按[支持范围](providers.md)选择实现。

## 16 种地图组件

MapLibre 和 Mapbox 均支持下表。高德、百度、Google 和腾讯都能生成散点、气泡、线和区域设色。高德和百度还支持计数热力图。每种图商的样式和动画选项有差异。

| 组件 | `effect` 与类名 | 输入和表达 | 常用参数 |
| --- | --- | --- | --- |
| 散点图 | `points` · `PointsViz` | 点位置，可按类别或数值着色 | `colorBy`、`sizeBy`、`pointShape`、`glow`、`blendMode` |
| 气泡图 | `bubble` · `BubbleViz` | 用圆面积比较指标规模 | `maxRadius`、`sizeMode`、`introDuration` |
| 呼吸点 | `pulse` · `PulseViz` | 在重点位置循环扩散光圈 | `radius`、`period`、`color` |
| 聚合点图 | `cluster` · `ClusterViz` | 按屏幕距离合并记录，点击查成员 | `clusterRadius`、`clusterMaxZoom` |
| 热力图 | `heatmap` · `HeatmapViz` | 点密度或非负指标加权密度 | `weight`、`heatRadius`、`heatIntensity`、`colors` |
| 热力柱 | `column` · `ColumnViz` | 每个有效点独立成柱 | `valueField`、`radiusMeters`、`heightScale`、`sides` |
| 三维起伏热力图 | `heat-surface` · `HeatSurfaceViz` | 连续曲面显示相邻点共同形成的热点 | `weight`、`radiusMeters`、`maxHeight`、`resolution` |
| 蜂窝热力柱 | `hexagon` · `HexagonViz` | 在局部六边形内汇总点 | `cellSize`、`aggregation`、`valueField`、`mode` |
| 网格热力柱 | `grid` · `GridViz` | 在局部正方形内汇总点 | 与蜂窝共用参数 |
| 线图 | `line` · `LineViz` | 按已有路线绘制，可用线宽编码指标 | `lineWidth`、`widthBy`、`minLineWidth`、`gradient` |
| 飞线图 | `flight` · `FlightViz` | 起终点关系，三维弧线示意方向 | `heightRatio`、`widthField`、`duration`、`trailLength` |
| 流动线图 | `flow` · `FlowViz` | 沿已有线几何的顶点顺序循环流动 | `color`、`baseColor`、`duration`、`trailLength` |
| 轨迹回放 | `track` · `TrackViz` | 逐顶点时间戳，或按实体分组的采样点 | `timeField`、`trackField`、`maxGap`、`duration`、`loop` |
| 区域设色 | `fill` · `FillViz` | 按已知区域的指标或类别着色 | `colorBy`、`fillOpacity`、`outlineGlow`、`labelBy` |
| 三维区域拉伸 | `extrusion` · `ExtrusionViz` | 将非负指标映射为面高度 | `heightScale`、`unit`、`introDuration` |
| 雷达扫描 | `radar` · `RadarViz` | 围绕站点旋转的扇区 | `radiusMeters`、`period`、`sweepAngle`、`opacity` |

## 用同一份点数据切换效果

先确认坐标系、几何和单位。普通地图输入为 WGS84 FeatureCollection，每条要素有唯一的字符串 `id`。规范化字段放在 `properties.__viz`，包括 `label`、`category`、`value` 和 `time`。以下页面使用同一份已标明类别和订单量的门店数据。

```json
{
  "domain": "map",
  "basemap": { "style": "minimal" },
  "title": "门店分布",
  "description": "按门店类型着色，可切换到订单量对比。",
  "effect": "points",
  "colorBy": "category",
  "pointShape": "diamond",
  "pointRadius": 6,
  "unit": "单",
  "alternatives": [
    { "effect": "points", "colorBy": "value" },
    { "effect": "bubble", "maxRadius": 30, "introDuration": 900 }
  ]
}
```

```bash
python3 SKILL_DIR/scripts/build_visual_html.py WORK/normalized.geojson \
  --spec WORK/spec.json --out WORK/map.html
```

普通页面的 `alternatives` 支持 `points`、`bubble`、`cluster`、`heatmap`、`line`、`fill` 和 `extrusion`，各项须与输入几何匹配。图层共用视野和筛选条件，每个选项独立声明颜色、权重及高度。`compactWidth` 默认 900 像素。`collapseInFrame` 只控制嵌入页面时是否收起面板。

若一份数据包含多次独立快照，可用 `"snapshotField":"snapshot"` 选择原始属性，也可指定 `"__viz.time"`。每条记录都需有时段，按首次出现顺序列出，默认显示第一期。切换时段保留类别、搜索和全量色阶。若要按时间先后展示，请先对记录排序。轨迹移动用 `track`。

详见[普通图层与颜色映射](gl-layers.md)、[动效和三维图层](map-effects.md)、[JavaScript 接口](class-reference.md)和[生成指南](generation.md)。
