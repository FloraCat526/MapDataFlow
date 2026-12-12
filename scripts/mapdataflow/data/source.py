"""Read user data and preserve its declared coordinate system."""

import csv
import io
import json
import re

from mapdataflow.data.geometry import GEO_TYPES


def load_input(path, sheet=None, delimiter=None):
    suffix = path.suffix.lower()
    if suffix in {'.xlsx', '.xlsm'}:
        try:
            import openpyxl
        except ImportError as exc:
            raise ValueError(
                'Excel requires optional openpyxl; export CSV or use an environment with openpyxl installed.'
            ) from exc
        book = openpyxl.load_workbook(path, read_only=True, data_only=True)
        if sheet and sheet not in book.sheetnames:
            raise ValueError(f'Sheet {sheet!r} does not exist. Available: {book.sheetnames}')
        tab = book[sheet] if sheet else book.active
        all_rows = tab.iter_rows(values_only=True)
        header = next(all_rows, None)
        if not header:
            raise ValueError('Excel sheet is empty.')
        headers = [str(h).strip() if h is not None else f'column_{i + 1}' for i, h in enumerate(header)]
        check_headers(headers)
        rows = [dict(zip(headers, row)) for row in all_rows if any(v is not None for v in row)]
        selected = tab.title
        sheets = book.sheetnames
        book.close()
        return (
            rows,
            None,
            {
                'format': 'excel',
                'sheet': selected,
                'availableSheets': sheets,
                'rowNumberMeaning': 'data record index starting at 1; blank Excel rows skipped',
            },
        )
    if suffix == '.xls':
        raise ValueError('Legacy .xls is unsupported; export .xlsx or CSV first.')
    raw = path.read_bytes()
    for encoding in ('utf-8-sig', 'gb18030'):
        try:
            text = raw.decode(encoding)
            break
        except UnicodeDecodeError:
            continue
    else:
        raise ValueError('Input is neither UTF-8 nor GB18030. Export a UTF-8 file.')
    if suffix in {'.json', '.geojson'} or text.lstrip().startswith(('{', '[')):
        root = json.loads(text)
        kind = root.get('type') if isinstance(root, dict) else None
        if kind == 'FeatureCollection':
            if not isinstance(root.get('features'), list):
                raise ValueError('FeatureCollection.features must be an array.')
            return root['features'], root, {'format': 'geojson', 'encoding': encoding}
        if isinstance(kind, str) and (kind == 'Feature' or kind in GEO_TYPES):
            feat = root if kind == 'Feature' else {'type': 'Feature', 'geometry': root, 'properties': {}}
            return [feat], root, {'format': 'geojson', 'encoding': encoding}
        records = root
        if isinstance(root, dict):
            keys = [k for k in ('records', 'data') if isinstance(root.get(k), list)]
            if len(keys) != 1:
                raise ValueError(
                    'JSON must be records[], {records:[]}, {data:[]}, or GeoJSON; ambiguous roots require explicit extraction.'
                )
            records = root[keys[0]]
        if not isinstance(records, list):
            raise ValueError('JSON records must be an array.')
        return records, None, {'format': 'json-records', 'encoding': encoding}
    if delimiter is None:
        try:
            delimiter = csv.Sniffer().sniff(text[:8192], delimiters=',\t;|').delimiter
        except csv.Error:
            delimiter = '\t' if suffix == '.tsv' else ','
    if not isinstance(delimiter, str) or len(delimiter) != 1:
        raise ValueError('Delimiter must be one character; use --delimiter tab for TSV.')
    reader = csv.DictReader(io.StringIO(text), delimiter=delimiter)
    if not reader.fieldnames:
        raise ValueError('Input has no header.')
    headers = [h.strip() for h in reader.fieldnames]
    check_headers(headers)
    reader.fieldnames = headers
    rows = []
    for row in reader:
        if None in row:
            row['__parse_error'] = 'more cells than header fields'
            row.pop(None)
        rows.append(row)
    return (
        rows,
        None,
        {
            'format': 'tsv' if delimiter == '\t' else 'csv',
            'delimiter': delimiter,
            'encoding': encoding,
            'rowNumberMeaning': 'data record index starting at 1; header excluded',
        },
    )


def check_headers(headers):
    if len(set(headers)) != len(headers) or any(not h for h in headers):
        raise ValueError(
            'Headers must be nonempty and unique after trimming; rename duplicate/empty columns before profiling.'
        )


def declared_crs(root):
    if not isinstance(root, dict):
        return None
    metadata = root.get('metadata')
    if isinstance(metadata, dict) and metadata.get('dataCrs'):
        return metadata['dataCrs']
    return root.get('crs')


def normalize_crs(value):
    if value is None:
        return None
    if isinstance(value, dict):
        props = value.get('properties')
        if not isinstance(props, dict):
            return 'unknown'
        if value.get('type') == 'name':
            return normalize_crs(props.get('name')) or 'unknown'
        if str(value.get('type')).upper() == 'EPSG':
            return 'wgs84' if str(props.get('code')) == '4326' else 'unknown'
        return 'unknown'
    if not isinstance(value, str):
        return 'unknown'
    text = value.strip().lower()
    aliases = {
        'wgs84': 'wgs84',
        'wgs-84': 'wgs84',
        'wgs 84': 'wgs84',
        'crs84': 'wgs84',
        'ogc:crs84': 'wgs84',
        'epsg:4326': 'wgs84',
        'epsg4326': 'wgs84',
        'gcj02': 'gcj02',
        'gcj-02': 'gcj02',
        'gcj2': 'gcj02',
        'bd09': 'bd09',
        'bd-09': 'bd09',
        'bd9': 'bd09',
    }
    if text in aliases:
        return aliases[text]
    if re.fullmatch(r'urn:ogc:def:crs:epsg:[^:]*:4326', text) or re.fullmatch(
        r'urn:ogc:def:crs:ogc:[^:]*:crs84', text
    ):
        return 'wgs84'
    if re.fullmatch(r'https?://www\.opengis\.net/def/crs/epsg/[^/]+/4326', text) or re.fullmatch(
        r'https?://www\.opengis\.net/def/crs/ogc/[^/]+/crs84', text
    ):
        return 'wgs84'
    return 'unknown'
