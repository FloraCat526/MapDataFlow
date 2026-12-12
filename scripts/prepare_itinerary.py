#!/usr/bin/env python3
"""Turn user-supplied stops and optional routes into a verified itinerary JSON."""

import argparse
import csv
import json

from mapdataflow.scene.prepare_itinerary import build


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', help='CSV/TSV/JSON stop rows or Point GeoJSON')
    parser.add_argument('--out', required=True)
    parser.add_argument(
        '--crs', required=True, help='Verified source coordinate system; this tool accepts only wgs84'
    )
    parser.add_argument('--day-field', default='day')
    parser.add_argument('--order-field', default='order')
    parser.add_argument('--name-field', default='name')
    parser.add_argument('--lng-field', default='longitude')
    parser.add_argument('--lat-field', default='latitude')
    parser.add_argument('--id-field')
    parser.add_argument('--time-field')
    parser.add_argument('--tag-field')
    parser.add_argument('--summary-field')
    parser.add_argument('--day-label-field')
    parser.add_argument('--date-field')
    parser.add_argument('--detail-field', action='append', default=[], metavar='LABEL=FIELD')
    parser.add_argument('--routes', help='Optional LineString GeoJSON with day identifier in properties')
    parser.add_argument('--route-day-field')
    parser.add_argument('--single-day', action='store_true', help='Treat every stop as one day')
    parser.add_argument(
        '--row-order', action='store_true', help='Use input row order instead of an order column'
    )
    parser.add_argument('--title', default='旅行规划')
    parser.add_argument('--overwrite', action='store_true')
    args = parser.parse_args()
    try:
        fields = []
        for item in args.detail_field:
            if '=' not in item or not all(part.strip() for part in item.split('=', 1)):
                raise ValueError('--detail-field must be LABEL=FIELD')
            fields.append(tuple(part.strip() for part in item.split('=', 1)))
        result = build(
            args.source,
            args.out,
            crs=args.crs,
            day_field=args.day_field,
            order_field=args.order_field,
            name_field=args.name_field,
            lng_field=args.lng_field,
            lat_field=args.lat_field,
            id_field=args.id_field,
            time_field=args.time_field,
            tag_field=args.tag_field,
            summary_field=args.summary_field,
            day_label_field=args.day_label_field,
            date_field=args.date_field,
            detail_fields=fields,
            routes=args.routes,
            route_day_field=args.route_day_field,
            single_day=args.single_day,
            row_order=args.row_order,
            title=args.title,
            overwrite=args.overwrite,
        )
    except (ValueError, OSError, json.JSONDecodeError, csv.Error) as error:
        parser.exit(2, f'{error}\n')
    schematic = sum(len(day['stops']) > 1 and 'route' not in day for day in result['days'])
    print(
        f'Prepared {len(result["days"])} days and {sum(len(day["stops"]) for day in result["days"])} stops; '
        f'{schematic} day(s) have schematic connections. Wrote {args.out}.'
    )


if __name__ == '__main__':
    main()
