"""Resolve local media for narrative web and video output."""

from pathlib import Path
from urllib.parse import urlparse

from mapdataflow.errors import BuildError


def local_media_file(root, value):
    """Return a real local media source or None for a remote URL."""
    parsed = urlparse(value)
    if parsed.scheme in ('http', 'https') and parsed.netloc:
        return None
    relative = Path(value)
    if parsed.scheme or parsed.netloc or relative.is_absolute() or '..' in relative.parts:
        raise BuildError(
            'MEDIA_URL', 'Unsupported media reference.', 'Use HTTPS or a relative file within the media folder.'
        )
    path = root
    for segment in relative.parts:
        path = path / segment
        if path.is_symlink():
            raise BuildError(
                'MEDIA_FILE',
                'Scene media cannot use symbolic links.',
                'Select the actual files with --media-root.',
            )
    if not path.is_file() or root not in path.resolve().parents:
        raise BuildError(
            'MEDIA_FILE',
            'A referenced media file is missing or outside the media folder.',
            'Place referenced media beside the scene, or select --media-root explicitly.',
        )
    return path
