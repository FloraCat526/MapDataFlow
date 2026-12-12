#!/usr/bin/env python3
"""Build a standalone MapLibre travel itinerary from user-supplied itinerary JSON."""

import argparse
import json
from pathlib import Path

from mapdataflow.basemap import read_basemap_file
from mapdataflow.html import check_output
from mapdataflow.scene.itinerary import build


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('data', help='Itinerary JSON created from the user-provided files')
    parser.add_argument('--out', required=True)
    parser.add_argument('--provider', help='Standalone pages currently support maplibre')
    parser.add_argument('--title')
    parser.add_argument(
        '--basemap', type=Path, help='JSON basemap configuration with authorized imagery/DEM resources'
    )
    parser.add_argument('--overwrite', action='store_true')
    args = parser.parse_args()
    try:
        check_output(args.out, args.basemap, overwrite=args.overwrite)
        result = build(
            args.data,
            args.out,
            provider=args.provider,
            title=args.title,
            basemap=read_basemap_file(args.basemap),
            overwrite=args.overwrite,
        )
    except (ValueError, TypeError, OSError, json.JSONDecodeError) as error:
        parser.exit(2, f'{error}\n')
    print(f'Generated {result}; inspect route semantics and browser rendering before delivery.')


if __name__ == '__main__':
    main()
