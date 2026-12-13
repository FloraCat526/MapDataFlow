# MapDataFlow 示例

示例中心收录 13 个主题、15 个交互视图。顶部悬浮标签栏可切换地图可视化、地球可视化和场景叙事。左侧图册可独立滚动，每张预览图的左下角显示案例标题，点击图片即可切换案例。点击目录右缘中间的箭头可收起或展开图册。桌面默认展开，收起后可直接选择窄栏中的缩略图，悬停或键盘聚焦时显示标题。窄屏默认收起，手机竖屏仅保留左侧展开按钮。仓库包含可运行 HTML，无需地图 Key、npm install 或构建。

## 运行

下载 GitHub 仓库（或解压 Download ZIP），进入仓库根目录：

```sh
npm run examples
```

需要 Node.js 20+。访问 http://127.0.0.1:8000/。退出用 Ctrl+C。

端口占用时：

```sh
npm run examples -- --port 8001
```

不使用 Node.js 时，Python 3 也可以：

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory examples
```

SDK、字体和底图瓦片仍需联网；地球示例另从 CDN 加载 Globe.GL、Three.js 和所选纹理。地图空白时先检查网络及页面错误提示，无需申请地图 Key。GitHub 的文件浏览页不会执行 HTML，需下载运行。示例服务器仅监听本机并只提供 examples 目录；不是生产托管服务。

## 地图数据可视化

| 示例 | 数据 | 主要交互 |
| --- | --- | --- |
| [百万城市的半个世纪](maps/cities.html) | Natural Earth，589 个城市聚集区的历史人口估计 | 蓝色点阵底图，按年份比较百万与千万级城市数量，点选光点或排名查看三期人口 |
| [西太平洋风暴路径](maps/storms.html) | NOAA IBTrACS / JMA，2023 至 2025 年 70 个气旋 | 流光指示方向，点选路径按观测时刻回放，可暂停和拖动 |
| [新加坡私人住宅](maps/housing.html) | 1,988 个 250 m 网格，458,975 套私人住宅 | 区域设色 / 3D、类别筛选、点击详情、深浅主题 |
| [新加坡历史航空飞线](maps/flights.html) | 125 条历史连接 | 飞线与目的地 |
| [美国公路历史事故](maps/highways.html) | 20,592 个道路要素 | 风险色阶与指标线宽 |
| [意大利及周边地震事件](maps/quakes.html) | 190 次 2025 年地震 | 呼吸点、位置点、深色地图 / 卫星图切换与点击详情 |
| [新加坡出租车快照](maps/taxis.html) | 早 / 中 / 晚三个快照 | 按 08、14、20 时切换发光散点、热力图和位置点 |

专题示例共用地图组件。风暴路径用 LineViz、FlowViz 与 TrackViz 分开编码风速、方向和位置。城市案例用 PointsViz 与 PulseViz 保持三期标尺一致。出租车用 `HeatmapViz` 和 `PointsViz` 切换密度与位置，`snapshotLabels`、`matchesFeature` 保留单一时段。公路用 `LineViz` 固定跨年度色阶和宽度上限。地震在 `PulseViz` 与 `PointsViz` 之间切换，航空使用 `FlightViz`。业务数据关联、图例和筛选控件由各示例组织。住宅和发光散点则通过统一 HTML 入口重建。


## 地球数据可视化

| 示例 | 数据 | 主要交互 |
| --- | --- | --- |
| [球面航空连接](maps/globe-flights.html) | 125 条历史航线 | 点阵球面、洲别颜色、弧线流光、发光端点 |
| [地球上的星光](maps/globe-lights.html) | NASA Black Marble 2016 全球夜光，100,957 个采样点 | 暖金色星光散点与高亮点坐标查询 |
| [全球人口分布](maps/globe-countries.html) | WorldPop 2024 年人口估算，按 0.5° 网格汇总 | 黄至红的径向热力柱，点选陆地查看世界银行的国家或地区人口总量 |
| [城市人口的峰峦](maps/globe-cities.html) | 与点阵地图共用 1950、1975、2000 年人口样本 | 切换年份查看人口热度，在地图与地球间保留年份 |
| [全球诺贝尔奖得主分布图](maps/globe-nobel.html) | 1901 至 2026 年，1,000 位个人获奖者中有 974 位具备出生地坐标 | 按奖项筛选，金色波纹标出至少 10 位得主的出生地，点选可查看名单、年份和奖项 |

## 场景叙事可视化

| 示例 | 数据 | 主要交互 |
| --- | --- | --- |
| [新加坡两日漫游](maps/travel-itinerary.html) | 2 天、6 站的示例行程 | 总览、日期切换、站点讲解与虚线顺序连接 |
| [沿着海峡，写下六个章节](maps/story-timeline.html) | 6 个机场点位及虚构故事章节 | 时间轴播放、拖动、跳章、轨迹逐段展开 |
| [阿尔卑斯山地飞越](maps/mountain-flyover.html) | 24 秒、4 章节、6 个地标；SWISSIMAGE 航片与真实 DEM | 播放 / 暂停、拖动、跳章与三维地形镜头 |

目录收起后，当前视图会自动调整宽度。在标签栏使用方向键切换分类。点击右上角的设置按钮，可查看制作方法、复制分享链接、单独打开案例或全屏浏览。按 Esc 优先关闭已打开的工具或对话框，再按可收起目录。分享地址保留当前案例及支持的筛选条件。

- `?case=storms&year=2024` 显示 2024 年路径。选择一条路径后，链接会带上该气旋的 SID。
- `?case=cities&year=1975` 和 `?case=globe-cities&year=1975` 对应同一批 1975 年样本。带 `layer=bubble` 的旧链接仍可直接打开气泡图。
- `?case=taxis&time=08&layer=heatmap` 显示早间出租车热力图。
- `?case=globe-flights&region=europe` 筛选飞往欧洲的航线。
- `?case=globe-nobel&prize=physics` 查看物理学奖得主的出生地。出生地下拉菜单也列出缺少坐标的获奖者。

两日漫游由[手工编排的 CSV 站点表](data/travel-itinerary-stops.csv)生成行程 JSON 和 HTML，用来演示上传表格后的转换流程。漫游的时间和说明不是实际出行建议，虚线不代表道路。住宅高度是数量的视觉映射，不是建筑楼高；热力不代表客流。完整来源、许可与转换说明见 [SOURCES.md](SOURCES.md)，它随 HTML 一起分发。

故事时间轴的地点坐标取自仓库中的 OpenFlights 历史机场数据；章节、日期和情节是虚构演示，虚线仅表示叙事顺序，不代表实际行程或速度。

地震示例默认使用深色地图，左下角可切换卫星图；事件与 NASA 底图日期不同，影像显示范围最高使用 8 级瓦片。山地飞越使用 SWISSIMAGE 最新可用正射航片镶嵌，并通过 Mapterhorn 的 swissALTI3D 高程呈现地形；航片不是实时卫星图，镜头关键帧不是实际旅行轨迹。

## 修改与重新生成

`data/` 保存规范化 WGS84 数据，`specs/` 保存效果、字段和布局配置。

修改后在仓库根目录执行：

```sh
python3 examples/build.py
```

以上命令使用 Python 标准库重建 15 个页面和共享脚本。页面输出位置仍为 `maps/`。修改单类示例时，也可以只执行对应命令。

```sh
npm run examples:build -- --domain map    # 地图数据可视化 · build_map.py
npm run examples:build -- --domain globe  # 地球数据可视化 · build_globe.py
npm run examples:build -- --domain scene  # 场景叙事可视化 · build_scene.py
```

山地飞越还支持单独重建。

```sh
python3 examples/build_mountain_flyover.py
```

示例站从 `js/` 加载交互模块，从 `css/` 加载样式，从 `assets/` 加载图片。部分页面需要 `data/` 中的数据。保留整个 `examples/` 目录，通过本地 HTTP 服务运行。分发时保留 `SOURCES.md` 和 `licenses/`。

`js/map-components.js` 由地图构建器从 `src/map/` 生成。修改组件后运行 `npm run examples:build`。山地飞越通过 `js/mountain-playback.mjs` 接入预览和播放控制。

新增案例时，在所属类别的构建模块中接入[对应生成器](../references/architecture.md)，将输出文件名（不含扩展名）加入构建返回值。更新 `catalog.json` 中的主题、视图和分类顺序，把对应的 16∶9 预览图放在 `assets/thumbnails/<id>.jpg`。执行 `npm run examples:build` 生成首页和案例，然后运行 `npm test`。`build_gallery.py` 会读取同目录下的 `templates` 子目录中的 `gallery.html` 模板和目录配置，生成首页。替换数据时重新核对几何、指标、单位和坐标系。

## 导出到个人网站

在仓库根目录执行以下命令，向独立的空目录输出静态文件。

```sh
npm run examples:build -- --export /tmp/mapdataflow-site --base-path /mapdataflow-demos/
```

将导出的目录内容部署在同源的 `/mapdataflow-demos/` 下，把 `/projects/mapdataflow` 内部重写到 `/mapdataflow-demos/index.html`，并保留查询参数。直接从静态目录提供服务时可以省略 `--base-path`。导出包包含案例、资源、公开数据、来源和许可证，排除构建脚本与开发配置。更新网站前对比新旧文件清单，导出命令会保留目标目录中已有的其他文件。

如果案例页面使用 `sandbox allow-scripts` 隔离，需允许它们读取公开模块、地图数据和图片。个人网站对该目录下的 `js/`、`css/`、`data/`、`assets/` 返回跨源读取响应头。外层页面只接受当前内嵌窗口发来的案例状态和允许的筛选值。

## 分发范围

本目录随 GitHub 源码提供；不复制到用户安装的 Skill 目录，不增加 npm Skill 安装体积。页面不包含商业地图凭证，不会上传数据到服务端进行分析。地图服务会接收加载底图资源的普通网络请求。

公路示例同时读取 `data/highways.json` 和 `data/accidents.csv`，按年份与道路编码关联统计。请保留两个文件并通过本地 HTTP 服务运行。点、线、面与呼吸点使用 MapLibre 原生图层；三维流光飞线由 deck.gl 补充。重建命令仍为 `npm run examples:build`。平面组件已统一从 `build_visual_html.py` 与 `createViz` 选择；页面定制效果仍应按具体作品单独验收。

地球示例由 `build_globe.py` 调用 `scripts/mapdataflow/globe/page.py` 生成。通过命令行重建同类作品时，使用 `scripts/build_visual_html.py` 并在配置中指定 `"domain":"globe"`。球面由 Globe.GL 绘制，实际渲染归属为第三方，不是 MapLibre 或任意商业图商的原生图层。组件输入与复用方式见 [地球数据可视化说明](../references/globe-components.md)。弧线与柱高是示意视觉参数；人口为总量，不是密度。球体一次只能显示一个半球，旋转查看另一侧。

航空飞线与地震呼吸点分别通过统一 `createViz` 入口调用 `FlightViz` 和 `PulseViz`。公开类与参数见[类参考手册](../references/class-reference.md)；底层渲染实现由组件内部管理。示例构建时把组件源码打包到 `examples/js/map-components.js`；不要直接修改该生成文件。
