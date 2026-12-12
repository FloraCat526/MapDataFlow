#!/usr/bin/env python3
"""Create an editable native Remotion + MapLibre project without reducing data to scene.json."""

import argparse
import json
import subprocess
from pathlib import Path

from mapdataflow.errors import diagnostic
from mapdataflow.video.geojson import build
from mapdataflow.video.project import run_project


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('data', type=Path)
    parser.add_argument('--out-dir', required=True, type=Path)
    parser.add_argument('--mode', choices=('overview', 'track', 'events'), default='overview')
    parser.add_argument('--data-crs', choices=('wgs84',))
    parser.add_argument('--provider', help='This native Remotion template currently supports maplibre')
    parser.add_argument('--time-field')
    parser.add_argument('--time-format', choices=('number', 'iso8601'), default='number')
    parser.add_argument('--time-label', default='源数据刻度')
    parser.add_argument('--value-field')
    parser.add_argument('--value-label')
    parser.add_argument('--title', default='地图叙事')
    parser.add_argument('--attribution')
    parser.add_argument('--background', type=Path)
    parser.add_argument('--background-attribution')
    parser.add_argument('--duration', type=float, default=24)
    parser.add_argument('--fps', type=int, default=30)
    parser.add_argument('--width', type=int, default=1280)
    parser.add_argument('--height', type=int, default=720)
    parser.add_argument('--install', action='store_true')
    parser.add_argument('--render', action='store_true')
    parser.add_argument('--browser-executable', type=Path)
    args = parser.parse_args()
    try:
        result = build(
            args.data,
            args.out_dir,
            provider=args.provider,
            mode=args.mode,
            data_crs=args.data_crs,
            time_field=args.time_field,
            time_format=args.time_format,
            time_label=args.time_label,
            value_field=args.value_field,
            value_label=args.value_label,
            title=args.title,
            attribution=args.attribution,
            background_path=args.background,
            background_attribution=args.background_attribution,
            duration=args.duration,
            fps=args.fps,
            width=args.width,
            height=args.height,
        )
        if args.install or args.render:
            video = run_project(
                args.out_dir,
                install=args.install,
                render=args.render,
                browser_executable=args.browser_executable,
            )
            if video:
                result.update(video=video, verification='rendered-awaiting-visual-review')
    except (ValueError, TypeError, OSError, subprocess.CalledProcessError) as exc:
        parser.exit(2, diagnostic(exc))
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
