#!/usr/bin/env python3
"""Turn a normalized story or itinerary into editable narrative camera chapters."""

import argparse
import json
from pathlib import Path

from mapdataflow.errors import BuildError, diagnostic, read_object
from mapdataflow.scene.plan import PROVIDERS
from mapdataflow.scene.prepare_narrative import prepare


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('data', type=Path)
    parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--provider', choices=PROVIDERS)
    parser.add_argument(
        '--config', type=Path, help='Select provider-specific camera defaults without copying credentials'
    )
    parser.add_argument('--chapter-seconds', type=float, default=4)
    parser.add_argument(
        '--schematic-links',
        action='store_true',
        help='Explicitly add straight schematic chapter links when route geometry is absent',
    )
    args = parser.parse_args()
    try:
        if args.out.exists():
            raise BuildError('OUTPUT_EXISTS', 'Scene output exists.', 'Choose a new filename.')
        result = prepare(
            read_object(args.data, 'Narrative data'),
            provider=args.provider,
            config=read_object(args.config, 'Authorized config') if args.config else None,
            chapter_seconds=args.chapter_seconds,
            schematic_links=args.schematic_links,
        )
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False), encoding='utf-8')
    except (ValueError, TypeError, OSError) as exc:
        parser.exit(2, diagnostic(exc))
    print(
        json.dumps(
            {
                'scene': str(args.out.resolve()),
                'chapters': len(result['chapters']),
                'routes': len(result['routes']),
                'duration': result['duration'],
            },
            ensure_ascii=False,
        )
    )


if __name__ == '__main__':
    main()
