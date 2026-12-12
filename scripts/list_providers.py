#!/usr/bin/env python3
"""Print the built-in provider capabilities for one domain or the entire Skill."""

import argparse
import json

from mapdataflow.providers import CATALOG, DOMAINS


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--domain', choices=DOMAINS)
    args = parser.parse_args()
    print(json.dumps(CATALOG[args.domain] if args.domain else CATALOG, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
