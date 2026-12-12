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
        title='全球人口分布',
        description='2024 年各国总人口，球面颜色按对数色阶呈现。',
        note='无数据地区显示为灰色；颜色表示人口总量，不代表人口密度。',
        credit='World Bank WDI · Natural Earth',
        source_url='https://data.worldbank.org/indicator/SP.POP.TOTL',
        center=[20, 20, 1.9],
        unit='人',
        count_label='个国家或地区 · 169 个有数据',
    )
    render(
        'globe-earthquakes',
        'globe-quakes.geojson',
        effect='spikes',
        title='全球地震事件',
        description='USGS 历史月度快照中震级 M 4.5 及以上的事件。',
        note='',
        credit='USGS Earthquake Catalog',
        source_url='https://earthquake.usgs.gov/earthquakes/feed/',
        center=[15, 145, 1.9],
        min_value=4.5,
        max_value=6.7,
        unit='M',
        count_label='次地震事件',
    )
    return pages
