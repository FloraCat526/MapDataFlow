<p align="center">
  <img src="examples/assets/mapdataflow.png" width="104" alt="MapDataFlow">
</p>

<h1 align="center">MapDataFlow</h1>

<p align="center">
  <a href="https://www.dengshiyuan.online/projects/mapdataflow">在线示例中心</a> ·
  <a href="examples/README.md">本地运行示例</a> ·
  <a href="SKILL.md">使用手册</a>
</p>

MapDataFlow 是一款适用于 Codex 和 Claude Code 的地理数据可视化 Skill。上传 CSV、Excel、JSON 或 GeoJSON，用自然语言描述想看什么，就能生成可在浏览器中交互的 HTML 地图、三维地球或地理故事。

## 功能

- **[地图可视化](references/map-components.md)** · 用气泡比较规模，用热力图观察密度，用轨迹回放展示移动过程。支持点阵、卫星等底图。
- **[地球可视化](references/globe-components.md)** · 在球面上用发光散点展示夜间灯光，用飞线连接城市，用热力柱呈现人口分布。
- **[场景叙事](references/scene-narrative.md)** · 按日期编排行程，用时间轴和飞越镜头串联地点，也可通过 Remotion [导出 MP4](references/video-export.md)。

平面地图默认使用 MapLibre + OpenFreeMap，无需申请 API Key。也可指定高德、百度、腾讯、Mapbox 或 Google Maps，所需凭据和支持的图层见[地图服务说明](references/providers.md)。

## 安装

需要 Git、Node.js 20.10+ 和 Python 3.10+。克隆仓库后，按下表选择一条安装命令。

```bash
git clone --depth 1 https://github.com/FloraCat526/MapDataFlow.git
cd MapDataFlow
```

| 工具 | 在仓库根目录运行 | 对话中调用 |
| --- | --- | --- |
| Codex | `node bin/geo-data-viz.mjs install` | `$geo-data-viz` |
| Claude Code | `node bin/geo-data-viz.mjs install --dir ~/.claude/skills` | `/geo-data-viz` |

读取 Excel（XLSX、XLSM）时，另运行 `python3 -m pip install -r requirements-excel.txt`。如果安装后找不到 Skill，请重启对应工具。

## 第一次使用

在 Codex 中附上仓库里的[新加坡行程表](examples/data/travel-itinerary-stops.csv)，输入下面的提示词。

```text
$geo-data-viz 请用这份 CSV 生成新加坡两日游的交互式 HTML 地图，坐标系为 WGS84。
按日期切换行程，按时间给站点编号，点击站点显示到达时间和地点介绍。
用虚线连接同一天的站点，注明虚线仅表示游览顺序。
```

用支持 WebGL 的浏览器打开生成的 HTML，联网加载底图和脚本。可以对照[新加坡两日漫游](https://www.dengshiyuan.online/projects/mapdataflow?case=travel-itinerary)体验交互。

## 示例

| 百万城市的半个世纪 | 地球上的星光 | 飞越阿尔卑斯山 |
| :---: | :---: | :---: |
| [![点阵世界地图上的百万城市](examples/assets/thumbnails/cities.jpg)](https://www.dengshiyuan.online/projects/mapdataflow?case=cities) | [![三维地球上的全球夜间灯光](examples/assets/thumbnails/globe-lights.jpg)](https://www.dengshiyuan.online/projects/mapdataflow?case=globe-lights) | [![阿尔卑斯山的三维地形和山峰标注](examples/assets/thumbnails/mountain-flyover.jpg)](https://www.dengshiyuan.online/projects/mapdataflow?case=mountain-flyover) |

**[查看全部在线示例 →](https://www.dengshiyuan.online/projects/mapdataflow)**

[示例数据来源与许可](examples/SOURCES.md) · [MIT License](LICENSE)
