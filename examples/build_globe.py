"""Globe gallery pages with their data sources, scales and initial cameras."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory

from mapdataflow.globe.options import PLACE_NAMES
from mapdataflow.globe.page import build as build_globe
from mapdataflow.html import inline_json

ROOT = Path(__file__).resolve().parent


def build_night_lights():
    """Embed the brightest pixels for picking. The fainter points use a compact sidecar."""
    raster = json.loads((ROOT / 'data/night-lights.json').read_text(encoding='utf-8'))
    width, height = raster['width'], raster['height']
    cores = []
    for index in raster['byGray']['255']:
        y, x = divmod(index, width)
        lon = (x + 0.5) * 360 / width - 180
        lat = 90 - (y + 0.5) * 180 / height
        cores.append({
            'type': 'Feature',
            'geometry': {'type': 'Point', 'coordinates': [round(lon, 5), round(lat, 5)]},
            'properties': {'name': f'{abs(lat):.2f}°{"N" if lat >= 0 else "S"}  '
                                   f'{abs(lon):.2f}°{"E" if lon >= 0 else "W"}', 'value': 255},
        })
    with TemporaryDirectory() as tmp:
        source = Path(tmp) / 'cores.geojson'
        source.write_text(json.dumps({
            'type': 'FeatureCollection', 'metadata': {'dataCrs': 'wgs84'}, 'features': cores,
        }), encoding='utf-8')
        build_globe(
            source, ROOT / 'maps/globe-lights.html', overwrite=True,
            title='地球上的星光',
            description='从太空看夜晚的地球，灯光沿着海岸与河谷延伸。点选最亮的光点查看坐标。',
            note='亮度取自 2016 年卫星夜光合成图。每个点代表一个采样位置，闪烁仅为视觉效果。',
            credit='NASA Earth Observatory · Black Marble 2016',
            source_url='https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/',
            count_label='个高亮采样点',
            center=[24, 109, 1.82], rotation_speed=0.07,
            labels={'mode': 'countries'},
            style='atlas-dark',
            surface={
                'backgroundColor': '#060e1b', 'landColor': '#142337', 'oceanColor': '#061125',
                'atmosphereColor': '#4f96c9', 'atmosphereAltitude': 0.106,
                'rimColor': '#497da9', 'rimIntensity': 0.54, 'rimPower': 5,
                'bumpScale': 0, 'ambientLight': 0.85, 'directionalLight': 1.55,
            },
            layers=[{
                'id': 'night-cores', 'effect': 'points', 'unit': '灰度', 'minValue': 0, 'maxValue': 255,
                'style': {
                    'colors': ['#8f5728', '#bd7e39', '#e29043', '#f9af58', '#ffe2a5'],
                    'radius': [0.17, 0.88], 'intensity': [0.30, 0.83], 'altitude': 0.00025,
                    'glow': True, 'glowRadius': 3.5, 'glowIntensity': 0.36, 'glowColor': '#f2a751',
                    'falloff': 2.7, 'duration': 4900, 'breathIntensity': 0.22,
                },
            }],
        )


def build():
    pages = []

    def render(page, source, **options):
        build_globe(ROOT / 'data' / source, ROOT / 'maps' / f'{page}.html', overwrite=True, **options)
        pages.append(page)

    render(
        'globe-flights',
        'flights.json',
        effect='flight',
        style='dots',
        labels={'mode': 'cities'},
        surface={
            'backgroundColor': '#071320',
            'landColor': '#77c1fc',
            'oceanColor': '#10223d',
            'dotRadius': 0.21,
            'dotSpacing': 1.65,
            'dotOpacity': 0.9,
            'rimColor': '#509aee',
            'rimIntensity': 0.52,
            'atmosphereAltitude': 0.09,
        },
        auto_rotate=False,
        layer_style={
            'glow': True,
            'glowRadius': 7,
            'glowIntensity': 0.55,
            'width': 1.1,
            'lineOpacity': 0.58,
            'arcScale': 0.20,
            'trailColor': '#fff7ee',
            'originRadius': 3.2,
            'trailWidth': 2.1,
            'trailGlow': 3.5,
            'originColor': '#ffca95',
            'trailLength': 0.13,
            'duration': 3600,
        },
        title='从樟宜飞往世界',
        description='樟宜机场直连全球 125 个机场，其中 102 个位于亚洲。',
        credit='OpenFlights · 2014',
        source_url='https://openflights.org/data.php',
        center=[19, 94, 1.82],
        count_label='条历史连接',
    )
    render(
        'globe-countries',
        'globe-countries.geojson',
        title='全球人口分布',
        labels={'mode': 'none'},
        description='点选陆地可查看所在国家或地区的总人口。',
        credit='WorldPop · University of Southampton · R2025A v1 (CC BY 4.0) · World Bank WDI · Natural Earth',
        source_url='https://hub.worldpop.org/geodata/summary?id=80030',
        count_label='个国家和地区',
        style='satellite-dark',
        center=[34, 63, 2.16], rotation_speed=0.075,
        surface={
            'backgroundColor': '#020519', 'atmosphereColor': '#16689b', 'atmosphereAltitude': 0.06,
            'rimColor': '#0285b4', 'rimIntensity': 0.40, 'rimPower': 7,
            'ambientLight': 3.65, 'directionalLight': 0.55,
        },
        layers=[{
            'id': 'population-regions', 'effect': 'choropleth', 'unit': '人',
            'style': {
                'color': '#0c436a', 'missingColor': '#0c436a', 'strokeColor': '#336589',
                # Keep the polygon faces above the curved terrain for picking.
                'opacity': 0.12, 'height': 0.004,
            },
        }],
    )
    nobel = json.loads((ROOT / 'data/nobel-birthplaces.geojson').read_text(encoding='utf-8'))
    birthplaces = {f['properties']['name'] for f in nobel['features']}
    render(
        'globe-nobel',
        'nobel-birthplaces.geojson',
        title='全球诺贝尔奖得主分布图',
        description='按出生地统计，每位得主只计一次。点选圆点查看获奖名单和年份。',
        note='按个人统计，含经济学奖。多次获奖只计一人。',
        credit='Nobel Prize Outreach · Nobel Prize API 2.1 · 1901–2026',
        source_url='https://api.nobelprize.org/2.1/laureates?limit=2000',
        count_label='个有一位获奖者的出生地',
        style='atlas-light',
        labels={'mode': 'cities', 'cities': sorted(birthplaces & PLACE_NAMES['cities']), 'color': '#113d67'},
        surface={
            'backgroundColor': '#f4f8fe', 'landColor': '#fbfdff', 'oceanColor': '#80cefb',
            'ambientLight': 1.96, 'directionalLight': 1.76, 'bumpScale': 6.4, 'graticules': True,
            'atmosphereColor': '#78b8ff', 'atmosphereAltitude': 0.12,
            'rimColor': '#68bdff', 'rimIntensity': 0.75, 'rimPower': 3.7,
        },
        center=[54, -27, 1.75],
        auto_rotate=False,
        layers=[
            {
                'id': 'nobel-one', 'effect': 'points', 'unit': '人', 'filter': {'max': 1},
                'style': {
                    'radius': 2.25, 'color': '#2889e7', 'strokeWidth': 0.8, 'strokeColor': '#ffffff',
                    'opacity': 0.92,
                },
            },
            {
                'id': 'nobel-several', 'effect': 'points', 'unit': '人', 'filter': {'min': 2, 'max': 9},
                'minValue': 2, 'maxValue': 9,
                'style': {
                    'radius': [3.3, 5.6], 'color': '#174bc3', 'strokeWidth': 0.95, 'strokeColor': '#ffffff',
                    'altitude': 0.006,
                },
            },
            {
                'id': 'nobel-many', 'effect': 'pulse', 'unit': '人', 'filter': {'min': 10},
                'minValue': 10, 'maxValue': 55,
                'style': {
                    'radius': [6.2, 10.5], 'scale': 'sqrt', 'color': '#ef8708',
                    'strokeWidth': 1.2, 'strokeColor': '#fffdf3', 'altitude': 0.013,
                    'pulse': True, 'rings': 3, 'pulseRadius': 30, 'duration': 2880,
                    'glow': True, 'glowRadius': 8, 'glowIntensity': 0.3, 'breathIntensity': 0.24,
                },
            },
        ],
    )
    # The shared renderer only embeds coordinates and numeric labels. Keep the public
    # roster in this example so filters and details work without an extra API request.
    roster = {
        'places': {f['id']: f['properties']['people'] for f in nobel['features']},
        'unlocated': nobel['metadata']['unlocated'],
    }
    page = ROOT / 'maps/globe-nobel.html'
    tag = f'<script type="application/json" id="nobel-roster">{inline_json(roster)}</script>'
    page.write_text(page.read_text(encoding='utf-8').replace('</head>', tag + '</head>', 1), encoding='utf-8')
    render(
        'globe-cities',
        'urban.geojson',
        title='城市人口的峰峦',
        labels={'mode': 'cities'},
        style='satellite-day',
        surface={
            'backgroundColor': '#04091b', 'atmosphereColor': '#487fdd', 'atmosphereAltitude': 0.11,
            'rimColor': '#4784df', 'rimPower': 5.8, 'rimIntensity': 0.39,
            'ambientLight': 1.28, 'directionalLight': 1.32,
        },
        center=[12, 98, 1.85],
        auto_rotate=False,
        layers=[
            {
                'effect': 'heat-surface', 'valueField': 'p2000', 'weight': 'value',
                'style': {
                    'bandwidth': 1.26, 'height': 0.17, 'heightScale': 'sqrt', 'sharpness': 1.8,
                    'threshold': 0.045, 'scale': 'sqrt', 'intensity': 1.28, 'opacity': 0.96,
                    'riseDuration': 1450,
                    'colors': [
                        '#0c1966', '#143abf', '#0d71f9', '#148bff', '#159df2', '#16b8f0',
                        '#28edff', '#6bf3ff', '#ffde71', '#ff9420', '#fc401c', '#f20b26',
                    ],
                },
            },
            {
                'effect': 'bubble', 'valueField': 'p2000', 'unit': '人', 'visible': False,
                'minValue': 0, 'maxValue': 34450000,
                'style': {
                    'radius': [0.5, 22], 'colors': ['#5cd1ff', '#82acff', '#c397ff', '#ffc5f0'],
                    'glow': True, 'glowRadius': 10, 'glowIntensity': 0.45, 'duration': 3600,
                    'breathIntensity': 0.63, 'opacity': 0.9,
                },
            },
        ],
        description='峰高表示 589 个城市聚集区在当年的相对人口热度。',
        count_label='个城市聚集区样本',
        credit='Natural Earth · Populated Places 5.1.2',
        source_url='https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-populated-places/',
    )
    build_night_lights()
    pages.append('globe-lights')
    return pages
