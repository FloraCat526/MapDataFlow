"""Resolve the local ES modules used by standalone HTML and editable video projects."""

import re
from pathlib import Path

# Named, unaliased imports can share one module scope in a standalone HTML page.
LOCAL_IMPORT = re.compile(
    r"""^import\s+\{\s*\w+(?:\s*,\s*\w+)*\s*,?\s*\}\s+from\s+['"](\.[^'"]+)['"];?[ \t]*\n""",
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
        source = path.read_text(encoding='utf-8')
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
