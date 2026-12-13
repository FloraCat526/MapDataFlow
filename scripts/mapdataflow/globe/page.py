"""Build a Globe.GL page from validated, display-only layer data."""

import html
import json
from pathlib import Path

from mapdataflow.bundle import bundle_modules
from mapdataflow.errors import BuildError
from mapdataflow.globe.inputs import GLOBE_PROVIDER, prepare
from mapdataflow.globe.options import LAYER_KEYS, validate_layer, validate_view
from mapdataflow.html import check_output, inline_json, read_template, substitute, write_html
from mapdataflow.paths import ROOT
from mapdataflow.providers import resolve_keyless, resolve_provider

GLOBE_VERSION = '2.46.2'
THREE_VERSION = '0.185.0'
H3_VERSION = '4.3.0'

OPTION_NAMES = {
    'sourceUrl': 'source_url',
    'countLabel': 'count_label',
    'autoRotate': 'auto_rotate',
    'rotationSpeed': 'rotation_speed',
    'pixelRatio': 'pixel_ratio',
    'fieldOfView': 'field_of_view',
}


def build_from_spec(data_path, spec, out, *, provider, token_env, config_path, overwrite):
    effect = spec.get('effect')
    if 'layers' in spec:
        if (
            not isinstance(spec['layers'], list)
            or not spec['layers']
            or not isinstance(spec['layers'][0], dict)
        ):
            raise ValueError('Globe layers must be a nonempty list of objects')
        if set(spec).intersection((set(LAYER_KEYS) - {'style', 'motion'}) | {'layerStyle'}):
            raise ValueError('Put layer settings inside layers when combining globe effects')
        effect = spec['layers'][0].get('effect')
    for field in ('surface', 'labels'):
        if field in spec and not isinstance(spec[field], dict):
            raise ValueError(f'Expected a {field} object')
    selected = resolve_keyless(
        'globe',
        effect,
        provider=provider,
        requested=spec.pop('provider', None),
        config_path=config_path,
        token_env=token_env,
    )
    if 'layers' not in spec:
        single = {k: spec.pop(k) for k in LAYER_KEYS if k not in ('style', 'motion') and k in spec}
        if 'layerStyle' in spec:
            single['style'] = spec.pop('layerStyle')
        spec['layers'] = [single]
    if set(spec) - {
        'title',
        'description',
        'note',
        'credit',
        'center',
        'style',
        'surface',
        'labels',
        'motion',
        'layers',
        *OPTION_NAMES,
    }:
        raise BuildError('UNSUPPORTED_VISUAL_OPTIONS', 'Unknown globe option.', 'Use globe options only.')
    options = {OPTION_NAMES.get(k, k): v for k, v in spec.items()}
    result = build(data_path, out, provider=selected, overwrite=overwrite, **options)
    return {**result, 'html': str(out.resolve()), 'provider': selected, 'verification': 'pending-browser'}


def _read_layer(data, settings, provider):
    request = dict(settings)
    metric = validate_layer(request)
    effect = request['effect']
    source = request.pop('source', None)
    if source is not None:
        if (
            not isinstance(data, dict)
            or not isinstance(data.get('sources'), dict)
            or source not in data['sources']
        ):
            raise ValueError(f'Unknown globe data source: {source}')
        data = data['sources'][source]
    cleaned = prepare(
        data,
        effect,
        request.pop('valueField', None),
        request.pop('labelField', None),
        provider=provider,
        metric=metric,
    )
    values = (
        [r['value'] for r in cleaned]
        if effect == 'flight'
        else [f['properties']['__viz']['value'] for f in cleaned['features']]
    )
    if effect == 'flight' and isinstance(request.get('style', {}).get('width'), list) and None in values:
        raise ValueError('Variable route widths require flight weights')
    observed = [v for v in values if v is not None]
    if 'filter' in request:
        bounds = request['filter']
        records = cleaned if effect == 'flight' else cleaned['features']
        selected = [
            (record, v)
            for record, v in zip(records, values)
            if v is not None and bounds.get('min', v) <= v <= bounds.get('max', v)
        ]
        if not selected:
            raise ValueError('No records match the globe filter')
        records[:] = [record for record, _ in selected]
        observed = [v for _, v in selected]
    if effect in ('heatmap', 'heat-surface', 'hexagon'):
        # Only the rendered density or H3 cell can be picked. Drop source identifiers and labels.
        for feature in cleaned['features']:
            feature.pop('id', None)
            feature['properties']['__viz'].pop('label', None)
    if effect == 'hexagon' and request.get('style', {}).get('scale', 'sqrt') != 'linear':
        if min([request.get('minValue', 0), *observed]) < 0:
            raise ValueError('Nonlinear hexagon scales require nonnegative weights')
    if effect != 'hexagon' and observed:
        low = request.get('minValue', 0 if effect == 'bubble' else min(observed))
        high = request.get('maxValue', max(observed))
        if high < low:
            raise ValueError('Layer bounds do not overlap the observed domain')
        if (
            request.get('style', {}).get('scale', 'log' if effect == 'choropleth' else 'linear') != 'linear'
            and min(low, min(observed)) < 0
        ):
            raise ValueError('Nonlinear globe scales require nonnegative metrics')
    label = {
        'flight': '条连接',
        'choropleth': f'个区域 · {len(observed)} 个有数值',
        'hexagon': '个原始点',
    }.get(effect, '个数据点')
    return request, cleaned, len(observed) if 'filter' in request else len(values), label


def build(
    data_path,
    out_path,
    *,
    effect=None,
    title='地球数据可视化',
    description='',
    note='',
    credit='',
    source_url='',
    value_field=None,
    label_field=None,
    center=None,
    min_value=None,
    max_value=None,
    unit='',
    count_label=None,
    provider=None,
    overwrite=False,
    style='dots',
    surface=None,
    labels=None,
    auto_rotate=True,
    rotation_speed=0.16,
    motion=True,
    pixel_ratio=1.75,
    field_of_view=50,
    layers=None,
    layer_style=None,
    weight=None,
):
    data_path, out_path = Path(data_path), Path(out_path)
    check_output(out_path, data_path, overwrite=overwrite)
    if not all(isinstance(t, str) for t in (title, description, note, credit, source_url, unit)) or (
        count_label is not None and not isinstance(count_label, str)
    ):
        raise ValueError('Globe titles, description, credits and units must be text')
    if source_url and not source_url.startswith(('https://', 'http://')):
        raise ValueError('source URL must use https:// or http://')
    single = {
        'effect': effect,
        'valueField': value_field,
        'labelField': label_field,
        'minValue': min_value,
        'maxValue': max_value,
        'unit': unit or None,
        'style': layer_style,
        'weight': weight,
    }
    if layers is None:
        layers = [{k: v for k, v in single.items() if v is not None}]
    elif any(v is not None for v in single.values()):
        raise ValueError('Choose one effect or supply layers')
    if not isinstance(layers, list) or not layers or not all(isinstance(item, dict) for item in layers):
        raise ValueError('Expected at least one globe layer')
    data = json.loads(data_path.read_text(encoding='utf-8'))
    primary = layers[0].get('effect')
    resolve_provider(
        domain='globe',
        effect=primary,
        provider=provider,
        requested=data.get('provider') if isinstance(data, dict) else None,
    )
    if center is None:
        center = {'flight': [25, 103, 2.2], 'choropleth': [22, 15, 2.1]}.get(primary, [20, 20, 2.1])
    config = {
        'center': center,
        'style': style,
        'surface': surface if surface is not None else {},
        'autoRotate': auto_rotate,
        'rotationSpeed': rotation_speed,
        'motion': motion,
        'pixelRatio': pixel_ratio,
        'fieldOfView': field_of_view,
    }
    if labels is not None:
        config['labels'] = labels
    validate_view(config)
    specs = []
    datasets = []
    ids = set()
    for layer in layers:
        spec, cleaned, n, caption = _read_layer(data, layer, provider)
        name = spec.setdefault('id', spec['effect'])
        if name in ids:
            raise ValueError(f'Duplicate globe layer ID: {name}')
        ids.add(name)
        if not specs:
            count = n
            count_label = count_label or caption
        if cleaned not in datasets:
            datasets.append(cleaned)
        spec['dataset'] = datasets.index(cleaned)
        specs.append(spec)
    config['layers'] = specs
    # Keep one Three.js module graph for Globe.GL, its examples and our custom layers.
    three = f'https://cdn.jsdelivr.net/npm/three@{THREE_VERSION}'
    imports = {
        'globe.gl': f'https://esm.sh/globe.gl@{GLOBE_VERSION}?bundle&external=three&target=es2022',
        'three': f'{three}/build/three.module.min.js',
        'three/webgpu': f'{three}/build/three.webgpu.min.js',
        'three/tsl': f'{three}/build/three.tsl.min.js',
        'three/examples/jsm/': f'{three}/examples/jsm/',
    }
    effects = [spec['effect'] for spec in specs]
    source = (
        f'<a href="{html.escape(source_url, quote=True)}" target="_blank" rel="noopener noreferrer">{html.escape(credit or "数据来源")}</a>'
        if source_url
        else html.escape(credit)
    )
    h3_loader = (
        f'<script src="https://cdn.jsdelivr.net/npm/h3-js@{H3_VERSION}/dist/h3-js.umd.js"></script>'
        if 'hexagon' in effects
        else ''
    )
    page = substitute(
        read_template('globe'),
        {
            '__TITLE__': html.escape(title),
            '__DESCRIPTION__': html.escape(description),
            '__NOTE__': f'<div class="rule"></div><p class="note">{html.escape(note)}</p>' if note else '',
            '__COUNT__': f'{count:,}',
            '__COUNT_LABEL__': html.escape(count_label),
            '__CREDIT__': source,
            '__DATA__': inline_json(datasets),
            '__CONFIG__': inline_json(config),
            '__EFFECT_LABELS__': inline_json({e: GLOBE_PROVIDER['effectLabels'][e] for e in effects}),
            '__COMPONENT__': bundle_modules(ROOT, ('globe/view.mjs',)),
            '__IMPORTS__': inline_json({'imports': imports}),
            '__H3__': h3_loader,
        },
    )
    license_text = (ROOT / 'LICENSE').read_text(encoding='utf-8')
    page = page.replace('<!doctype html>', f'<!doctype html><!--\n{license_text}\n-->', 1)
    write_html(out_path, page, overwrite=overwrite)
    return {
        'effect': primary,
        'effects': effects,
        'count': count,
        'output': str(out_path),
        'style': style,
        'provider': 'globe.gl',
        'rendererOwner': 'third-party',
        'library': f'globe.gl@{GLOBE_VERSION}',
    }
