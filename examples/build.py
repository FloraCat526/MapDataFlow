"""Rebuild the whole gallery or a single domain from checked-in data."""

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT.parent / 'scripts'))

from build_gallery import build as build_gallery, export_site
from style_demos import apply_demo_styles


def build_map():
    from build_map import build

    return build()


def build_globe():
    from build_globe import build

    return build()


def build_scene():
    from build_scene import build

    return build()


BUILDERS = {'map': build_map, 'globe': build_globe, 'scene': build_scene}


def main(domain=None, export=None, base_path=''):
    (ROOT / 'js').mkdir(exist_ok=True)
    (ROOT / 'maps').mkdir(exist_ok=True)
    for name in [domain] if domain else BUILDERS:
        pages = BUILDERS[name]()
        apply_demo_styles(ROOT, page_names=pages)
        print(f'Built {name} ({len(pages)}): {", ".join(pages)}')
    (ROOT / 'index.html').write_text(build_gallery(), encoding='utf-8')
    if export:
        export_site(export, base_path)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--domain', choices=BUILDERS)
    parser.add_argument('--export', type=Path, help='Write the browser-only package to this directory')
    parser.add_argument('--base-path', default='', help='Public directory for a rewritten entry URL')
    args = parser.parse_args()
    if args.domain and args.export:
        parser.error('Export requires a full build')
    if args.base_path and not args.export:
        parser.error('--base-path requires --export')
    main(**vars(args))
