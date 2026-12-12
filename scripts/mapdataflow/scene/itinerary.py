"""Build a standalone MapLibre travel itinerary from user-supplied itinerary JSON."""

import html
import json
import math
import re
from pathlib import Path

from mapdataflow.basemap import normalize_basemap
from mapdataflow.bundle import bundle_modules
from mapdataflow.coordinates import require_wgs84
from mapdataflow.html import check_output, inline_json, read_template, substitute, write_html
from mapdataflow.paths import ROOT
from mapdataflow.providers import resolve_provider


def validate(data, *, provider=None):
    if not isinstance(data, dict) or not isinstance(data.get('days'), list) or not data['days']:
        raise ValueError('Input must be an itinerary object with nonempty days')
    resolve_provider(domain='scene', effect='itinerary', provider=provider, requested=data.get('provider'))
    require_wgs84(data, optional=True)

    def string(value, name, maximum, *, required=False):
        if value is None and not required:
            return
        if not isinstance(value, str) or len(value) > maximum or required and not value.strip():
            raise ValueError(f'{name} must be text of at most {maximum} characters')

    string(data.get('title'), 'title', 150)
    seen_days, seen_stops = set(), set()

    def coordinate(point):
        if (
            not isinstance(point, list)
            or len(point) != 2
            or any(
                isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) for v in point
            )
        ):
            raise ValueError('Coordinates must be WGS84 [longitude, latitude]')
        if abs(point[0]) > 180 or abs(point[1]) > 85:
            raise ValueError('Coordinates exceed supported Mercator bounds')

    for day in data['days']:
        if not isinstance(day, dict) or not isinstance(day.get('stops'), list) or not day['stops']:
            raise ValueError('Each day needs a nonempty stops array')
        day_id = day.get('id')
        if not isinstance(day_id, str) or not re.fullmatch(r'[A-Za-z][\w-]*', day_id) or day_id in seen_days:
            raise ValueError('Day IDs must be unique and URL-safe')
        string(day_id, 'day.id', 80, required=True)
        seen_days.add(day_id)
        string(day.get('label'), 'day.label', 80)
        if 'color' in day and (
            not isinstance(day['color'], str) or not re.fullmatch(r'#[0-9a-fA-F]{6}', day['color'])
        ):
            raise ValueError('day.color must be #RRGGBB')
        if day.get('date') and (
            not isinstance(day['date'], str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}', day['date'])
        ):
            raise ValueError('day.date must be YYYY-MM-DD')
        for stop in day['stops']:
            if not isinstance(stop, dict):
                raise ValueError('Each stop must be an object')
            stop_id = stop.get('id')
            if (
                not isinstance(stop_id, str)
                or not re.fullmatch(r'[A-Za-z][\w-]*', stop_id)
                or stop_id in seen_stops
            ):
                raise ValueError('Stop IDs must be unique and URL-safe')
            string(stop_id, 'stop.id', 80, required=True)
            seen_stops.add(stop_id)
            string(stop.get('name'), 'stop.name', 120, required=True)
            coordinate(stop.get('coordinates'))
            for field, maximum in (('time', 80), ('tag', 80), ('summary', 1000)):
                string(stop.get(field), f'stop.{field}', maximum)
            if stop.get('details') is not None:
                if not isinstance(stop['details'], list):
                    raise ValueError('stop.details must be an array')
                for detail in stop['details']:
                    if not isinstance(detail, dict):
                        raise ValueError('Each detail must have a label and text')
                    string(detail.get('label'), 'detail.label', 80, required=True)
                    string(detail.get('text'), 'detail.text', 500, required=True)
        route = day.get('route')
        if route is not None:
            if (
                not isinstance(route, dict)
                or route.get('type') != 'LineString'
                or not isinstance(route.get('coordinates'), list)
                or len(route['coordinates']) < 2
            ):
                raise ValueError('day.route must be a LineString with at least two vertices')
            previous = None
            for point in route['coordinates']:
                coordinate(point)
                if previous is not None and abs(point[0] - previous[0]) > 180:
                    raise ValueError('Split paths at the antimeridian before displaying')
                previous = point


def build(data_path, out, *, provider=None, title=None, basemap=None, overwrite=False):
    source, target = Path(data_path), Path(out)
    check_output(target, source, overwrite=overwrite)
    data = json.loads(source.read_text(encoding='utf-8'))
    data = dict(data)
    if title is not None:
        data['title'] = title
    validate(data, provider=provider)
    basemap = normalize_basemap(basemap, theme='light')
    # The embedded module performs the complete schema validation before any layers are added.
    config = inline_json(data)
    component = bundle_modules(ROOT, ('scene/itinerary.mjs', 'shared/basemap.mjs'))
    license_text = (ROOT / 'LICENSE').read_text(encoding='utf-8')
    document = read_template('scene/itinerary')
    replacements = {
        '__LICENSE__': license_text,
        '__TITLE__': html.escape(str(data.get('title') or '旅行规划')),
        '__DATA__': config,
        '__COMPONENT__': component,
        '__BASEMAP__': inline_json(basemap),
    }
    document = substitute(document, replacements)
    write_html(target, document, overwrite=overwrite)
    return target
