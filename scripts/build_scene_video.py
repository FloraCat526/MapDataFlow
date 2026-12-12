#!/usr/bin/env python3
"""Create a standalone Remotion project from an uploaded, validated scene plan."""

import argparse
import json
import subprocess
from pathlib import Path

from mapdataflow.errors import diagnostic
from mapdataflow.scene.plan import PROVIDERS
from mapdataflow.video.project import run_project
from mapdataflow.video.scene import build


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('data', type=Path)
    parser.add_argument('--out-dir', required=True, type=Path)
    parser.add_argument('--provider', choices=PROVIDERS)
    parser.add_argument('--config', type=Path)
    parser.add_argument('--token-env')
    parser.add_argument('--media-root', type=Path)
    parser.add_argument(
        '--install', action='store_true', help='Install the optional video dependencies in the output project'
    )
    parser.add_argument('--render', action='store_true', help='Render the output project to MP4')
    parser.add_argument('--browser-executable', type=Path)
    args = parser.parse_args()
    try:
        result = build(
            args.data,
            args.out_dir,
            provider=args.provider,
            config_path=args.config,
            token_env=args.token_env,
            media_root=args.media_root,
        )
        if args.install or args.render:
            video = run_project(
                args.out_dir,
                install=args.install,
                render=args.render,
                browser_executable=args.browser_executable,
            )
            if video:
                result['video'] = video
                result['verification'] = 'rendered-awaiting-visual-review'
    except (ValueError, TypeError, OSError, subprocess.CalledProcessError) as exc:
        parser.exit(2, diagnostic(exc))
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
