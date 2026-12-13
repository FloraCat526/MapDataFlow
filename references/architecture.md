# MapDataFlow 组件架构

先选择用户需要的展示方式，再选择图商和输出形式。地图、地球和场景叙事各自拥有组件注册表、数据校验和页面生成器。它们使用同一份[图商能力清单](../src/providers/capabilities.json)。

## 组件选择

| 类别 | 适用问题 | 注册表 | JavaScript 入口 | Python 入口 |
| --- | --- | --- | --- | --- |
| 地图数据可视化 | 比较局部分布、密度、路线和区域差异 | `map.COMPONENTS` | [map](../src/map/index.mjs) | [map/page.py](../scripts/mapdataflow/map/page.py) |
| 地球数据可视化 | 观察全球分布、跨洲连接和事件强度 | `globe.COMPONENTS` | [globe](../src/globe/index.mjs) | [globe/page.py](../scripts/mapdataflow/globe/page.py) |
| 场景叙事可视化 | 按日期、章节或镜头顺序讲述空间变化 | `scene.COMPONENTS` | [scene](../src/scene/index.mjs) | [scene/page.py](../scripts/mapdataflow/scene/page.py) |

三个入口都提供 `createViz(target, {effect, data, ...options})`。由类别确定渲染目标和数据契约。以同一批航线为例，平面飞线用 `map.createViz`，球面弧线用 `globe.createViz`。如果要沿航线逐章解说，还需准备路线、章节和镜头，再用 `scene.createViz`。完整输入和方法见[类参考](class-reference.md)。

`src/index.mjs` 汇总三个类别。组件标识使用小写连字符，公开类名把标识转换为大驼峰并以 `Viz` 结尾。相同标识可以跨类别复用。

```js
import {COMPONENTS, map, globe, scene, getCapabilities} from './src/index.mjs';

COMPONENTS.map.flight === map.FlightViz;
COMPONENTS.globe.flight === globe.FlightViz;
COMPONENTS.scene.story === scene.StoryViz;

const catalog = await getCapabilities();
const effects = catalog.map.providers.amap.effects;
```

### 在浏览器中创建地图

`host` 是有宽高的 DOM 容器，`data` 是已确认 WGS84 的规范化点数据。省略图商时使用 MapLibre 和 OpenFreeMap，无需密钥，底图瓦片需要联网。

```js
import {map} from './src/index.mjs';

const view = await map.createProviderMap(host, {data});
const layer = map.createViz(view.map, {effect: 'points', data});
await layer.ready;

function dispose() {
  layer.destroy();
  view.destroy();
}
```

同一张地图需要切换多种普通图层时，用 `map.createVizSwitcher(view.map, data)`，再调用 `await switcher.show({effect: 'points'})`。指定其他图商时，先核对 [SDK、地域与坐标要求](providers.md)。创建原生图层时传递其所需的 `provider`、`SDK` 和 `region`。

## 图商和效果的组合

- `src/providers/` 负责 SDK 加载、地图生命周期、相机视野和目标坐标转换。`src/shared/` 提供 WGS84 检查、GL 底图与地图帧就绪判断。二者均独立于具体可视化组件。
- `scripts/mapdataflow/providers.py` 按能力清单检查图商、效果、权重和输出形式。执行 `python3 scripts/list_providers.py --domain map` 可查看当前实现。只有显式传入配置文件或授权环境变量名时才读取对应凭据。
- 图商选择与组件类别独立。未指定图商时使用该类别的默认服务。指定图商无法满足请求时返回诊断，保留原始选择和数据语义。真实浏览器、授权和瓦片加载按[验证边界](verification.md)分别检查。

### 统一 HTML 请求

在 Skill 根目录执行以下命令。`DATA` 是业务数据文件，`REQUEST.json` 是生成配置。默认类别为 `map`，默认输出为 `html`。

```bash
python3 scripts/build_visual_html.py DATA --spec REQUEST.json --out OUTPUT.html
```

| 数据 | REQUEST.json |
| --- | --- |
| 规范化点 | `{"effect":"points","title":"门店","description":"已核实的门店位置"}` |
| 同一份点数据，指定百度 | `{"domain":"map","provider":"baidu","effect":"points","title":"门店","description":"已核实的门店位置"}` |
| 起终点 | `{"domain":"globe","effect":"flight","title":"全球航线"}` |
| 故事章节 | `{"domain":"scene","effect":"story"}` |

[统一生成器](../scripts/mapdataflow/builder.py)检查输入输出路径、请求类别和底图选项，然后调用所选类别的 `build_from_spec`。各类别决定要加载的运行模块和 HTML 模板。页面生成后还需检查数据和画面。

## 从数据到作品

### 1. 地图数据可视化

`scripts/profile_geo.py` 从 CSV、Excel、JSON 或 GeoJSON 提取字段、坐标和统计信息。数据读取、字段识别、几何检查和摘要位于 `scripts/mapdataflow/data/`。按[选型规则](selection.md)明确指标和聚合方式，再选择[地图组件](map-components.md)。

`src/map/` 将公开组件和底层绘制分开。`gl-components.mjs` 提供七种常用图层，`effects.mjs` 提供九种动效与三维图层。MapLibre 和 Mapbox 共用这 16 个组件。`shared/map-styles.mjs` 根据底图提供方构造样式，`map/options.json` 为 JavaScript 与 Python 提供共享的选项约束。`provider-component.mjs` 管理其他图商的图层、筛选、拾取和销毁。`layers/` 下分别实现 GL、附加效果、原生图层和官方扩展。只有主效果或备选项要求加法叠加时，普通 GL 页面才引入对应渲染模块。

### 2. 地球数据可视化

`globe.createGlobe(host, options)` 创建球体并注入 Globe.GL、Three.js 和可选的 H3。`surface.mjs` 管理六种球面及纹理，`labels.mjs` 负责国家和城市标注的筛选、投影、避让与绘制。`components.mjs` 提供九种数据图层。`motion.mjs` 管理循环动效和首次抬升。`globe.createViz(instance, spec)` 与 `instance.addLayer(spec)` 共用工厂。`runtime.mjs` 按图层 ID 合并同一实例的原生数据与自定义对象，独立处理显隐、更新、拾取与销毁。Python 生成器与 JS 组件共用[参数规则](../src/globe/options.json)。[地球组件](globe-components.md)列出配置、输入和生命周期。

### 3. 场景叙事可视化

| 效果 | 渲染目标 | 数据准备 |
| --- | --- | --- |
| `itinerary` | 已加载的 MapLibre 地图 | [行程](travel-itinerary.md) · `prepare_itinerary.py` 准备每日站点 |
| `story` | 已加载的 MapLibre 地图 | [时间轴](story-timeline.md) · `prepare_story.py` 准备有序事件 |
| `narrative` | `scene.createSceneTarget` 创建的地图、静态图或三维场景 | [镜头](scene-narrative.md) · `prepare_scene.py` 准备镜头，`validate_scene.py` 校验计划 |

三种场景都用 `build_visual_html.py` 生成 HTML。`itinerary` 与 `story` 支持 `--basemap FILE`，`narrative` 支持 `--media-root DIR`，也可使用 `build_scene_video.py` 将同一镜头计划导出为视频工程。

`src/scene/plan.mjs` 校验并采样场景计划，`target.mjs` 创建地图或三维场景，`narrative.mjs` 控制播放与回收。HTML 和视频共用采样逻辑。未绑定图商的镜头计划可在生成阶段选择服务，明确选择冲突时停止生成。

`templates/video/scene/` 使用已有镜头计划，`templates/video/geojson/` 按原始数据和观测时间编排。后者由 `scripts/build_geojson_video.py` 生成。能力清单用 `effects` 表示可视化组件，用 `videoTemplates` 区分两类视频输入。生成的工程分别以 `SceneComposition` 和 `GeoJSONComposition` 为入口，文件名、组件名和渲染命令中的标识保持一致。两类工程共用 `templates/video/shared/` 中的依赖、编译配置和渲染记录脚本。视频依赖只装在生成的工程里。详见[原生 Remotion 叙事](remotion-narratives.md)与[视频验收](video-export.md)。

## 维护边界

1. `src/` 存放可独立导入的 JavaScript 模块。新增组件时在所属类别实现并注册，补齐数据契约、图商能力、生命周期测试和文档。类别间共享的代码放在 `shared/` 或 `providers/`。
2. `scripts/` 顶层仅存放 Python 命令。`scripts/mapdataflow/` 的实现可以被命令、示例和测试导入，内部模块不依赖命令行解析。
3. `templates/html/` 存放页面骨架。生成器按入口解析本地模块的具名导入，依次内嵌依赖，每个模块只加入一次。视频工程按相同依赖关系复制源码。模板插值只执行一轮，数据中的占位符按原文保留。
4. 静态图片存放于 `examples/assets/`。`examples/` 独立维护示例、数据和页面控制，公开页面保留 `examples/maps/` 路径。重建时运行 `npm run examples:build`。
5. `package.json` 的 `files` 列出发布内容，安装器按同一清单复制 Skill 文件。`bin/` 只在安装时使用。运行 `npm test` 检查组件、生成结果、离线打包、安装和浏览器交互。示例与开发测试仅随源码提供。
