"""Validate a common HTML request and delegate to the selected domain."""

from pathlib import Path

from mapdataflow.basemap import read_basemap_file
from mapdataflow.errors import BuildError, read_object
from mapdataflow.globe import page as globe
from mapdataflow.html import check_output
from mapdataflow.map import page as map_page
from mapdataflow.scene import page as scene

BUILDERS = {
    'map': map_page.build_from_spec,
    'globe': globe.build_from_spec,
    'scene': scene.build_from_spec,
}


def build(
    data_path,
    spec_path,
    out,
    *,
    provider=None,
    token_env=None,
    config_path=None,
    basemap_path=None,
    overwrite=False,
):
    out = Path(out)
    check_output(out, data_path, spec_path, config_path, basemap_path, overwrite=overwrite)
    spec = read_object(Path(spec_path), 'Visualization spec')
    domain = spec.pop('domain', 'map')
    if spec.pop('output', 'html') != 'html':
        raise BuildError(
            'UNSUPPORTED_OUTPUT', 'This entry generates HTML.', 'Use the video project generators for video.'
        )
    if basemap_path is not None:
        if domain != 'map' or 'basemap' in spec:
            raise BuildError(
                'BASEMAP_CONFIG',
                'A separate basemap file requires a map without an inline basemap.',
                'Provide the map basemap exactly once.',
            )
        spec['basemap'] = read_basemap_file(basemap_path)
    if not isinstance(domain, str) or domain not in BUILDERS:
        raise BuildError('UNKNOWN_DOMAIN', 'Unknown component domain.', 'Choose map, globe or scene.')
    return BUILDERS[domain](
        Path(data_path),
        spec,
        out,
        provider=provider,
        token_env=token_env,
        config_path=config_path,
        overwrite=overwrite,
    )
