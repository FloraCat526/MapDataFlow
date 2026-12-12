#!/usr/bin/env python3
"""Generate one keyless Globe.GL HTML from analyzed WGS84 data."""

import argparse
import json
from pathlib import Path

from mapdataflow.errors import diagnostic
from mapdataflow.globe.inputs import GLOBE_EFFECTS
from mapdataflow.globe.page import build


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('data', type=Path)
    parser.add_argument('--effect', required=True, choices=GLOBE_EFFECTS)
    parser.add_argument('--provider', help='Standalone globe pages currently support globe.gl')
    parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--title', required=True)
    parser.add_argument('--description', default='')
    parser.add_argument('--note', default='')
    parser.add_argument('--credit', default='')
    parser.add_argument('--source-url', default='')
    parser.add_argument('--value-field')
    parser.add_argument('--label-field')
    parser.add_argument('--center', nargs=3, type=float, metavar=('LAT', 'LNG', 'ALT'))
    parser.add_argument('--min-value', type=float)
    parser.add_argument('--max-value', type=float)
    parser.add_argument('--unit', default='')
    parser.add_argument('--count-label')
    parser.add_argument('--overwrite', action='store_true')
    args = parser.parse_args()
    try:
        result = build(
            args.data,
            args.out,
            effect=args.effect,
            title=args.title,
            description=args.description,
            note=args.note,
            credit=args.credit,
            source_url=args.source_url,
            value_field=args.value_field,
            label_field=args.label_field,
            center=args.center,
            min_value=args.min_value,
            max_value=args.max_value,
            unit=args.unit,
            count_label=args.count_label,
            provider=args.provider,
            overwrite=args.overwrite,
        )
    except (ValueError, TypeError, OSError) as error:
        parser.exit(2, diagnostic(error))
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
