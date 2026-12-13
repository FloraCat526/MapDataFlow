"""Build a portable, static showcase from a single catalog of topics and views."""

import html
import json
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PUBLIC_DIRS = {
    'assets': {'.jpg', '.png', '.svg', '.webp', '.avif', '.woff2'},
    'css': {'.css'},
    'js': {'.js', '.mjs'},
    'maps': {'.html'},
}


def icon(name):
    return f'<svg aria-hidden="true"><use href="assets/icons.svg#{name}"></use></svg>'


def build(base_path=''):
    if base_path and not re.fullmatch(r'/(?:[a-zA-Z0-9_-]+/)*', base_path):
        raise ValueError('Use an absolute directory such as /mapdataflow-demos/')
    catalog = json.loads((ROOT / 'catalog.json').read_text(encoding='utf-8'))
    categories = catalog['categories']
    if [group['id'] for group in categories] != ['map', 'globe', 'scene']:
        raise ValueError('Expected map, globe and scene in tab order')
    views = {}
    for key, topic in catalog['topics'].items():
        for file in [topic['data'], topic.get('extraData', topic['data'])]:
            if Path(file).name != file or not (ROOT / 'data' / file).is_file():
                raise ValueError(f'Missing data for {key}: {file}')
        for name, view in topic['views'].items():
            if not re.fullmatch('[a-z0-9-]+', name) or name in views:
                raise ValueError(f'Invalid or duplicate example ID: {name}')
            if not (ROOT / 'assets' / 'thumbnails' / f'{name}.jpg').is_file():
                raise ValueError(f'Missing cover for {name}')
            views[name] = view
    order = [name for group in categories for name in group['cases']]
    if sorted(order) != sorted(views) or catalog['default'] not in views:
        raise ValueError('Each view must appear exactly once in the gallery')
    tabs, panels = [], []
    for group in categories:
        key = group['id']
        active = catalog['default'] in group['cases']
        tabs.append(
            f'<button role="tab" id="{key}-tab" aria-controls="{key}-cases" '
            f'aria-selected="{str(active).lower()}" tabindex="{0 if active else -1}">'
            f'{icon(key)}{html.escape(group["label"])}</button>'
        )
        cards = []
        for name in group['cases']:
            cards.append(
                f'<a class="case" href="maps/{name}.html" data-id="{name}">'
                f'<span class="case-cover"><img src="assets/thumbnails/{name}.jpg" '
                f'alt="" width="800" height="450" loading="lazy" decoding="async"></span>'
                f'<strong>{html.escape(views[name]["title"])}</strong></a>'
            )
        hidden = '' if active else ' hidden'
        panels.append(
            f'<div class="case-items" id="{key}-cases" aria-labelledby="{key}-tab" '
            f'role="tabpanel"{hidden}>\n' + '\n'.join(cards) + '\n</div>'
        )
    template = (ROOT / 'templates' / 'gallery.html').read_text(encoding='utf-8')
    raw = json.dumps(catalog, ensure_ascii=False, separators=(',', ':')).replace('<', r'\u003c')
    page = template.replace('__BASE__', f'<base href="{base_path}">' if base_path else '')
    page = page.replace('__TABS__', '\n'.join(tabs)).replace('__PANELS__', '\n'.join(panels))
    return page.replace('__CATALOG__', raw)


def export_site(destination, base_path):
    """Write only browser assets, published data and their attributions."""
    destination = Path(destination).resolve()
    if destination == ROOT or ROOT in destination.parents:
        raise ValueError('Export outside the example sources')
    page = build(base_path)
    paths = [Path('SOURCES.md'), Path('manifest.json')]
    for folder, suffixes in PUBLIC_DIRS.items():
        paths.extend(
            path.relative_to(ROOT)
            for path in (ROOT / folder).rglob('*')
            if path.suffix in suffixes and not path.name.startswith('.') and path.is_file()
        )
    paths.extend(path.relative_to(ROOT) for path in (ROOT / 'licenses').glob('*-LICENSE'))
    data = json.loads((ROOT / 'manifest.json').read_text(encoding='utf-8'))['data']
    paths.extend(Path(record['file']) for record in data)
    for path in paths:
        source = (ROOT / path).resolve()
        if ROOT not in source.parents or path.is_absolute() or '..' in path.parts:
            raise ValueError(f'Invalid public file: {path}')
        target = destination / path
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)
    shutil.copyfile(ROOT.parent / 'LICENSE', destination / 'LICENSE')
    (destination / 'index.html').write_text(page, encoding='utf-8')
