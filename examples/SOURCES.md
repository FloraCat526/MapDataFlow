# 数据来源与统计口径

事件与指标示例数据均为快照，不自动更新；在线底图按各服务提供的版本加载。展示不代表来源机构背书。保留本文件与派生 HTML 一起分发。

## 地球上的星光

- 原始影像来自 [NASA Earth Observatory · Black Marble 2016](https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/)，由 Suomi NPP 卫星 VIIRS 观测合成。2026-12-13 读取[全球 3 km 灰度 GeoTIFF](https://assets.science.nasa.gov/content/dam/science/esd/eo/images/imagerecords/144000/144897/BlackMarble_2016_3km_gray_geo.tif)，原始文件 SHA-256 为 `3c1bc09978fa6a7f2c65453460fbd290b66441389f1135c111d699816b59b926`。原始影像见 [NASA 媒体使用指引](https://www.nasa.gov/nasa-brand-center/images-and-media/)，采样与可视化由 MapDataFlow 制作。
- 全球栅格宽 13,500、高 6,750。三个颜色通道相同，取任一通道的灰度。按灰度从高到低遍历 2,070,934 个非零像元，同级按像元索引的固定散列排序。每选一个点就跳过其邻近约 5 个像元半径以内的位置，经度方向按纬度余弦修正间距，跨越 ±180° 时环绕。共保留 100,957 个原始像元中心，无随机补点。
- `data/night-lights.json` 的 `byGray` 用灰度分组，组内存储自西北角起按行排列、从 0 开始的像元索引。令 `x = index % width`、`y = floor(index / width)`，中心经度为 `(x + 0.5) × 360 / width − 180`，纬度为 `90 − (y + 0.5) × 180 / height`。页面显示全部 100,957 个夜光采样点。灰度为 255 的 8,172 个点内嵌在 HTML 中，可点选查看坐标。浏览器从数据文件加载其余灰度为 1 至 254 的点。
- 颜色和光晕用于表现影像相对亮度，闪烁为视觉效果。影像灰度没有物理单位，点数不能代替人口、城市或用电量统计。

## 西太平洋风暴路径

- [NOAA NCEI IBTrACS v04r01](https://www.ncei.noaa.gov/products/international-best-track-archive)，[数据 DOI](https://doi.org/10.25921/82ty-9e16)。2026-12-13 从[近三个风季表](https://www.ncei.noaa.gov/data/international-best-track-archive-for-climate-stewardship-ibtracs/v04r01/access/csv/ibtracs.last3years.list.v04r01.csv)提取历史最佳路径。下载表滚动更新，页面使用固定快照 `data/storms.json`。
- 保留 2023 至 2025 年 WP 主轨迹、JMA 原始报告（IFLAG 第二位为 O），使用 TOKYO_LON、TOKYO_LAT、TOKYO_WIND、TOKYO_GRADE 和 ISO_TIME。只取热带风暴、强热带风暴和台风阶段。每个 SID 计一个系统，按 UTC 排序。各年有 17、26 和 27 个系统，与 [JMA 年度统计](https://www.data.jma.go.jp/typhoon/statistics/generation/generation.html)一致。中文名参考香港天文台[2023 年路径](https://www.hko.gov.hk/tc/publica/tc/tc2023/track.html)、[2024 年名录](https://www.hko.gov.hk/sc/informtc/sound/tcname2024e.html)和[2025 年名录](https://www.hko.gov.hk/sc/informtc/sound/tcname2025e.html)。
- 70 个系统共 1,559 个位置，36 个峰值达到台风级（至少 64 节）。`points` 依次为经度、纬度、最大持续风速（10 分钟平均，节）、UTC 时间。`breaks` 为新段开始下标，从 0 计。路径在降级间隔处断开，孤立点只画位置。各段按起点风速编码。总览流光只指示行进方向，单条回放按时间在线段上插值。数据用于历史回顾。

## 城市聚集区的半个世纪

- [Natural Earth 1∶1000 万 Populated Places](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-populated-places/) v5.1.2，[公有领域条款](https://www.naturalearthdata.com/about/terms-of-use/)。2026-12-13 读取[完整矢量包](https://naturalearth.s3.amazonaws.com/10m_cultural/ne_10m_populated_places.zip)。`data/urban.geojson` 由地球和地图两个视图共用。
- 平面点阵底图采用 [Natural Earth 1∶5000 万海洋面](https://www.naturalearthdata.com/downloads/50m-physical-vectors/50m-ocean/) 的 [v5.1.2 GeoJSON](https://github.com/nvkelso/natural-earth-vector/blob/v5.1.2/geojson/ne_50m_ocean.geojson)。`data/ocean.geojson` 的经纬度保留四位小数，移除原始包围盒。仅用于区分陆地和海洋，适合全球和区域尺度。
- 从 7,342 个地点中保留 POP1950、POP1975、POP2000 三期均为正数的 589 个固定样本。字段由千人乘以 1,000 换算为人。使用同一代表点，名称来自 NAME_ZH 与 NAME_EN，同名地点加地区后缀。数据是城市聚集区人口的历史估计，不能直接当作市辖区人口或全球城市总数。
- 各期达到百万人口的样本依次有 78、181、378 个，达到千万的依次有 2、3、16 个。地图采用跨期固定标尺，点的颜色在千万处饱和，光圈突出千万级地点。球面热力按人口加权，带宽 1.26°，每期按当期最大热度归一化，表示样本空间集聚。跨年人口量级用统一面积标尺的气泡查看。

## 新加坡私人住宅

- 来源：[URA No of Dwelling Units / data.gov.sg](https://data.gov.sg/datasets/d_be71daeab5930f96b90ad2857454d876/view)。访问日期 2026-09-11，许可：[Singapore Open Data Licence 1.0](https://data.gov.sg/open-data-licence)。
- 统计期为 **Q4 2022**。门户文件日期不等于新的住宅普查日期。包括空置和已入住私人住宅，不涵盖全部 HDB 公屋，不表示人口或入住率。
- 原始 83,541 条位置记录汇总为 1,988 个有记录的 250 m 网格，共 458,975 套住宅：有地 73,535 套、非有地 346,010 套、执行共管公寓 39,430 套。
- 上游按 `floor(X_ADDR/250), floor(Y_ADDR/250)` 聚合，网格 ID 保留行列。仓库从 ID 还原 SVY21 / Singapore TM (EPSG:3414) 方格边界，用 pyproj 转换到 WGS84；验证每个上游加权位置在所属网格内、分类总和及全部记录数守恒。不能将加权位置当作方格的几何中心。这里提供转换后的 GeoJSON，重建 HTML 不再需要 pyproj。
- `__viz.value` 是每格全部类型住宅套数；类别是套数最多的住宅类型。筛选“执行共管公寓”选出以该类型为主的网格，显示这些网格**全部类型**住宅之和，而非只统计 EC。网格详情列出类型分项。
- 颜色分级 50 / 150 / 300 / 600 / 1000 套用于视觉比较，无政策等级含义。3D 高度为 0.6 米/套，不是实测楼高。未出现的网格不等于已核实为零；方格不是建筑轮廓或行政边界。
- 上游网格 JSON SHA-256：`a5185c644f043ca7b1b0f3a574756d5d0ea6a807ccd8486a624c19fbeea70a0d`。

## 新加坡出租车快照

Source: [LTA Taxi Availability](https://data.gov.sg/datasets/d_e25662f1a062dd046453926aa284ba64/view), accessed 2026-09-11, under the [Singapore Open Data Licence 1.0](https://data.gov.sg/open-data-licence). Contains information from LTA; this example is not endorsed by LTA.

| Requested Singapore time | Actual observation (+08:00) | Records | Coincident coordinates |
| --- | --- | --- | --- |
| 2026-09-10 08:00 | 07:59:49 | 1,869 | 104 |
| 2026-09-10 14:00 | 13:59:34 | 1,500 | 64 |
| 2026-09-10 20:00 | 19:59:49 | 2,605 | 27 |

API returns a MultiPoint geometry and taxi_count; the script verifies agreement, WGS84 [longitude, latitude], Singapore bounds, finite coordinates and an observation within five minutes before each request. No positions are generated, shifted, rounded or dropped. Coincident coordinates are retained: there is no vehicle ID with which to distinguish co-located vehicles from duplicate records. recordIndex is only an array index, not a vehicle ID. Each record has weight 1. Snapshots are displayed separately with fixed normalization (minWeight 0, maxWeight 1); records across times must not be added to count unique vehicles or form trajectories.

This shows available taxis at the recorded time, not all taxis, passenger demand, orders, or live availability. Heat colors express relative screen-space density, not a calibrated number of taxis per square kilometre.

原始查询：`https://api.data.gov.sg/v1/transport/taxi-availability?date_time=2026-09-10T08:00:00`（将 08 替换为 14 和 20 获取另两份快照）。`data/taxis.json` 保存这三个规范化快照。

The GeoJSON metadata preserves request URLs, exact observation timestamps, counts and input SHA-256 hashes.

## 新加坡历史航空飞线

Contains information from [OpenFlights](https://openflights.org/data.php), available under the [Open Database Licence (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/); individual database contents are available under [DbCL 1.0](https://opendatacommons.org/licenses/dbcl/1-0/). This derived database is distributed under the same ODbL/DbCL terms. Download the machine-readable derivative from `data/flights.json`; `data/flight-source-routes.csv` contains all selected original route rows. The demo provides visible attribution and a data download link.

### Historical scope

OpenFlights states that its route-data provider stopped updates in **June 2014**. This dataset illustrates a historical airport-connection network. It is not a current schedule, flight availability, traffic volume, real-time aircraft position or navigational flight track. Aviation company listings include codeshares and do not indicate frequency.

Source snapshot: [`jpatokal/openflights@4b969f8e91eb800c45f0e0e2355a0fbb93de27e4`](https://github.com/jpatokal/openflights/tree/4b969f8e91eb800c45f0e0e2355a0fbb93de27e4/data), downloaded 2026-09-11. The repository version is not the route-data period.

### Method and validation

- Select `routes.dat` rows with source code SIN and `stops=0`: **408** airline/codeshare records.
- Resolve airport coordinates by OpenFlights airport ID; where ID is missing, require an unambiguous IATA match. Three HYD rows use this fallback. All 408 records resolve.
- Preserve historical destination codes. IST points to airport ID 1701 (Atatürk), whose current airport-table IATA is ISL; do not replace it with the newer IST airport. `currentIata` records the airport-table value separately.
- Merge by destination airport: **125 unique connections** across **40 countries or territories**, retaining airline codes, names and codeshare flags. No routes were invented or randomly sampled.
- Regions: Asia 102, Europe 12, Oceania 10, Africa 1. Regional grouping is for display; this demo groups the Moscow airport in Europe and Istanbul in Asia for a simple four-way selector.
- Every connection has longitude span under 180°. This selection contains no Americas destinations and no date-line crossing; the demo does not invent modern American services to fill the map.
- Current bundled file sizes and SHA-256 hashes are recorded in `manifest.json`.

## 意大利及周边地震事件

Source: INGV FDSN Event service / ISIDe. Retrieved 2026-09-11.

- Query: https://webservices.ingv.it/fdsnws/event/1/query?starttime=2025-01-01&endtime=2026-01-01&minlatitude=35&maxlatitude=48&minlongitude=6&maxlongitude=19&minmagnitude=3&format=text
- Service documentation: https://github.com/INGV/openapi
- Attribution: ISIDe Working Group, Italian Seismological Instrumental and Parametric Database (ISIDe), Istituto Nazionale di Geofisica e Vulcanologia (INGV). https://doi.org/10.13127/ISIDe
- License: CC BY 4.0. https://data.ingv.it/docs/legal-notes.html

`data/quakes.json` contains 190 earthquakes of magnitude >=3 in the 6–19 E / 35–48 N bounding box during 2025. This includes neighboring countries and offshore events; it is not an Italy-only boundary filter. Magnitude types ML (123), Mw (34), Md (33) are preserved, not normalized to a common scale. Times are UTC. Depth is kilometres. Wave radius is a visual symbol, not seismic propagation, hazard or an impact estimate.

### 可切换的卫星底图

`maps/quakes.html` 展示上述 190 次事件，保留原始坐标、震级、震级类型与深度。页面默认使用 OpenFreeMap 深色地图，可通过左下角图层控件切换到卫星图，继续展示同一组地震事件。卫星底图来自 [NASA GIBS](https://nasa-gibs.github.io/gibs-api-docs/)，图层 `MODIS_Terra_CorrectedReflectance_TrueColor`，日期 **2018-06-01**；使用 EPSG:3857 WMTS、`GoogleMapsCompatible_Level9`、256 px JPEG，示例配置 `maxzoom: 8`。这是区域尺度真彩色影像，与 2025 年地震快照日期不同，不是实时或高清城市卫星图，也不用于观察震后变化。

影像使用遵循 [NASA Earthdata 数据使用与引用政策](https://www.earthdata.nasa.gov/engage/open-data-services-software/data-use-policy)和 [GIBS 使用与致谢说明](https://nasa-gibs.github.io/gibs-api-docs/#data-use-guidance-and-acknowledgements)。我们致谢 NASA Earth Science Data and Information System（ESDIS）旗下 GIBS 提供的影像服务；地图保留 NASA GIBS / MODIS Terra 及日期署名。NASA 开放数据政策不替代上述 INGV 数据的 CC BY 4.0 条件。

## 美国公路历史事故

Source files are from [visgl/deck.gl-data](https://github.com/visgl/deck.gl-data/tree/77274a651b73e438edc0999e2f6d41418c9736c0/examples/highway), retrieved on 2026-09-10.

- `roads.json`: 20,592 GeoJSON features, 125,998 paths, 404,879 vertices (12,028,224 bytes).
- `accidents.csv`: 29,342 records for 1990, 1995, 2000, 2005, 2010 and 2015 (546,545 bytes).
- [Upstream MIT license](licenses/highway-LICENSE), Copyright (c) 2017 Uber Technologies, Inc.

The [deck.gl highway example](https://deck.gl/examples/geojson-layer-paths) attributes the underlying accident data to [NHTSA](https://www.nhtsa.gov/). This is a historical demonstration dataset, not current traffic information.

页面直接读取[道路几何](data/highways.json)和[原始事故表](data/accidents.csv)，按 `year` 和 `state-type-id` 关联。公路编号保留字母。每千英里死亡人数按 `fatalities / length × 1000` 计算。未匹配年份或长度无效的路段显示灰色，缺失值和零值分开处理。

## 地球数据可视化的派生数据

- **球面飞线** `maps/globe-flights.html` 复用 `data/flights.json` 的 125 条从新加坡出发的历史机场连接；来源、2014 年数据时效及 ODbL / DbCL 条件同上。颜色表示目的地洲，弧高与流光不表示实际航迹、航班频次或速度。
- **全球人口热力柱** [population-grid.json](data/population-grid.json) 来自 Bondarenko M. 等（2025），WorldPop，英国南安普顿大学，[全球 2024 年人口估算](https://hub.worldpop.org/geodata/summary?id=80030)，[DOI 10.5258/SOTON/WP00845](https://doi.org/10.5258/SOTON/WP00845)，[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。数据使用 [R2025A v1 试行版](https://data.worldpop.org/repo/prj/Global_2015_2030/R2025A/doc/Global2_Release_Statement_R2025A_v1.pdf)，后续版本可能调整估算值。
  - [原始栅格](https://data.worldpop.org/GIS/Population/Global_2015_2030/R2025A/2024/0_Mosaicked/v1/1km_ua/constrained/global_pop_2024_CN_1km_R2025A_UA_v1.tif) 为 WGS84 经纬度坐标，西北角在 180°W、84°N，每像元跨度为 30 角秒。文件 SHA-256 为 `1129c878d2abe9f3a1ef89427a7c74a46d8785c5282c546ee112fd0e41ac4dd4`。
  - 从西北角开始，每 60 × 60 个像元合并为 0.5° × 0.5° 网格，忽略 NoData，格内人口求和后四舍五入至整数。保留估算人口大于零的 50,723 个网格。`cells` 每项按顺序存储经度、纬度和人口。经纬度取各像元中心按人口加权的平均值，保留三位小数。
  - 柱高随格内人数线性增长，色阶按人数的平方根映射，900 万人及以上显示红色。网格面积随纬度变化，跨纬度比较时需注意图中展示的是每格人口总量。
- **全球人口分布的地区查询** [globe-countries.geojson](data/globe-countries.geojson) 中 177 个国家或地区的边界来自 [Natural Earth 1:110m Admin 0](https://www.naturalearthdata.com/downloads/110m-cultural-vectors/)（公共领域）。按 ISO3 关联 [World Bank WDI 2024 年总人口 SP.POP.TOTL](https://data.worldbank.org/indicator/SP.POP.TOTL)。169 个区域有值，其余 8 个保留 `null`。指标遵循世界银行的[开放数据使用条款](https://www.worldbank.org/ext/en/legal/terms-conditions/datasets)。点选陆地显示的统计总量与 WorldPop 的网格估算口径不同，二者可能有差异。边界仅用于小比例尺示意。
- **全球诺贝尔奖得主分布图** [nobel-birthplaces.geojson](data/nobel-birthplaces.geojson) 来自 Nobel Prize Outreach 的 [Nobel Prize API 2.1](https://api.nobelprize.org/2.1/laureates?limit=2000)，于 2026 年 12 月 13 日获取。[API 使用条款](https://www.nobelprize.org/about/terms-of-use-for-api-nobelprize-org-and-data-nobelprize-org/)说明了 CC0 许可及相关条件。本示例独立制作。
  - 统计 1901 至 2026 年的个人得主，包括瑞典中央银行纪念阿尔弗雷德·诺贝尔经济学奖。接口共返回 1,028 个不同的获奖者编号。去掉 28 个组织后，保留 1,000 位个人，含 5 位曾两度获奖的得主。按奖项筛选时，同一人在该类别中只计一次。跨类别获奖者分别计入其获得的各类奖项。
  - 位置取自 `birth.place.cityNow` 字段的经纬度，表示出生地，与国籍、获奖时的任职机构分开。974 位得主的出生地有可用坐标，按相同经纬度合并为 646 个点。26 位缺少坐标的得主保存在 `metadata.unlocated` 中，计入人数并可查看名单。未用国家中心点代替缺失坐标。
  - 各点的 `properties.city` 保留接口地名，`name` 为展示用名称，部分常用地名译为中文。`people` 保存获奖者编号、姓名及每次获奖的年份和类别。位置为地名代表点，精度随原始记录变化。蓝色点按 1 人、2 至 9 人分组，10 人及以上为金色。符号大小按分组缩放。

## 新加坡两日漫游

`data/travel-itinerary.json` 是为了说明旅游规划组件而手工编排的**示例行程**。地名与坐标用于定位展示；日期、时间、文字说明和站点顺序不是公开机构发布的行程数据，也不代表营业时间、可达性或推荐导航路线。未提供道路几何，所以地图虚线仅表示同一天站点的先后关系。示例不调用算路或地理编码服务。

## 故事时间轴

`data/story-timeline.json` 的六个地点坐标取自仓库的 `data/flights.json` 中 OpenFlights 历史机场数据，原始数据库按 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 许可，数据库内容按 [DbCL 1.0](https://opendatacommons.org/licenses/dbcl/1-0/) 许可；该派生点位集随本仓库按相同条件提供。故事章节、日期与叙述为本项目编写的虚构演示，并非真实旅行、历史事件或航班记录。连接线只表示叙事顺序，不表示真实路径或速度；示例不调用算路或地理编码服务。

## 阿尔卑斯山地飞越

- 影像：[SWISSIMAGE 正射航片](https://www.swisstopo.admin.ch/en/orthoimage-swissimage-10)，由瑞士联邦地形局提供。使用 `ch.swisstopo.swissimage / default / current`、EPSG:3857 XYZ、256 px JPEG、0–20 级；配置依据 [WMTS GetCapabilities](https://wmts.geo.admin.ch/EPSG/3857/1.0.0/WMTSCapabilities.xml?lang=en) 和 [XYZ 文档](https://docs.geo.admin.ch/visualize-data/xyz.html)。`current` 是不同采集年份航片的最新可用镶嵌，不是实时卫星图或统一拍摄日期。遵循 [swisstopo OGD 条款](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices)，地图保留可见署名 ©swisstopo。
- 高程：[Mapterhorn DEM](https://mapterhorn.com/data-access/)，[TileJSON](https://tiles.mapterhorn.com/tilejson.json)，Terrarium RGB、512 px。瑞士区域来源为 swissALTI3D，保留 [Mapterhorn 来源署名](https://mapterhorn.com/attribution/)。地形夸张 1.2 倍用于取景。
- 地点：从 [Wikidata EntityData P625](https://www.wikidata.org/wiki/Wikidata:Licensing) 提取六个 WGS84 地点坐标，CC0：格林德瓦 Q64004、小夏戴克 Q869540、艾格峰 Q4425、僧侣峰 Q16525、少女峰山坳 Q665676、少女峰 Q15312。`data/mountain-landmarks.geojson` 保留原始坐标、实体 ID、来源 URL、实体版本及访问日期，没有调用地理编码或路线规划。
- 24 秒、4 个章节的相机中心、倾角、朝向和缩放为镜头关键帧编排，相邻章节首尾连续，业务路线为空；不代表实测飞机 / 无人机轨迹、徒步计划或实际旅行轨迹。通过原生 MapLibre `raster` / `raster-dem` / `setTerrain` 加载航片和真实高程，`NarrativeViz` 播放镜头；组件不提供 DEM 避障或离地高度保证。
- 资源获取日期：2026-10-08。`data/mountain-landmarks.geojson` 保存地点来源，`specs/mountain-flyover.scene.json` 保存地形、影像配置与章节镜头编排；重建入口为 `build_mountain_flyover.py`。

## 地图服务

除上述使用本地海洋面的城市案例外，平面矢量底图使用 MapLibre GL JS 与 OpenFreeMap，页面保留其地图资源所需的归属文字（包含 OpenMapTiles、OpenStreetMap）；地震示例的卫星底图与山地飞越使用上述影像 / DEM 来源。地球示例通过 Globe.GL 和 Three.js 渲染，陆地轮廓与地形纹理的[来源见地球组件](https://github.com/FloraCat526/MapDataFlow/blob/main/references/globe-components.md)。仓库示例默认不含商业图商 Key。数据文件的大小与 SHA-256 见 [manifest.json](manifest.json)。

## 示例中心界面

图标来自 [Phosphor Icons](https://phosphoricons.com/)，以 [MIT 许可](licenses/phosphor-LICENSE)分发。案例缩略图取自相应的交互式可视化，数据、影像和底图来源见上文。
