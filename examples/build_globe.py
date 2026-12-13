"""Globe gallery pages with their data sources, scales and initial cameras."""

from pathlib import Path

from mapdataflow.globe.page import build as build_globe

ROOT = Path(__file__).resolve().parent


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
        layer_style={
            'glow': True,
            'glowRadius': 6,
            'glowIntensity': 0.55,
            'width': 0.9,
            'trailColor': '#fff7ee',
            'originRadius': 3.2,
            'trailWidth': 2.1,
            'trailGlow': 3.5,
            'originColor': '#ffca95',
            'trailLength': 0.13,
            'duration': 3600,
        },
        title='全球航空连接',
        description='从新加坡出发的历史航线，按目的地洲着色。',
        note='弧线表示机场连接关系，飞行高度与动效均为视觉示意。',
        credit='OpenFlights · 2014',
        source_url='https://openflights.org/data.php',
        center=[16, 103, 1.9],
        count_label='条历史连接',
    )
    render(
        'globe-countries',
        'globe-countries.geojson',
        effect='choropleth',
        style='atlas-dark',
        surface={'bumpScale': 0},
        title='全球人口分布',
        description='2024 年各国总人口，球面颜色按对数色阶呈现。',
        note='颜色表示人口总量，灰色表示数据缺失。',
        credit='World Bank WDI · Natural Earth',
        source_url='https://data.worldbank.org/indicator/SP.POP.TOTL',
        center=[20, 20, 1.9],
        unit='人',
        count_label='个国家或地区 · 169 个有数据',
    )
    render(
        'globe-earthquakes',
        'globe-quakes.geojson',
        style='atlas-dark',
        layers=[
            {
                'effect': 'heatmap',
                'weight': 'count',
                'style': {'bandwidth': 1.75, 'intensity': 1.6, 'opacity': 0.92},
            },
            {
                'effect': 'column',
                'valueField': 'mag',
                'filter': {'min': 6},
                'minValue': 6,
                'maxValue': 6.7,
                'unit': 'M',
                'style': {
                    'glow': True,
                    'glowRadius': 11,
                    'glowIntensity': 0.7,
                    'tipRadius': 2.25,
                    'colors': ['#cb8eac', '#ffb79a', '#fff1df'],
                    'height': [0.045, 0.19],
                    'radius': 0.24,
                    'sides': 8,
                    'riseDelay': 120,
                },
            },
        ],
        title='全球地震事件',
        description='USGS 历史月度快照中震级 M 4.5 及以上的事件。',
        note='色带表示相对事件密度，热力柱标出 M ≥ 6 的地震，柱高表示震级。',
        credit='USGS Earthquake Catalog',
        source_url='https://earthquake.usgs.gov/earthquakes/feed/',
        center=[13, 157, 1.85],
        count_label='次地震事件',
    )
    return pages
