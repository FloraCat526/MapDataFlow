#!/usr/bin/env python3
"""Convert user-supplied ordered points into a story timeline, without routing or geocoding."""

import argparse
import json

from mapdataflow.scene.prepare_story import build


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source')
    parser.add_argument('--out', required=True)
    parser.add_argument('--crs', required=True, choices=['wgs84'])
    for field in ('order', 'id', 'title', 'longitude', 'latitude', 'date', 'chapter', 'summary'):
        parser.add_argument(f'--{field}-field', default=field)
    parser.add_argument('--title', default='故事地图')
    parser.add_argument('--subtitle', default='')
    parser.add_argument('--overwrite', action='store_true')
    args = parser.parse_args()
    try:
        print(
            f'Prepared {build(args.source, args.out, crs=args.crs, order_field=args.order_field, id_field=args.id_field, title_field=args.title_field, lng_field=args.longitude_field, lat_field=args.latitude_field, date_field=args.date_field, chapter_field=args.chapter_field, summary_field=args.summary_field, title=args.title, subtitle=args.subtitle, overwrite=args.overwrite)}'
        )
    except (ValueError, TypeError, OSError, KeyError, json.JSONDecodeError) as error:
        parser.exit(2, f'{error}\n')


if __name__ == '__main__':
    main()
