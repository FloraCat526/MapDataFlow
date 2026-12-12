"""Keep the bundled demo panels compact without changing exported map templates."""

import re
from pathlib import Path

LINK = '<link rel="stylesheet" href="../css/demo-panels.css">'
STANDARD = {'housing', 'point-glow'}


def apply_demo_styles(root: Path, *, page_names=None):
    for page in (root / 'maps').glob('*.html'):
        name = page.stem
        # The flyover uses its own full-screen controls and poster.
        if name == 'mountain-flyover':
            continue
        if page_names is not None and name not in page_names:
            continue
        kind = (
            'standard'
            if name in STANDARD
            else 'globe'
            if name.startswith('globe-')
            else 'itinerary'
            if name == 'travel-itinerary'
            else 'story'
            if name == 'story-timeline'
            else 'map-demo'
        )
        document = page.read_text(encoding='utf-8')
        # Keep compact styling scoped to bundled pages, rather than export templates.
        document = re.sub(r'(<html\b[^>]*?)\sdata-demo-kind="[^"]*"', r'\1', document, count=1)
        document = re.sub(r'<html\b', f'<html data-demo-kind="{kind}"', document, count=1)
        if LINK not in document:
            if '</head>' in document:
                document = document.replace('</head>', LINK + '</head>', 1)
            else:
                document = document.replace('</style>', '</style>' + LINK, 1)
        page.write_text(document, encoding='utf-8')


if __name__ == '__main__':
    apply_demo_styles(Path(__file__).resolve().parent)
