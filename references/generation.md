# 按数据生成地图作品

这个 Skill 可以单独安装运行。运行不依赖演示平台。Agent 每次根据附件、用户问题和所选平台生成适合该数据的作品；代码辅助资源用于降低接入错误，不规定 UI。

## 一次任务的实现顺序

1. 读取 profile.json，确认有效/无效记录、源 CRS、绑定指标与几何类型。
2. 按 [数据匹配规则](selection.md) 与 [所选平台的能力文档](capabilities/index.md) 形成选型说明。定义本次 visualSpec：指标字段、单位、颜色/面积/宽度映射、阈值、动画含义、筛选与图例。跨平台共用同一 spec，过滤时不偷偷重算色阶。
3. 先查询[已接入能力](../src/providers/capabilities.json)，核对类别、图商、数据效果与交付格式，再检查参数和数据约束。保持业务映射一致，按[渲染归属](provider-rendering.md)选择原生图层、官方扩展或有依据的补充方案。
4. 生成的页面直接读取该数据与已授权的运行配置。若用户选择多个地图，加入简洁的切换控件；单平台作品不必出现各家按钮、Key 管理后台或再次上传入口。
5. 按数据范围设置相机，加载成功后绘制，保存同一份业务状态。连接失败给出具体可处理的信息。验证实际结果后交付。

## HTML 交付

中小数据默认交付 `map.html`：内嵌必要数据、CSS 和业务 JavaScript，直接呈现用户附件。远程 SDK、字体、底图仍可能需要网络；独立文件不等于离线。确认 SDK、模块和 Key 来源限制是否允许 `file://`，不能承诺任意环境双击即用。

需要 fetch 外部文件、模块导入或数据较大时，交付 `index.html` 与完整依赖目录，使用实际可用的 Python 启动，例如 `python3 -m http.server 8000 --bind 127.0.0.1 --directory OUTPUT_DIR`，给出本次端口和 URL。输出目录不包含无关文件或私密配置，避免通过本地服务暴露。

- Key 仅从用户已授权的值或指定配置读取。浏览器无法直接读取 shell 环境变量；需要生成时注入已授权浏览器 Token，或由明确的运行配置提供。服务端 secret 不进入前端。包含 Token 的 HTML 是本地产物，分享前移除。
- 内嵌 JSON 转义 `<`，避免数据里的 `</script>` 结束脚本；上传文本用 textContent 等安全文本方式显示。只带展示所需字段，避免无关个人数据随 HTML 外发。
- 保留图例单位、固定数值域、缺失编码、数据来源与必要统计说明。最终回复给出 HTML 链接、启动方式、主要发现、选图理由和验证状态；profile 与选型说明留在工作目录。
- 所选服务缺少 Key 时，先完成数据处理，并根据接口返回[待配置页面或缺项说明](#读取生成状态)。宿主无浏览器时标记视觉验收未完成。

## 统一 HTML 入口

`scripts/build_visual_html.py` 接受数据文件、页面 spec 和输出路径。`domain` 默认是 `map`，`output` 默认是 `html`。用户只给数据和效果需求时，无需先询问 Key。地图和场景默认使用 [MapLibre + OpenFreeMap](capabilities/maplibre.md)，地球默认使用 Globe.GL。图商选择、授权与地域规则见[跨地图接入](providers.md)。

例如，准备经过 `profile_geo.py` 规范化的点要素，确认 `metadata.dataCrs` 为 `wgs84`。以下 `WORK/spec.json` 在多个图商间复用相同的位置和统计口径。

```json
{"domain":"map","effect":"points","title":"门店分布","description":"每个点代表一家门店。"}
```

将命令中的路径替换为本次任务的实际路径。每条命令使用独立输出文件。

```bash
# 默认地图，无需 Key
python3 SKILL_DIR/scripts/build_visual_html.py WORK/profile/normalized.geojson --spec WORK/spec.json --out OUTPUT/map.html

# 指定 Mapbox，仅从已授权变量读取浏览器 Token
python3 SKILL_DIR/scripts/build_visual_html.py WORK/profile/normalized.geojson --spec WORK/spec.json --out OUTPUT/mapbox.html \
  --provider mapbox --token-env MAPBOX_ACCESS_TOKEN

# 指定高德，显式传入本地地域配置与已授权的浏览器 Key 变量名
python3 SKILL_DIR/scripts/build_visual_html.py WORK/profile/normalized.geojson --spec WORK/spec.json --out OUTPUT/amap.html \
  --provider amap --config WORK/amap.local.json --token-env AMAP_BROWSER_KEY

# 暂无凭据也可以生成指定图商的待配置页面
python3 SKILL_DIR/scripts/build_visual_html.py WORK/profile/normalized.geojson --spec WORK/spec.json --out OUTPUT/google.html \
  --provider google
```

若门店均在中国大陆且已确认坐标契约，`WORK/amap.local.json` 可写为 `{"amap":{"region":"mainland"}}`。此文件显式绑定高德，即使省略 `--provider amap` 也会选择高德。需要代理时在 `amap` 内提供已授权的 `serviceHost`。禁止把服务端密钥写入配置或页面。`--provider baidu`、`--provider tencent` 也要确认地域。请勿将配置文件放入对外发布的目录。

### 读取生成状态

生成成功后，先核对 `provider`、`effects` 和 `verification`。只记录实际通过的检查。

| `verification` | 后续操作 |
| --- | --- |
| `pending-key` | 已有 HTML，需补浏览器凭据。高德、百度、Google、腾讯页面可根据 `missing` 补齐缺项，之后才加载指定 SDK |
| `pending-configuration` | 已有凭据，还需确认数据地域。请按输入数据选择 `mainland` 或 `overseas` |
| `pending-browser` | 已生成页面。打开后核实底图、数据层、已知位置和交互，再报告验收结果 |

普通 Mapbox 矢量地图缺 Token 时也可生成 `pending-key` 页面。Mapbox 影像、地形以及 Mapbox 和 MapTiler 镜头叙事缺必要凭据时会终止生成。显式传入空的凭据环境变量也会报错。任何一种情况都不自动换图商。

### 其他 HTML 类别

- `{"domain":"globe","effect":"flight","title":"跨洲航线"}` 配合已核实的 OD 数据使用 Globe.GL。球面由 `style` 选择，单层通过 `layerStyle` 调整。多层用 `layers` 数组，各层独立配置 `effect` 和 `style`。发光点、线宽映射与热力叠加示例见[地球组件](globe-components.md)。
- `{"domain":"scene","effect":"story"}` 配合[故事数据](story-timeline.md)生成时间轴，`itinerary` 使用[行程数据](travel-itinerary.md)。两者可在 spec 中设置 `basemap`，也可以传 `--basemap FILE`，二选一。
- `{"domain":"scene","effect":"narrative"}` 配合 `scene.json` 生成镜头叙事。可在 spec 中指定 `theme`。镜头、路线和媒体引用保留在场景文件内。可用 `--media-root DIR` 指定本地素材目录。视频使用下方的工程生成器。

### 影像与地形底图

`basemap` 是完整页面 spec 的底图配置，独立于 `effect`、指标与统计。用户要求影像/地形时按[底图配置](basemaps.md)准备 raster/DEM 来源；地图引擎负责显示，底图资源不补全业务数据。影像或 DEM 缺失时保持原始分析与图商选择，说明该背景尚待资源，不把平面纹理称为真实地形。

## 场景叙事与视频交付

需要镜头、章节、媒体和路线同步时，可用 `scripts/prepare_scene.py` 将已有故事或行程转换为镜头计划，或按[场景镜头](scene-narrative.md)直接编排 `scene.json`。用 `scripts/validate_scene.py` 检查计划，再通过统一 HTML 入口选择 `narrative`。转换默认保留已有路线，只有明确要求示意连接时才启用 `--schematic-links`。

用户要求短片或动画叙事时，复杂时间数据和定制视觉优先用[原生 Remotion](remotion-narratives.md)及 `build_geojson_video.py`；已有 `scene.json` 用 `build_scene_video.py` 复用并实际渲染。scene 工程与 HTML 共享数据和地图采样，字幕/卡片布局并非自动像素一致；要求一致时还需对齐布局并比对同时间截图。工程生成不等于视频导出成功。保留媒体与地图许可，分享源工程前清除浏览器凭据；画面保留可见署名。

镜头叙事与地图入口都支持命名配置 `{"mapbox":{"token":"<已授权的浏览器 Token>"}}`。若 `scene.json` 已声明图商，页面 spec、命令行与配置必须匹配。只在本任务显式传入 `--token-env NAME` 时读取指定变量。

## 地图参数与图商选择

所有地图效果都通过 `build_visual_html.py` 生成。Mapbox 请显式选择 `--provider mapbox`，配置使用 `token`。矢量底图缺少浏览器 Token 时生成待授权页面。只有 `--token-env` 未明确选择图商时返回 `PROVIDER_REQUIRED`。参数见[常用图层](gl-layers.md)和[动效及三维图层](map-effects.md)。使用 `basemap.style` 选预设，`theme` 控制界面。普通页面可用 `snapshotField` 逐期查看多次观测。

MapLibre 和 Mapbox 的普通地图可在 `alternatives` 中列出备选效果。主效果和备选项都使用同一套组件标识。例如，在带类别的点数据上使用 `{"effect":"points","title":"门店","description":"每个点代表一家门店。","alternatives":[{"effect":"points","colorBy":"category"}]}` 可切换统一颜色和分类颜色。

底图配置可写入地图 spec 的 `basemap`，也可通过 `--basemap FILE` 传入独立 JSON 文件，二者选一。默认保护已存在的文件。明确需要重建同一页面时使用 `--overwrite`，生成器会先写好新页面，再替换已有页面。不得把输出指向数据、配置、场景引用的本地资源或符号链接。

坐标转换调用 `map.transformCoordinate`，跨坐标系转换需传入已核实的 `region`。高德海外显示还需核实 `showOversea` 和 Key 权限。视角控制与原生图层接入见[地图服务](providers.md)。

## 验收重点

- 分析：有效数 + 无效数可核对；数值零/负值/缺失不同；同坐标不同实体保留；多点/多线/多面正确展开；不将地址或轨迹缺口补造为坐标。
- 表达：气泡面积与数量一致，缺失单独编码；图例单位和阈值准确；重叠点能访问详情；线面和 OD 连线含义明确；日期线与 Web Mercator 极区处理有依据。
- 归属：保存所选 SDK/官方扩展、具体图层类/type/ID 与挂载调用；原生数据进入该图商 source/layer；补充层记录 fallbackReason 与真实库/类，验证相机同步、拾取、清理。切图商重新判断原生能力；双方都有缺口时可复用经适配验证的补充层，但不能据此声称原生互切。
- 接入：真实底图可见，已知点位正确，缩放与拖动无漂移，标识未被遮挡；Key/网络/配额失败能理解和恢复。
- 切换：数据 ID、字段、筛选、图例、选择及地理范围保留；旧实例清理，迟到请求不覆盖新状态。
- 交互：暂停/后台恢复、空结果、窗口 resize 和所需屏幕尺寸；大数据性能按实际设备评估，不套固定点数上限。

记录哪些真实平台和效果已测试、哪些仅做了脚本或模拟 SDK 验证。模块模拟测试不证明商业底图在用户 Key 与网络下能运行。


## 生成失败的可处理信息

`build_visual_html.py` 出错时向 stderr 返回 `{"error":{"code":"OUTPUT_EXISTS","message":"...","hint":"..."}}` 格式的 JSON，退出码为 2。按 `code` 与 `hint` 修复，不回显凭据。

- `PROVIDER_CONFLICT`、`CONFIG_PROVIDER_CONFLICT` 或 `AMBIGUOUS_PROVIDER` 表示请求与配置冲突或存在多个候选。核对本次任务要求后选择一个图商。
- `PROVIDER_COMPONENT_REQUIRED` 表示该图商、组件和输出形式尚未接通。保留要求，核查图商 API 与定制方案。`UNSUPPORTED_WEIGHT` 表示热力权重不兼容，不能把业务指标改成记录数。
- `INVALID_PROVIDER_CONFIG`、`TOKEN_SOURCE_CONFLICT`、`TOKEN_MISSING` 或 `INVALID_REGION` 需检查所选配置、凭据来源和地域。`CRS_UNRESOLVED` 需核实数据来源与坐标系。
- `METRIC_REQUIRED`、`GEOMETRY_EFFECT_MISMATCH` 或 `COLOR_SCALE` 需核实字段、单位、几何和色域。`UNKNOWN_SPEC_FIELD` 或 `UNSUPPORTED_VISUAL_OPTIONS` 需检查拼写及当前模板的参数范围。
- `OUTPUT_EXISTS` 时选择新路径。`INVALID_JSON` 和 `INVALID_OBJECT` 需修复输入结构。

地图的 GL 通用页面支持 `theme: dark|light` 和 `themeSwitcher: true|false`。高德、百度、Google 和腾讯的页面选项见[图商配置](providers.md)。主题和底图切换生命周期见[主题说明](themes.md)。

布局、当前筛选统计、详情字段、可视图例与像素参数见 [布局与交互](presentation.md)。标准 GL 页面使用 `templates/html/map/gl.html` 和 `src/map/view-model.mjs`。生成器会将所需模块内嵌到 HTML。

## 许可声明

生成器将项目 MIT 许可写入 HTML 注释；分享包含本项目代码的作品时保留该声明。Agent 手工复制或改写本项目实质代码时，同样保留根目录 LICENSE 的版权与许可。声明不需要占据业务面板；图商要求可见的版权标识仍须保留。用户数据与第三方资源遵循各自权属、许可及服务条款。
