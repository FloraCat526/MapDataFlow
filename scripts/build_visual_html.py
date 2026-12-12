#!/usr/bin/env python3
"""Build an HTML map, globe or narrative from profiled data and a visual spec."""

import argparse
import json
from pathlib import Path

from mapdataflow.builder import build
from mapdataflow.errors import diagnostic
from mapdataflow.providers import SERVICES


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('data', type=Path)
    parser.add_argument(
        '--spec', required=True, type=Path, help='JSON request with domain (map, globe or scene) and effect'
    )
    parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--provider', choices=sorted(SERVICES))
    parser.add_argument('--token-env')
    parser.add_argument('--config', type=Path)
    parser.add_argument(
        '--basemap', type=Path, help='Basemap JSON for a map, itinerary or story instead of spec.basemap'
    )
    parser.add_argument(
        '--media-root',
        type=Path,
        help='Local images and audio for scene/narrative (default: scene file directory)',
    )
    parser.add_argument('--overwrite', action='store_true', help='Replace the existing output explicitly')
    args = parser.parse_args()
    try:
        result = build(
            args.data,
            args.spec,
            args.out,
            provider=args.provider,
            token_env=args.token_env,
            config_path=args.config,
            basemap_path=args.basemap,
            media_root=args.media_root,
            overwrite=args.overwrite,
        )
    except (ValueError, TypeError, KeyError, OSError) as exc:
        parser.exit(2, diagnostic(exc))
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
