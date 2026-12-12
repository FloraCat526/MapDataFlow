#!/usr/bin/env python3
"""Validate frame-addressable scene plans and resolve selected provider credentials."""

import argparse
import json
from pathlib import Path

from mapdataflow.scene.plan import PROVIDERS, validate_scene


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('scene')
    parser.add_argument('--provider', choices=PROVIDERS)
    args = parser.parse_args()
    try:
        scene = validate_scene(json.loads(Path(args.scene).read_text(encoding='utf-8')), args.provider)
        print(
            f'Validated {scene["provider"]} scene: {len(scene["chapters"])} chapters, {scene["duration"]} seconds'
        )
    except (ValueError, TypeError, OSError, json.JSONDecodeError) as error:
        parser.exit(2, f'{error}\n')


if __name__ == '__main__':
    main()
