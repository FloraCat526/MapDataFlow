"""Generate one keyless Globe.GL HTML from analyzed WGS84 data."""

import html
import json
from pathlib import Path

from mapdataflow.bundle import bundle_modules
from mapdataflow.errors import BuildError
from mapdataflow.globe.inputs import coordinate, prepare, scalar
from mapdataflow.html import check_output, inline_json, read_template, substitute, write_html
from mapdataflow.paths import ROOT
from mapdataflow.providers import resolve_keyless

GLOBE_VERSION = '2.46.2'


OPTION_NAMES = {
    'valueField': 'value_field',
    'labelField': 'label_field',
    'sourceUrl': 'source_url',
    'countLabel': 'count_label',
    'minValue': 'min_value',
    'maxValue': 'max_value',
}


def build_from_spec(data_path, spec, out, *, provider, token_env, config_path, overwrite):
    effect = spec.pop('effect', None)
    selected = resolve_keyless(
        'globe',
        effect,
        provider=provider,
        requested=spec.pop('provider', None),
        config_path=config_path,
        token_env=token_env,
    )
    if set(spec) - {'title', 'description', 'note', 'credit', 'center', 'unit', *OPTION_NAMES}:
        raise BuildError('UNSUPPORTED_VISUAL_OPTIONS', 'Unknown globe option.', 'Use globe options only.')
    options = {OPTION_NAMES.get(key, key): value for key, value in spec.items()}
    options.setdefault('title', '地球数据可视化')
    result = build(data_path, out, effect=effect, provider=selected, overwrite=overwrite, **options)
    return {
        **result,
        'html': str(out.resolve()),
        'provider': selected,
        'effects': [effect],
        'verification': 'pending-browser',
    }


def build(
    data_path,
    out_path,
    *,
    effect,
    title,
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
):
    data_path, out_path = Path(data_path), Path(out_path)
    check_output(out_path, data_path, overwrite=overwrite)
    if not all(isinstance(text, str) for text in (title, description, note, credit, source_url, unit)):
        raise ValueError('Globe titles, descriptions, credit, source URL and units must be text')
    if any(
        value is not None and not isinstance(value, str) for value in (label_field, value_field, count_label)
    ):
        raise ValueError('Globe field names and count labels must be text')
    if source_url and not source_url.startswith(('https://', 'http://')):
        raise ValueError('source URL must use https:// or http://')
    data = prepare(
        json.loads(data_path.read_text(encoding='utf-8')), effect, value_field, label_field, provider=provider
    )
    if center is None:
        center = {'flight': [25, 103, 2.2], 'choropleth': [22, 15, 2.1], 'spikes': [15, 145, 2.2]}[effect]
    if (
        not isinstance(center, (list, tuple))
        or len(center) != 3
        or not coordinate([center[1], center[0]])
        or not scalar(center[2])
        or center[2] <= 0
    ):
        raise ValueError('center must be latitude longitude positive-altitude')
    values = [f['properties']['__viz']['value'] for f in data['features']] if effect != 'flight' else []
    if effect == 'spikes':
        observed_min, observed_max = min(values), max(values)
        explicit_min, explicit_max = min_value is not None, max_value is not None
        min_value = observed_min if min_value is None else min_value
        max_value = observed_max if max_value is None else max_value
        if not scalar(min_value) or not scalar(max_value):
            raise ValueError('spike metric range must be numeric')
        if min_value == max_value and not (explicit_min and explicit_max):
            margin = max(1, abs(observed_min) * 0.1)
            if not explicit_min:
                min_value -= margin
            if not explicit_max:
                max_value += margin
        if min_value >= max_value:
            raise ValueError('spike metric range must increase')
    count = len(data if effect == 'flight' else data['features'])
    populated = (
        sum(feature['properties']['__viz']['value'] is not None for feature in data['features'])
        if effect == 'choropleth'
        else count
    )
    source = (
        f'<a href="{html.escape(source_url, quote=True)}" target="_blank" rel="noopener noreferrer">{html.escape(credit or "数据来源")}</a>'
        if source_url
        else html.escape(credit)
    )
    config = {'effect': effect, 'center': center, 'minValue': min_value, 'maxValue': max_value, 'unit': unit}
    component = bundle_modules(ROOT, ('globe/components.mjs',))
    page = read_template('globe')
    replacements = {
        '__TITLE__': html.escape(title),
        '__DESCRIPTION__': html.escape(description),
        '__NOTE__': f'<div class="rule"></div><p class="note">{html.escape(note)}</p>' if note else '',
        '__COUNT__': f'{count:,}',
        '__COUNT_LABEL__': html.escape(
            count_label
            or {'flight': '条连接', 'choropleth': f'个区域 · {populated} 个有数值', 'spikes': '个事件点'}[
                effect
            ]
        ),
        '__CREDIT__': source,
        '__DATA__': inline_json(data),
        '__CONFIG__': inline_json(config),
        '__COMPONENT__': component,
        '__GLOBE_VERSION__': GLOBE_VERSION,
    }
    page = substitute(page, replacements)
    license_text = (ROOT / 'LICENSE').read_text()
    page = page.replace('<!doctype html>', f'<!doctype html><!--\n{license_text}\n-->', 1)
    write_html(out_path, page, overwrite=overwrite)
    return {
        'effect': effect,
        'count': count,
        'output': str(out_path),
        'provider': 'globe.gl',
        'rendererOwner': 'third-party',
        'library': f'globe.gl@{GLOBE_VERSION}',
    }
