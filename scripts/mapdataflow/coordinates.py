"""Validate coordinate provenance separately from per-provider display decisions."""

from mapdataflow.data.source import normalize_crs
from mapdataflow.errors import BuildError


def require_wgs84(data, *, optional=False):
    """Allow omitted metadata in OD and itinerary formats, never conflicting declarations."""
    metadata = data.get('metadata', {}) if isinstance(data, dict) else None
    source = metadata.get('source', {}) if isinstance(metadata, dict) else {}
    # The gallery also accepts a citation string in place of a profile source object.
    resolution = source.get('crsResolution', {}) if isinstance(source, dict) else {}
    if (
        not isinstance(metadata, dict)
        or metadata.get('dataCrs', 'wgs84' if optional else None) != 'wgs84'
        or metadata.get('status') == 'needs_crs'
        or normalize_crs(data.get('crs')) not in (None, 'wgs84')
        or not isinstance(source, (dict, str))
        or not isinstance(resolution, dict)
        or resolution.get('action') == 'unresolved'
    ):
        raise BuildError(
            'CRS_UNRESOLVED',
            'Input must have verified WGS84 coordinates.',
            'Resolve source CRS conflicts and provide normalized metadata.dataCrs=wgs84.',
        )


def display_geometry(geometry):
    """Only export validated GeoJSON coordinates. Foreign members can contain source records."""
    return {'type': geometry['type'], 'coordinates': geometry['coordinates']}


MAINLAND_DATUM = {'amap': 'gcj02', 'baidu': 'bd09', 'tencent': 'gcj02'}


def target_crs(provider, region=None):
    """Return the display datum, or None when a single-region decision is required."""
    if region not in (None, 'mainland', 'overseas'):
        raise BuildError(
            'INVALID_REGION',
            'Unsupported coordinate region.',
            'Use mainland or overseas for verified single-region data. Split mixed data first.',
        )
    if provider in ('maplibre', 'mapbox', 'google'):
        return 'wgs84'
    if not isinstance(provider, str) or provider not in MAINLAND_DATUM:
        raise BuildError(
            'UNKNOWN_PROVIDER', 'No display datum for this provider.', 'Choose an implemented map provider.'
        )
    if region is None:
        return None
    return MAINLAND_DATUM[provider] if region == 'mainland' else 'wgs84'
