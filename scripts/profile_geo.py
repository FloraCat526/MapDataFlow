#!/usr/bin/env python3
"""Profile local geographic data without network calls or coordinate conversion."""

import argparse
import csv
import json
import sys
from pathlib import Path

from mapdataflow.data.profile import profile


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', type=Path)
    parser.add_argument('--out-dir', required=True, type=Path)
    parser.add_argument(
        '--crs',
        choices=('wgs84', 'gcj02', 'bd09', 'unknown'),
        default=None,
        help='Source CRS; never performs coordinate conversion. Unspecified tables remain unknown.',
    )
    parser.add_argument(
        '--delimiter', help='Explicit delimiter: comma, semicolon, tab, pipe or one character; otherwise detect'
    )
    parser.add_argument('--decimal-separator', choices=('.', ','), default='.')
    parser.add_argument('--thousands-separator', help='Explicit grouping separator; grouping is validated')
    parser.add_argument(
        '--number-format-field',
        action='append',
        help='Limit decimal/grouping rules to this column; repeat for multiple columns',
    )
    parser.add_argument(
        '--time-unit',
        choices=('seconds', 'milliseconds'),
        help='Numeric source time unit; never inferred from magnitude',
    )
    parser.add_argument(
        '--crs-override-reason',
        help='Source evidence for correcting a wrong declaration; does not convert coordinates',
    )
    parser.add_argument(
        '--sheet', help='Excel worksheet name; defaults to active sheet and records available sheets.'
    )
    for role in ('lng', 'lat', 'value', 'label', 'category', 'time'):
        parser.add_argument(f'--{role}-field')
    args = parser.parse_args()
    try:
        result = profile(
            args.input,
            args.out_dir,
            args.crs,
            {
                role: getattr(args, f'{role}_field')
                for role in ('lng', 'lat', 'value', 'label', 'category', 'time')
            },
            args.sheet,
            delimiter={'comma': ',', 'semicolon': ';', 'tab': '\t', 'pipe': '|'}.get(
                args.delimiter, args.delimiter
            ),
            decimal_separator=args.decimal_separator,
            thousands_separator=args.thousands_separator,
            time_unit=args.time_unit,
            crs_override_reason=args.crs_override_reason,
            number_format_fields=args.number_format_field,
        )
    except (ValueError, OSError, json.JSONDecodeError, csv.Error) as exc:
        print(f'error: {exc}', file=sys.stderr)
        return 2
    print(
        json.dumps(
            {
                'status': result['status'],
                'dataCrs': result['dataCrs'],
                'counts': result['counts'],
                'outputs': [str(args.out_dir / name) for name in ('profile.json', 'normalized.geojson')],
            },
            ensure_ascii=False,
        )
    )
    return 0


if __name__ == '__main__':
    sys.exit(main())
