"""Resolve the local ES modules used by standalone HTML and editable video projects."""

import json
import re
from pathlib import Path

# Named, unaliased imports can share one module scope in a standalone HTML page.
LOCAL_IMPORT = re.compile(
    r"""^import\s+\{\s*\w+(?:\s*,\s*\w+)*\s*,?\s*\}\s+from\s+['"](\.[^'"]+)['"];?[ \t]*\n""",
    re.MULTILINE,
)
JSON_IMPORT = re.compile(
    r"""^import\s+(\w+)\s+from\s+['"](\.[^'"]+\.json)['"]\s+with\s*\{\s*type:\s*['"]json['"]\s*\};?[ \t]*$""",
    re.MULTILINE,
)
UNSUPPORTED = re.compile(r'^\s*(?:import\b|export\s+(?:\*|\{))', re.MULTILINE)


def runtime_modules(root: Path, entries):
    """Return each dependency once, before its importers, restricted to src/."""
    source_dir = (root / 'src').resolve()
    ordered = {}
    visiting = set()

    def visit(path):
        path = path.resolve()
        if source_dir not in path.parents or path.suffix != '.mjs':
            raise ValueError('Runtime imports must resolve to .mjs files inside src/')
        name = path.relative_to(source_dir)
        if name in visiting:
            raise ValueError(f'Circular runtime import: {name}')
        if name in ordered:
            return
        visiting.add(name)

        def inline_data(match):
            asset = (path.parent / match[2]).resolve()
            if source_dir not in asset.parents or asset.suffix != '.json':
                raise ValueError('JSON imports must stay inside src/')
            value = json.loads(asset.read_text(encoding='utf-8'))
            return f'const {match[1]} = {json.dumps(value, separators=(",", ":"), allow_nan=False)};'

        source = JSON_IMPORT.sub(inline_data, path.read_text(encoding='utf-8'))
        if UNSUPPORTED.search(LOCAL_IMPORT.sub('', source)):
            raise ValueError(f'Unsupported import or re-export in runtime module: {name}')
        for match in LOCAL_IMPORT.finditer(source):
            visit(path.parent / match[1])
        visiting.remove(name)
        ordered[name] = source

    for entry in entries:
        visit(source_dir / entry)
    return ordered


def bundle_modules(root: Path, entries) -> str:
    modules = runtime_modules(root, entries)
    combined = '\n'.join(LOCAL_IMPORT.sub('', text) for text in modules.values())
    if '</script' in combined.lower():
        raise ValueError('Visualization code cannot be embedded safely in an inline module.')
    return combined
