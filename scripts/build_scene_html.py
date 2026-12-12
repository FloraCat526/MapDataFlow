#!/usr/bin/env python3
"""Generate an interactive narrative HTML from a validated scene plan."""

import argparse
import json
from pathlib import Path

from mapdataflow.scene.narrative import build
from mapdataflow.scene.plan import PROVIDERS


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('data')
    parser.add_argument('--out', required=True)
    parser.add_argument('--provider', choices=PROVIDERS)
    parser.add_argument('--config', dest='config_path')
    parser.add_argument('--token-env')
    parser.add_argument('--media-root', type=Path)
    parser.add_argument('--theme', choices=('dark', 'light'))
    parser.add_argument('--overwrite', action='store_true')
    args = parser.parse_args()
    try:
        print(
            f'Generated {build(args.data, args.out, provider=args.provider, config_path=args.config_path, token_env=args.token_env, media_root=args.media_root, theme=args.theme, overwrite=args.overwrite)}'
        )
    except (ValueError, TypeError, OSError, json.JSONDecodeError) as error:
        parser.exit(2, f'{error}\n')


if __name__ == '__main__':
    main()
