"""Protect inputs and publish finished HTML without truncating a working page."""
from pathlib import Path
from stat import S_IMODE
from tempfile import TemporaryDirectory

from build_errors import BuildError


def check_output(path, *sources, overwrite=False):
    target = Path(path)
    exists = target.exists()
    if target.is_symlink() or (exists and not target.is_file()) or any(
        target.resolve() == Path(src).resolve() or
        (exists and Path(src).exists() and target.samefile(src))
        for src in sources if src is not None
    ):
        raise BuildError('OUTPUT_CONFLICT', 'Output must not replace an input, directory or symbolic link.',
                         'Use a separate HTML output file.')
    if exists and not overwrite:
        raise BuildError('OUTPUT_EXISTS', 'Output already exists.',
                         'Choose a new filename or explicitly request --overwrite.')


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
