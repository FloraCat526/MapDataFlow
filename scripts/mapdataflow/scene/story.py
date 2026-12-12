"""Build a standalone narrative map from verified WGS84 story events."""

import html
import json
import math
import re
from datetime import date
from pathlib import Path

from mapdataflow.basemap import normalize_basemap
from mapdataflow.bundle import bundle_modules
from mapdataflow.coordinates import require_wgs84
from mapdataflow.html import check_output, inline_json, read_template, substitute, write_html
from mapdataflow.paths import ROOT
from mapdataflow.providers import resolve_provider


def validate(data, *, provider=None):
    if not isinstance(data, dict) or not isinstance(data.get('events'), list) or not data['events']:
        raise ValueError('Story requires a nonempty events array')
    resolve_provider(domain='scene', effect='story', provider=provider, requested=data.get('provider'))
    require_wgs84(data)
    if len(data['events']) > 1000:
        raise ValueError('Story supports at most 1000 events in one standalone HTML')

    def string(value, field, limit, required=False):
        if value is None and not required:
            return
        if not isinstance(value, str) or len(value) > limit or required and not value.strip():
            raise ValueError(f'{field} must be text of at most {limit} characters')

    def point(value):
        if (
            not isinstance(value, list)
            or len(value) != 2
            or any(
                isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) for v in value
            )
        ):
            raise ValueError('Coordinates must be WGS84 [longitude, latitude]')
        if abs(value[0]) > 180 or abs(value[1]) > 85:
            raise ValueError('Coordinates exceed Mercator bounds')

    string(data.get('title'), 'title', 150)
    string(data.get('subtitle'), 'subtitle', 180)
    seen = set()
    previous = None
    last_date = None
    for index, event in enumerate(data['events']):
        if not isinstance(event, dict):
            raise ValueError('Each event must be an object')
        event_id = event.get('id')
        string(event_id, 'event.id', 80, True)
        if not re.fullmatch(r'[A-Za-z][\w-]*', event_id) or event_id in seen:
            raise ValueError('Event IDs must be unique and URL-safe')
        seen.add(event_id)
        string(event.get('title'), 'event.title', 120, True)
        point(event.get('coordinates'))
        for field, limit in (('chapter', 80), ('summary', 1000)):
            string(event.get(field), f'event.{field}', limit)
        stamp = event.get('date')
        if stamp:
            string(stamp, 'event.date', 32)
            try:
                if date.fromisoformat(stamp).isoformat() != stamp:
                    raise ValueError()
            except ValueError:
                raise ValueError('event.date must be a real YYYY-MM-DD date') from None
            if last_date and stamp < last_date:
                raise ValueError('Dates must follow event order')
            last_date = stamp
        details = event.get('details', [])
        if not isinstance(details, list):
            raise ValueError('event.details must be an array')
        for detail in details:
            if not isinstance(detail, dict):
                raise ValueError('Details must have label and text')
            string(detail.get('label'), 'detail.label', 80, True)
            string(detail.get('text'), 'detail.text', 500, True)
        route = event.get('routeFromPrevious')
        if index == 0 and route is not None:
            raise ValueError('First event cannot have routeFromPrevious')
        if route is not None:
            if (
                not isinstance(route, dict)
                or route.get('type') != 'LineString'
                or not isinstance(route.get('coordinates'), list)
                or len(route['coordinates']) < 2
            ):
                raise ValueError('routeFromPrevious must be a LineString')
            points = route['coordinates']
            for vertex in points:
                point(vertex)
            if any(abs(vertex[0] - points[j - 1][0]) > 180 for j, vertex in enumerate(points) if j):
                raise ValueError('Split antimeridian routes before displaying')
            if any(abs(a - b) >= 0.000001 for a, b in zip(points[0], previous['coordinates'])) or any(
                abs(a - b) >= 0.000001 for a, b in zip(points[-1], event['coordinates'])
            ):
                raise ValueError('Route endpoints must match adjacent event coordinates')
        elif previous and abs(previous['coordinates'][0] - event['coordinates'][0]) > 180:
            raise ValueError('Split antimeridian schematic connections before displaying')
        previous = event


def build(data_path, out, *, provider=None, basemap=None, overwrite=False):
    source, target = Path(data_path), Path(out)
    check_output(target, source, overwrite=overwrite)
    data = json.loads(source.read_text(encoding='utf-8'))
    validate(data, provider=provider)
    basemap = normalize_basemap(basemap, theme='light')
    config = inline_json(data)
    component = bundle_modules(ROOT, ('scene/story.mjs', 'shared/basemap.mjs'))
    license_text = (ROOT / 'LICENSE').read_text(encoding='utf-8')
    document = read_template('scene/story')
    replacements = {
        '__LICENSE__': license_text,
        '__TITLE__': html.escape(data.get('title') or '故事地图'),
        '__DATA__': config,
        '__COMPONENT__': component,
        '__BASEMAP__': inline_json(basemap),
    }
    document = substitute(document, replacements)
    write_html(target, document, overwrite=overwrite)
    return target
