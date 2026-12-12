# 地球数据可视化

用户明确需要全球球面视角、跨洲连接或球面上的三维指标时使用。本模式使用独立的 [Globe.GL](https://globe.gl/) WebGL 渲染器，`rendererOwner: third-party`；不是 MapLibre 图层，也不把 Globe.GL 效果冒充指定图商的能力。默认的区域/城市平面地图仍为 MapLibre + OpenFreeMap。用户指定 Mapbox 等图商时，先核查其球面/自定义层能力与已授权 Key；只有确认目标效果缺口后才按 [渲染归属](provider-rendering.md) 加第三方效果，并清楚说明实际底图与渲染来源。

| 效果 | 适合的问题 | 必需输入 | 实际编码 | 不适用 |
|---|---|---|---|---|
| `flight` · `FlightViz` | 全球 OD 网络连接与方向 | 唯一 ID、WGS84 起终点、可选类别 | 球面弧线和流动亮段；目的地同色点 | 只有位置点、需要真实道路或航迹、需要准确航班量但无流量字段 |
| `choropleth` · `ChoroplethViz` | 全球行政区非负指标对比 | Polygon/MultiPolygon、区域关联键、非负数值及单位 | 球面区域对数颜色；缺失灰色，零值保留 | 负值/发散指标、无真实边界、分母不一致的比例、区域内细节比较 |
| `spikes` · `SpikesViz` | 全球位置事件的强度对比 | Point、非负或明确域的数值、单位 | 柱高与颜色共同编码；位置落在球面 | 点过密而需要精确逐条比较、把柱高误认成物理海拔或影响范围 |

球体只能同时看到一个半球；若要精确比较数值或研究一个城市，配套平面图与明细通常更合适。飞线弧高、流光速度与柱高是视觉参数，不能写成真实轨迹、速度、震源深度。区域设色须区分总量与密度、缺失与零；样例人口使用对数色阶，不是按面积标准化的人口密度。

使用 `scripts/build_visual_html.py` 生成 HTML，在配置中指定 `"domain":"globe"`。组件入口为 `src/globe/index.mjs`。输入为分析后、已确认 WGS84 的 OD JSON 或 GeoJSON；对于原始数据，先按 [数据契约](data-contract.md) 与 [转换](transforms.md) 核实坐标、ID、指标，不能仅凭坐标范围猜 CRS。仓库的 `examples/` 有完整演示数据，但不随 Skill 安装；下面的输入格式可在独立安装后直接使用。

### 输入格式

坐标统一为 `[经度, 纬度]`。飞线接受 OD 数组；每条连接的 `id` 必须唯一。`category` 可用于按目的地分色，但不表示连接流量。

```json
[{"id":"SIN-ROM","source":[103.994,1.350],"target":[12.251,41.800],"label":"Rome","category":"Europe"}]
```

区域设色和指标柱接受 GeoJSON FeatureCollection。区域用 Polygon/MultiPolygon 和 `properties.__viz.value`；指标柱用 Point 和数值。`__viz.label` 用于拾取详情，数值缺失的区域保留 `null`；已绑定的 `__viz.value` 或显式 `value` 为 `null` 时，不回退到其他源列。可用 `valueField` 和 `labelField` 指向源属性。只有区域设色允许缺失指标。

```json
{"type":"FeatureCollection","metadata":{"dataCrs":"wgs84"},"features":[{"type":"Feature","id":"AAA","geometry":{"type":"Polygon","coordinates":[[[0,0],[1,0],[1,1],[0,0]]]},"properties":{"__viz":{"label":"Area A","value":1200}}}]}
```

```json
{"type":"FeatureCollection","metadata":{"dataCrs":"wgs84"},"features":[{"type":"Feature","id":"quake-1","geometry":{"type":"Point","coordinates":[142.5,38.2]},"properties":{"__viz":{"label":"Event 1","value":5.4}}}]}
```

### 生成 HTML

每个请求使用独立的配置文件，数据文件只包含航线或地理要素。

```bash
printf '%s\n' '{"domain":"globe","effect":"flight","title":"全球连接"}' > WORK/flight-spec.json
printf '%s\n' '{"domain":"globe","effect":"choropleth","title":"区域人口","unit":"人"}' > WORK/regions-spec.json
printf '%s\n' '{"domain":"globe","effect":"spikes","title":"全球事件","unit":"M"}' > WORK/events-spec.json

python3 SKILL_DIR/scripts/build_visual_html.py WORK/routes.json \
  --spec WORK/flight-spec.json --out WORK/flights.html
python3 SKILL_DIR/scripts/build_visual_html.py WORK/regions.geojson \
  --spec WORK/regions-spec.json --out WORK/regions.html
python3 SKILL_DIR/scripts/build_visual_html.py WORK/events.geojson \
  --spec WORK/events-spec.json --out WORK/events.html
```

| 配置字段 | 用法 |
| --- | --- |
| `valueField`、`labelField` | 直接使用源字段。已绑定 `properties.__viz` 时可以省略 |
| `center` | 初始视角，按 `[纬度, 经度, 正数高度]` 排列。数据坐标仍用 `[经度, 纬度]` |
| `unit`、`countLabel` | 指标单位与数量说明 |
| `minValue`、`maxValue` | 固定 `spikes` 的指标范围，省略时从数据计算 |
| `title`、`description`、`note` | 页面标题、简介和注释 |
| `credit`、`sourceUrl` | 数据来源和链接 |

已有输出需显式传 `--overwrite`。HTML 内嵌数据与组件代码，Globe.GL 和地球纹理仍需联网。图例和色阶由数据决定。

自定义页面可调用 `createGlobe(host)`，再用 `createViz(globe, {effect: 'flight', data: rows, onPick})` 创建图层。`effect` 取自 `COMPONENTS`。组件支持 `inspect()`、`pause()`、`play()` 和 `destroy()`。暂停控制自动旋转与飞线流光。球面飞线端点与指标柱共享点通道，后写入的数据会替换前一组点。图层销毁时只清空自己仍持有的通道。从 `src/globe/index.mjs` 导入地球组件。

浏览器验收应覆盖地球纹理、弧线/面/柱的实际可见性、另一半球旋转、拾取、暂停、复位、窄屏布局与 GPU 负载。全球数据量大时先按已说明的业务规则聚合或抽样，不静默丢点。
