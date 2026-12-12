"""Compatibility entry for the original extended map and globe demos."""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT.parent / 'scripts'))
from build_map import CASES, build_case, build_extended  # Keep the original module exports.
from build_globe import build as build_globes
from style_demos import apply_demo_styles


def main():
    (ROOT / 'assets').mkdir(exist_ok=True)
    (ROOT / 'maps').mkdir(exist_ok=True)
    pages = [*build_extended(), *build_globes()]
    apply_demo_styles(ROOT, page_names=pages)


if __name__ == '__main__':
    main()
