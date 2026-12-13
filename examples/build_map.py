"""Map gallery pages. Some demos add presentation-only controls to a generated map."""

import html
import json
import tempfile
from pathlib import Path

from mapdataflow.builder import build as build_visual
from mapdataflow.bundle import bundle_modules
from mapdataflow.html import inline_json, substitute

ROOT = Path(__file__).resolve().parent

CASES = [
    (
        'flights',
        '新加坡历史航空飞线',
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
        '新加坡出租车快照',
        ['热力', '位置点'],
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


def build_point_glow():
    taxis = json.loads((ROOT / 'data/taxis.json').read_text(encoding='utf-8'))
    snapshot = [f for f in taxis['features'] if f['properties']['snapshot'] == '20']
    point_data = {
        'type': 'FeatureCollection',
        'metadata': {**taxis['metadata'], 'source': {'url': taxis['metadata']['source']}, 'dataCrs': 'wgs84'},
        'features': [
            {
                **feature,
                'id': f'taxi-20-{feature["properties"]["recordIndex"]}',
                'properties': {
                    '__viz': {
                        'label': '出租车位置',
                        'category': None,
                        'value': None,
                        'time': '2026-09-10T19:59:49+08:00',
                    }
                },
            }
            for feature in snapshot
        ],
    }
    base = {
        'effect': 'points',
        'title': '新加坡 · 发光散点',
        'description': '单个晚间快照的可用出租车位置；叠加亮度表示屏幕上点的重叠，不代表订单或需求。',
        'sourceLabel': 'LTA / data.gov.sg · Singapore Open Data Licence 1.0',
        'color': '#38bdf8',
        'pointRadius': 2,
        'opacity': 0.5,
    }
    glow = {**base, 'glow': True, 'glowRadius': 5, 'glowIntensity': 0.18}
    spec = {
        **glow,
        'blendMode': 'additive',
        'alternatives': [
            {**glow, 'title': '新加坡 · 柔光散点'},
            {**base, 'title': '新加坡 · 普通散点'},
        ],
    }
    with tempfile.TemporaryDirectory() as temp:
        data_path = Path(temp) / 'points.geojson'
        spec_path = Path(temp) / 'spec.json'
        data_path.write_text(json.dumps(point_data), encoding='utf-8')
        spec_path.write_text(json.dumps(spec, ensure_ascii=False), encoding='utf-8')
        build_visual(data_path, spec_path, ROOT / 'maps/point-glow.html', overwrite=True)


def build():
    build_housing()
    build_point_glow()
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
    return ['housing', 'point-glow', *(build_case(key).stem for key, *_ in CASES)]
