"""Create an editable native Remotion + MapLibre project without reducing data to scene.json."""

import datetime as dt
import hashlib
import json
import math
import re
import tempfile
from pathlib import Path

from mapdataflow.coordinates import require_wgs84
from mapdataflow.errors import BuildError, read_object
from mapdataflow.paths import ROOT
from mapdataflow.providers import resolve_provider
from mapdataflow.video.project import copy_video_project

ISO_TIME = re.compile(r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$')
DEPTHS = {'Point': 0, 'MultiPoint': 1, 'LineString': 1, 'MultiLineString': 2, 'Polygon': 2, 'MultiPolygon': 3}


def fail(code, message, suggestion):
    raise BuildError(code, message, suggestion)


def finite(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def geometry_points(geometry, latitude_limit=85):
    if not isinstance(geometry, dict) or geometry.get('type') not in DEPTHS:
        fail(
            'GEOJSON_GEOMETRY',
            'Unsupported or missing GeoJSON geometry.',
            'Use Point, MultiPoint, LineString, MultiLineString, Polygon or MultiPolygon.',
        )

    def walk(value, depth):
        if not isinstance(value, list) or not value:
            fail(
                'GEOJSON_COORDINATES',
                'Geometry coordinates must be nonempty arrays.',
                'Repair the source geometry.',
            )
        if depth:
            for child in value:
                yield from walk(child, depth - 1)
        else:
            if (
                len(value) not in (2, 3)
                or not all(finite(v) for v in value)
                or not (-180 <= value[0] <= 180 and -latitude_limit <= value[1] <= latitude_limit)
            ):
                fail(
                    'GEOJSON_COORDINATES',
                    f'Expected finite WGS84 longitude/latitude within ±180° / ±{latitude_limit}°.',
                    'Confirm the source CRS; transform coordinates before using this MapLibre template.',
                )
            yield value[:2]

    yield from walk(geometry.get('coordinates'), DEPTHS[geometry['type']])


def validate_data(data, crs=None, *, background=False):
    if (
        data.get('type') != 'FeatureCollection'
        or not isinstance(data.get('features'), list)
        or not data['features']
    ):
        fail(
            'GEOJSON_DATA',
            'Expected a nonempty GeoJSON FeatureCollection.',
            'Convert the supplied records to GeoJSON and retain their properties.',
        )
    metadata = data.get('metadata') or {}
    if not isinstance(metadata, dict):
        fail(
            'GEOJSON_METADATA',
            'metadata must be an object.',
            'Use metadata.dataCrs="wgs84" for verified WGS84 data.',
        )
    declared = metadata.get('dataCrs')
    if declared not in (None, 'wgs84') or data.get('crs') is not None:
        fail(
            'DATA_CRS',
            'Conflicting or legacy CRS declaration.',
            'Transform and explicitly declare verified WGS84 coordinates first.',
        )
    if declared != 'wgs84' and crs != 'wgs84':
        fail(
            'DATA_CRS',
            'The input CRS is not explicitly confirmed.',
            'Use metadata.dataCrs="wgs84" or --data-crs wgs84 after checking the source.',
        )
    # An explicit --data-crs supplies the missing declaration without mutating the source.
    require_wgs84({**data, 'metadata': {**metadata, 'dataCrs': declared or crs}})
    points = []
    for feature in data['features']:
        if (
            not isinstance(feature, dict)
            or feature.get('type') != 'Feature'
            or not isinstance(feature.get('properties', {}), (dict, type(None)))
        ):
            fail(
                'GEOJSON_FEATURE',
                'Invalid GeoJSON feature or properties.',
                'Preserve features as GeoJSON objects.',
            )
        points.extend(geometry_points(feature.get('geometry'), latitude_limit=90 if background else 85))
    return points


def source_time(feature, field, time_format):
    value = (feature.get('properties') or {}).get(field)
    if time_format == 'number':
        if finite(value):
            return value
    elif isinstance(value, str) and ISO_TIME.fullmatch(value):
        try:
            return dt.datetime.fromisoformat(value.replace('Z', '+00:00')).timestamp() * 1000
        except ValueError:
            pass
    fail(
        'TIME_FIELD',
        f'Invalid source time in properties.{field}.',
        'Use finite numeric values with --time-format number, or ISO 8601 with an explicit Z/offset (up to millisecond precision).',
    )


def fitted_camera(points, width, height):
    xs = [(p[0] + 180) / 360 for p in points]
    ys = [(1 - math.asinh(math.tan(math.radians(p[1]))) / math.pi) / 2 for p in points]
    dx, dy = max(xs) - min(xs), max(ys) - min(ys)
    zoom = max(
        0,
        min(
            10,
            math.log2(width * 0.62 / (512 * max(dx, 1e-6))),
            math.log2(height * 0.62 / (512 * max(dy, 1e-6))),
        ),
    )
    return {
        'center': [
            (min(xs) + max(xs)) * 180 - 180,
            math.degrees(math.atan(math.sinh(math.pi * (1 - min(ys) - max(ys))))),
        ],
        'zoom': zoom,
        'pitch': 0,
        'bearing': 0,
    }


def build(
    data_path,
    out_dir,
    *,
    provider=None,
    mode='overview',
    data_crs=None,
    time_field=None,
    time_format='number',
    time_label='源数据刻度',
    value_field=None,
    value_label=None,
    title='地图叙事',
    attribution=None,
    background_path=None,
    background_attribution=None,
    duration=24,
    fps=30,
    width=1280,
    height=720,
):
    data_path, out_dir = Path(data_path), Path(out_dir)
    data = read_object(data_path, 'GeoJSON')
    selected = resolve_provider(
        domain='scene',
        effect='narrative',
        video_template='geojson',
        output='video',
        provider=provider,
        requested=data.get('provider'),
    )
    points = validate_data(data, data_crs)
    if mode not in ('overview', 'track', 'events') or time_format not in ('number', 'iso8601'):
        fail(
            'NARRATIVE_MODE',
            'Unknown narrative mode or time format.',
            'Choose overview, track or events with number or iso8601 time.',
        )
    if (
        not finite(duration)
        or not 1 <= duration <= 3600
        or not isinstance(fps, int)
        or isinstance(fps, bool)
        or not 1 <= fps <= 120
    ):
        fail('VIDEO_TIMING', 'Invalid duration or fps.', 'Use 1–3600 seconds and an integer fps from 1–120.')
    if any(
        not isinstance(n, int) or isinstance(n, bool) or not 100 <= n <= 7680 or n % 2 for n in (width, height)
    ):
        fail(
            'VIDEO_DIMENSIONS',
            'H.264 dimensions must be even integers from 100–7680.',
            'Use e.g. --width 1280 --height 720.',
        )
    frames = max(2, math.ceil(duration * fps))
    source_domain = None
    if mode != 'overview':
        if not time_field or any(f['geometry']['type'] != 'Point' for f in data['features']):
            fail(
                'TIME_SERIES',
                'Track/events require Point features and --time-field.',
                'Bind the actual observation/event time property; do not use row numbers as time.',
            )
        ordered = sorted(data['features'], key=lambda f: source_time(f, time_field, time_format))
        source_domain = [
            source_time(ordered[0], time_field, time_format),
            source_time(ordered[-1], time_field, time_format),
        ]
        if mode == 'track' and any(
            abs(b['geometry']['coordinates'][0] - a['geometry']['coordinates'][0]) > 180
            for a, b in zip(ordered, ordered[1:])
        ):
            fail(
                'ANTIMERIDIAN_TRACK',
                'Split the track at the antimeridian before using this starter.',
                'Retain original points and author separate route segments in GeoJSONComposition.jsx.',
            )
    if value_field and any(
        (f.get('properties') or {}).get(value_field) is not None
        and (
            isinstance((f.get('properties') or {})[value_field], (dict, list, bool))
            or isinstance((f.get('properties') or {})[value_field], (int, float))
            and not finite((f.get('properties') or {})[value_field])
        )
        for f in data['features']
    ):
        fail(
            'VALUE_FIELD',
            'The selected display value must be text or a finite number.',
            'Choose a source metric and provide its meaning/unit with --value-label.',
        )
    if value_field and not value_label:
        fail(
            'VALUE_LABEL',
            'A metric needs a display label including its meaning/unit.',
            'Supply --value-label for the explicitly selected metric.',
        )
    if value_field and (
        mode == 'overview'
        or not any((f.get('properties') or {}).get(value_field) is not None for f in data['features'])
    ):
        fail(
            'VALUE_BINDING',
            'A displayed observation metric requires time-series mode and an existing source field.',
            'Use track/events with the actual source property, or author an explicitly defined aggregate in GeoJSONComposition.jsx.',
        )
    background = None
    if background_path:
        background = read_object(Path(background_path), 'Background GeoJSON')
        validate_data(background, data_crs, background=True)
        if not background_attribution:
            fail(
                'BACKGROUND_ATTRIBUTION',
                'Local background needs source attribution.',
                'Supply --background-attribution from the actual source.',
            )
    config = {
        'title': title,
        'mode': mode,
        'fps': fps,
        'durationInFrames': frames,
        'width': width,
        'height': height,
        'timeField': time_field,
        'timeFormat': time_format,
        'timeLabel': time_label,
        'timeDomain': source_domain,
        'valueField': value_field,
        'valueLabel': value_label,
        'camera': fitted_camera(points, width, height),
        'attribution': attribution or f'Source: {data_path.name}',
        'backgroundAttribution': background_attribution
        or '© OpenFreeMap © OpenMapTiles © OpenStreetMap contributors',
    }
    if out_dir.exists():
        fail(
            'OUTPUT_EXISTS',
            'The project directory already exists.',
            'Choose a new directory; edit an existing Composition in place instead of regenerating over it.',
        )
    out_dir.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.mapdataflow-geojson-video-', dir=out_dir.parent) as temporary:
        stage = Path(temporary) / 'project'
        copy_video_project(ROOT, stage, 'geojson')
        for name, content in [
            ('data.json', data),
            ('background.json', background),
            ('project-config.json', config),
        ]:
            (stage / 'src' / name).write_text(
                json.dumps(content, ensure_ascii=False, allow_nan=False), encoding='utf-8'
            )
        manifest = {
            'schemaVersion': 1,
            'engine': 'remotion',
            'template': 'geojson',
            'provider': selected,
            'mode': mode,
            'duration': frames / fps,
            'fps': fps,
            'width': width,
            'height': height,
            'features': len(data['features']),
            'dataSha256': hashlib.sha256(data_path.read_bytes()).hexdigest(),
            'sourceFile': data_path.name,
            'timeDomain': source_domain,
            'video': 'out/story.mp4',
            'verification': 'pending-render',
            'authoring': 'Editable baseline; adapt GeoJSONComposition.jsx to the requested story before final delivery.',
        }
        (stage / 'video-manifest.json').write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf-8'
        )
        stage.rename(out_dir)
    return {
        'project': str(out_dir.resolve()),
        **manifest,
        'commands': ['npm install', 'npm run browser', 'npm run studio', 'npm run still', 'npm run render'],
    }
