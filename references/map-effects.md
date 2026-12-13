# 地图动效和三维图层

这九个组件适用于 MapLibre 和 Mapbox。先初始化平面 Mercator 地图，等待样式加载完成。使用 [JavaScript 工厂](class-reference.md)时将图层参数放入 `spec`。用[生成器](generation.md)时把同一批参数写在页面 JSON 顶层。页面另接受 `title`、`description`、`sourceLabel`、`unit`、`basemap`、`theme`、`locale`、`detailFields`。只公开已核实可展示的字段。

## 点位和路径

- `pulse` 在每个 Point 上绘制光圈。`radius` 默认 4 像素，`period` 默认 2400 毫秒，`color` 使用 `#RRGGBB`。光圈用来强调位置。
- `radar` 以 Point 为中心绘制地面扫描。`radiusMeters` 默认 18000，范围 100–100000 米。`period` 默认 6000，范围 2000–30000 毫秒。`sweepAngle` 默认 100°，范围 10–180°。`opacity` 默认 0.58。只有经过来源核实的半径才能标作实际覆盖范围。
- `flight` 用起终点关系数组，要求唯一 `id` 以及 WGS84 `source` 和 `target`。`heightRatio` 默认 0.12，`duration` 默认 6500 毫秒，`trailLength` 默认 0.2。指定 `widthField` 后，每条连接的非负数值映射到 `minLineWidth` 与 `lineWidth` 之间。行内 `color` 可覆盖全局颜色。弧线高度只表达连接。HTML 按需加载 deck.gl 9.1.14，手写页面在 `spec.deck` 传入含 MapboxOverlay、PathLayer、TripsLayer 和 ScatterplotLayer 的 deck.gl 模块。
- `flow` 接收 LineString 或 MultiLineString。渐变高光沿每条线的顶点顺序移动。`duration` 默认 4000 毫秒，`trailLength` 默认 0.29。`baseColor` 和 `color` 分别控制底线与流光。周期只决定播放速度。
- `track` 接收带时间的路径。LineString 默认从 `properties.timestamps` 读取数组，时间与顶点逐一对应，严格递增。点序列需指定 `trackField`，同一实体内按时间排序，时间默认读 `properties.__viz.time`。`timeField` 可指定原始属性。用带时区的 ISO 8601 字符串或 Unix 毫秒。`maxGap` 指定允许插值的最大间隔，单位为毫秒。超出间隔或筛掉中间点时断开路径。`duration` 默认 16000 毫秒，`loop` 默认开启，`seek(0.5)` 定位到实际时间轴中点。

下面的轨迹示例使用演示坐标。第一段耗时 1 秒，第二段耗时 8 秒。

```json
{
  "type": "FeatureCollection",
  "metadata": { "dataCrs": "wgs84" },
  "features": [{
    "type": "Feature", "id": "route-1",
    "geometry": { "type": "LineString", "coordinates": [[103.8,1.3],[103.81,1.31],[103.83,1.32]] },
    "properties": { "timestamps": [1000,2000,10000] }
  }]
}
```

生成轨迹时使用 `{"effect":"track","title":"轨迹示例","basemap":{"style":"tech-blue"},"loop":false}`。上述五种持续动效提供 `pause()` 和 `play()`，页面隐藏时暂停刷新，优先尊重减少动态效果的系统设置。路径跨过日期变更线时须预先分段。飞线使用单独的大圆弧处理。

## 热力柱、格网与曲面

四种图层均可设置 `colors`、`scale` 和 `introDuration`。颜色数组含 2–12 个 `#RRGGBB`。默认 `linear`。少数极高峰值掩盖其他差异时可选 `sqrt` 或 `log`。对数模式对全量归一化值 x 使用 log10(1+9x)。图例注明非线性刻度，拾取返回原始指标或相对强度。动画时长以毫秒为单位，设为 0 可关闭。地图柱高属于显示高度，只有来源提供真实高程时才可作为实测值解释。

| 组件 | 统计口径和几何 | 关键设置 |
| --- | --- | --- |
| `column` | 每个点保留自身数值。缺失值跳过，零值保留 | `valueField` 默认取 `__viz.value`。`radiusMeters` 默认 120，`sides` 默认 16，可选 3–64。`heightScale` 默认每单位 10 米 |
| `grid` 和 `hexagon` | 先按正方形或六边形汇总。`count` 计记录，`sum` 与 `mean` 仅统计有效的非负 `valueField` | `cellSize` 为边长，默认 500 米，范围 10–50000 米。`mode` 默认 `flat`，设为 `3d` 后按 `heightScale` 拉伸。支持 `setCellSize(metres)`、`setMode(mode)` |
| `heat-surface` | 对点做连续核密度估计。明确 `weight` 为 `count` 或 `value`，加权时用非负指标。拾取返回 `relativeIntensity` 和 `height` | `radiusMeters` 控制热点宽度，`resolution` 为 16–256，默认 120。`maxHeight` 以米计，默认半径的 1.35 倍。用 WebGL 2 自定义图层绘制 |

格网采用局部米制投影，要求原点纬度绝对值不超过 75°，点到原点不超过 500 公里。筛选保持网格位置和颜色域，均值模式取原始样本上界，防止筛选后均值越界。全球 H3 聚合见[地球组件](globe-components.md)。

曲面在平面 Mercator 上生成三角网格，适合跨度不超过 1000 公里的区域，不与 DEM 地形叠加。半径至少覆盖三个网格步长。若半径太小可增加分辨率、加大半径或缩小数据范围。改变筛选条件时保留全量数据的核半径和峰值。颜色和高度共同表达相对密度。

```json
{
  "effect": "heat-surface",
  "title": "夜间位置密度",
  "basemap": { "style": "tech-blue" },
  "weight": "count",
  "radiusMeters": 3200,
  "resolution": 192,
  "maxHeight": 5000,
  "scale": "sqrt",
  "introDuration": 1100
}
```

组件公开 `setData`、`setFilter`、`setTheme`、`inspect` 和 `destroy`。外部调用 `map.setStyle` 前先销毁这些图层，等新样式就绪后按保留的筛选条件重建。位置与统计数据的处理见[地图组件](map-components.md)。图商授权和验证状态见[跨地图接入](providers.md)。
