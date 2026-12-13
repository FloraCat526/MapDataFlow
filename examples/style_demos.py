"""Keep the bundled demo panels compact without changing exported map templates."""

import re
from pathlib import Path

LINK = (
    '<link rel="stylesheet" href="../css/demo-panels.css">'
    '<script src="../js/demo-frame.js"></script>'
)
GLOBE_PANELS = {
    'globe-flights': 'routes',
    'globe-lights': 'night',
    'globe-countries': 'population',
    'globe-cities': 'urban',
    'globe-nobel': 'nobel',
}


def apply_demo_styles(root: Path, *, page_names=None):
    for page in (root / 'maps').glob('*.html'):
        name = page.stem
        if page_names is not None and name not in page_names:
            continue
        kind = (
            'mountain'
            if name == 'mountain-flyover'
            else 'standard'
            if name == 'housing'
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
        resources = LINK
        if kind == 'globe':
            resources += '<script src="../js/globe-demo.js" defer></script>'
        if name in GLOBE_PANELS:
            # Scope the panel before the shared globe finishes loading.
            document = document.replace('<section class="panel"', f'<section class="panel {GLOBE_PANELS[name]}"', 1)
        if resources not in document:
            if '</head>' in document:
                document = document.replace('</head>', resources + '</head>', 1)
            else:
                document = document.replace('</style>', '</style>' + resources, 1)
        page.write_text(document, encoding='utf-8')


if __name__ == '__main__':
    apply_demo_styles(Path(__file__).resolve().parent)
