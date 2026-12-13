"""Map gallery pages. Some demos add presentation-only controls to a generated map."""

import html
from pathlib import Path

from mapdataflow.builder import build as build_visual
from mapdataflow.bundle import bundle_modules
from mapdataflow.html import inline_json, substitute

ROOT = Path(__file__).resolve().parent

CASES = [
    (
        'flights',
        '樟宜机场直飞航线',
        ['飞线'],
        [95, 15],
        2,
        '125 条历史连接 · 2014 年航线数据',
        '颜色区分目的地洲，线与终点同色；白点为樟宜机场。点击图例筛选、终点查看机场。流光表示方向；弧线高度为视觉示意，非实际航迹或飞行高度。',
        'OpenFlights · ODbL 1.0 / DbCL 1.0',
    ),
    (
        'quakes',
        '意大利及周边地震事件',
        ['呼吸点', '位置点'],
        [13, 41],
        5.5,
        '190 次地震 · 2025 年快照',
        '颜色表示源震级；不同震级类型未统一。波纹仅为强调，不代表影响范围。',
        'INGV / ISIDe · CC BY 4.0',
    ),
    (
        'taxis',
        '新加坡的出租车',
        ['发光散点', '热力图', '位置点'],
        [103.82, 1.35],
        10,
        '早 / 中 / 晚 · 分别展示可用出租车',
        '相对地点密度，不是出行需求。无车辆 ID，不连接轨迹、不跨时段合计车辆数。',
        'LTA / data.gov.sg · Singapore Open Data Licence 1.0',
    ),
    (
        'highways',
        '美国公路历史事故',
        ['风险色阶', '指标线宽'],
        [-98, 38],
        3,
        '20,592 个道路要素 · 1990—2015 分年数据',
        '青→黄→粉：0 / 50 / 200 死亡人数每千英里；灰色为统计缺失，不作为零。不是当前道路风险预测。',
        'NHTSA / vis.gl 示例数据 · MIT',
    ),
]


def build_case(name):
    """Rebuild one flat-map example without rewriting other gallery pages."""
    case = next((case for case in CASES if case[0] == name), None)
    if case is None:
        raise ValueError(f'Unknown map demo: {name}')
    key, title, modes, center, zoom, summary, note, credit = case
    config = {'id': key, 'modes': modes, 'center': center, 'zoom': zoom}
    if key == 'taxis':
        config['basemap'] = {'style': 'tech-blue'}
    if key == 'quakes':
        # Keep the Alps, Sicily and Malta visible at different gallery sizes.
        imagery_date = '2018-06-01'
        tiles = (
            'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/'
            'MODIS_Terra_CorrectedReflectance_TrueColor/default/'
            + imagery_date
            + '/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg'
        )
        config['bounds'] = [[6, 33.5], [20, 47.5]]
        config['basemaps'] = {
            'imagery': {
                'tiles': [tiles],
                'tileSize': 256,
                'minzoom': 1,
                'maxzoom': 8,
                'attribution': f'<a href="https://earthdata.nasa.gov/gibs">NASA GIBS / MODIS Terra · {imagery_date}</a>',
            }
        }
    replacements = {
        '__LICENSE__': (ROOT.parent / 'LICENSE').read_text(encoding='utf-8'),
        '__TITLE__': html.escape(title),
        '__SUMMARY__': html.escape(summary),
        '__NOTE__': html.escape(note),
        '__CREDIT__': html.escape(credit),
        '__KEY__': key,
        '__CONFIG__': inline_json(config),
        '__CHART__': '<script src="https://unpkg.com/deck.gl@9.1.14/dist.min.js"></script>'
        if key == 'flights'
        else '',
    }
    template = (ROOT / 'templates/map-demo.html').read_text(encoding='utf-8')
    document = substitute(template, replacements)
    destination = ROOT / 'maps' / f'{key}.html'
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(document, encoding='utf-8')
    return destination


def build_housing():
    build_visual(
        ROOT / 'data/housing.geojson', ROOT / 'specs/housing.json', ROOT / 'maps/housing.html', overwrite=True
    )


def build_atlas(key, title, credit):
    template = (ROOT / 'templates/atlas-map.html').read_text(encoding='utf-8')
    page = substitute(template, {
        '__LICENSE__': (ROOT.parent / 'LICENSE').read_text(encoding='utf-8'),
        '__KEY__': key,
        '__TITLE__': html.escape(title),
        '__CREDIT__': html.escape(credit),
    })
    (ROOT / 'maps' / f'{key}.html').write_text(page, encoding='utf-8')
    return key


def build():
    build_housing()
    modules = bundle_modules(
        ROOT.parent, ['shared/basemap.mjs', 'map/effects.mjs', 'map/gl-components.mjs', 'map/view-model.mjs']
    )
    (ROOT / 'js/map-components.js').write_text(
        modules
        + """
const galleryComponents = Object.freeze({...createGlComponents(), ...GL_EFFECTS});
export const createViz = (map, options) => instantiateViz(galleryComponents, map, options);
""",
        encoding='utf-8',
    )
    return [
        'housing', *(build_case(key).stem for key, *_ in CASES),
        build_atlas('storms', '西太平洋风暴路径', 'NOAA IBTrACS · JMA'),
        build_atlas('cities', '百万城市的半个世纪', 'Natural Earth · 城市聚集区'),
    ]
