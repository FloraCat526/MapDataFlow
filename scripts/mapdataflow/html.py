"""Protect inputs and publish finished HTML without truncating a working page."""

import json
import re
from pathlib import Path
from stat import S_IMODE
from tempfile import TemporaryDirectory

from mapdataflow.errors import BuildError
from mapdataflow.paths import TEMPLATES

_PLACEHOLDER = re.compile(r'__[A-Z][A-Z0-9_]*?__')


_SCRIPT_ESCAPES = str.maketrans(
    {
        '<': r'\u003c',
        '>': r'\u003e',
        '&': r'\u0026',
        '\u2028': r'\u2028',
        '\u2029': r'\u2029',
    }
)


def inline_json(value):
    """Embed JSON safely in script elements and preserve user text on parse."""
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(',', ':')).translate(
        _SCRIPT_ESCAPES
    )


def read_template(name):
    """Use paths relative to the installed Skill, independent of the working directory."""
    return (TEMPLATES / 'html' / f'{name}.html').read_text(encoding='utf-8').removesuffix('\n')


def substitute(template, values):
    """Render trusted template markers once. Never expand marker text inside user data."""
    required = set(_PLACEHOLDER.findall(template))
    if required != values.keys():
        raise ValueError(f'Template arguments differ: {sorted(required ^ values.keys())}')
    return _PLACEHOLDER.sub(lambda match: values[match[0]], template)


def check_output(path, *sources, overwrite=False):
    target = Path(path)
    exists = target.exists()
    if (
        target.is_symlink()
        or (exists and not target.is_file())
        or any(
            target.resolve() == Path(src).resolve() or (exists and Path(src).exists() and target.samefile(src))
            for src in sources
            if src is not None
        )
    ):
        raise BuildError(
            'OUTPUT_CONFLICT',
            'Output must not replace an input, directory or symbolic link.',
            'Use a separate HTML output file.',
        )
    if exists and not overwrite:
        raise BuildError(
            'OUTPUT_EXISTS',
            'Output already exists.',
            'Choose a new filename or explicitly request --overwrite.',
        )


def write_html(path, document, *, overwrite=False):
    target = Path(path)
    check_output(target, overwrite=overwrite)
    target.parent.mkdir(parents=True, exist_ok=True)
    if overwrite and target.exists():
        mode = S_IMODE(target.stat().st_mode) & 0o777
        with TemporaryDirectory(dir=target.parent) as folder:
            page = Path(folder) / 'page.html'
            page.write_text(document, encoding='utf-8')
            page.chmod(mode)
            page.replace(target)
        return
    payload = document.encode('utf-8')
    with target.open('xb') as handle:
        handle.write(payload)
