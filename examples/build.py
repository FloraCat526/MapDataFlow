"""Rebuild the whole gallery or a single domain from checked-in data."""

import argparse
import sys
from pathlib import Path
from shutil import copyfile

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT.parent / 'scripts'))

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


def main(domain=None):
    (ROOT / 'assets').mkdir(exist_ok=True)
    (ROOT / 'js').mkdir(exist_ok=True)
    (ROOT / 'maps').mkdir(exist_ok=True)
    copyfile(ROOT.parent / 'assets/brand/mapdataflow.png', ROOT / 'assets/mapdataflow.png')
    for name in [domain] if domain else BUILDERS:
        pages = BUILDERS[name]()
        apply_demo_styles(ROOT, page_names=pages)
        print(f'Built {name} ({len(pages)}): {", ".join(pages)}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--domain', choices=BUILDERS)
    main(parser.parse_args().domain)
