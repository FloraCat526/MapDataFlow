"""Recognize field roles and parse numbers, missing values and dates."""

import datetime as dt
import json
import math
import re
from collections import Counter

MISSING = {'', 'null', 'none', 'nan', 'na', 'n/a', '-'}
ALIASES = {
    'lng': {'lng', 'lon', 'long', 'longitude', '经度', '经度坐标'},
    'lat': {'lat', 'latitude', '纬度', '纬度坐标'},
    'label': {'name', 'label', 'title', '名称', '名字', '地点名称', '城市', 'city'},
    'category': {'category', 'type', 'group', '类别', '分类', '类型', '分组'},
    'time': {'time', 'timestamp', 'date', 'datetime', '时间', '日期', '采集时间'},
    'address': {'address', 'addr', '地址', '详细地址', 'location', '地点', '城市', 'city'},
}


def key_name(value):
    return re.sub(r'[\s_\-]+', '', str(value)).lower()


def missing(value):
    return value is None or (isinstance(value, str) and value.strip().lower() in MISSING)


def number(value, decimal_separator='.', thousands_separator=None):
    if missing(value) or isinstance(value, bool) or isinstance(value, (list, dict)):
        return None
    try:
        if isinstance(value, str):
            value = value.strip()
            if thousands_separator and thousands_separator in value:
                group = re.escape(thousands_separator)
                decimal = re.escape(decimal_separator)
                if not re.fullmatch(rf'[+-]?\d{{1,3}}(?:{group}\d{{3}})+(?:{decimal}\d+)?', value):
                    return None
                value = value.replace(thousands_separator, '')
            if decimal_separator != '.':
                if '.' in value:
                    return None
                value = value.replace(decimal_separator, '.')
        result = float(value)
        return result if math.isfinite(result) else None
    except (ValueError, TypeError, OverflowError):
        return None


def safe_json(value, issues, path=''):
    """Represent invalid JSON nonfinite values as null and retain an audit warning."""
    if isinstance(value, float) and not math.isfinite(value):
        issues.append(path or 'root')
        return None
    if isinstance(value, dict):
        return {str(k): safe_json(v, issues, f'{path}.{k}') for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [safe_json(v, issues, f'{path}[{i}]') for i, v in enumerate(value)]
    if isinstance(value, (dt.datetime, dt.date)):
        return value.isoformat()
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    return str(value)


def quantiles(values):
    vals = sorted(values)
    if not vals:
        return None

    def q(p):
        position = (len(vals) - 1) * p
        lo, hi = math.floor(position), math.ceil(position)
        return vals[lo] + (vals[hi] - vals[lo]) * (position - lo)

    return {'min': vals[0], 'p25': q(0.25), 'p50': q(0.5), 'p75': q(0.75), 'p95': q(0.95), 'max': vals[-1]}


def parse_time(value, time_unit=None):
    if time_unit and number(value) is not None:
        try:
            seconds = number(value) / (1000 if time_unit == 'milliseconds' else 1)
            return dt.datetime.fromtimestamp(seconds, dt.timezone.utc).isoformat().replace('+00:00', 'Z')
        except (ValueError, OverflowError, OSError):
            return None
    if isinstance(value, (dt.datetime, dt.date)):
        value = value.isoformat()
    if not isinstance(value, str) or missing(value):
        return None
    value = value.strip()
    try:
        if re.match(r'^\d{4}-\d{2}-\d{2}(?:$|[T ])', value):
            parsed = dt.datetime.fromisoformat(value.replace('Z', '+00:00'))
            return (
                parsed.astimezone(dt.timezone.utc).isoformat().replace('+00:00', 'Z')
                if parsed.tzinfo
                else parsed.isoformat()
            )
        if re.fullmatch(r'\d{4}/\d{1,2}/\d{1,2}', value):
            return dt.datetime.strptime(value, '%Y/%m/%d').date().isoformat()
    except ValueError:
        pass
    return None


def id_like(field, values):
    name = key_name(field)
    if name in {
        'id',
        'fid',
        'uuid',
        'index',
        '序号',
        '编号',
        '编码',
        '代码',
        '邮编',
        'zipcode',
        'postalcode',
        'adcode',
    }:
        return True
    if (
        re.search(r'(?:^|[_\-\s])(id|code)$', str(field).lower())
        or re.search(r'(?:Id|ID|Code)$', str(field))
        or name.endswith(('编号', '编码', '代码', '邮编'))
    ):
        return True
    strings = [v.strip() for v in values if isinstance(v, str) and not missing(v)]
    return bool(strings) and sum(bool(re.match(r'^0\d+$', v)) for v in strings) / len(strings) > 0.5


def inspect_fields(
    records,
    decimal_separator='.',
    thousands_separator=None,
    time_unit=None,
    time_field=None,
    number_format_fields=None,
):
    fields = sorted({str(k) for row in records if isinstance(row, dict) for k in row})
    stats = {}
    candidates = {role: [] for role in (*ALIASES, 'value')}
    for field in fields:
        values = [row.get(field) for row in records if isinstance(row, dict)]
        present = [v for v in values if not missing(v)]
        local_format = number_format_fields is None or field in number_format_fields
        nums = [
            n
            for v in values
            if (
                n := number(
                    v, decimal_separator if local_format else '.', thousands_separator if local_format else None
                )
            )
            is not None
        ]
        unique = Counter(json.dumps(v, ensure_ascii=False, sort_keys=True, default=str) for v in present)
        identifier = id_like(field, values)
        stat = {
            'nonMissing': len(present),
            'missing': len(values) - len(present),
            'numeric': len(nums),
            'numericInvalid': len(present) - len(nums),
            'unique': len(unique),
            'idLike': identifier,
            'quantiles': quantiles(nums),
        }
        if len(unique) <= 50:
            stat['topValues'] = [{'value': json.loads(v), 'count': c} for v, c in unique.most_common(10)]
        normalized = key_name(field)
        coordinate = False
        for role, aliases in ALIASES.items():
            if normalized in aliases:
                candidates[role].append(field)
                coordinate = coordinate or role in {'lng', 'lat'}
        if (
            present
            and len(nums) / len(present) >= 0.8
            and not identifier
            and not coordinate
            and normalized not in ALIASES['time']
        ):
            candidates['value'].append(field)
        unit = (
            time_unit if field == time_field or (time_field is None and normalized in ALIASES['time']) else None
        )
        times = [t for v in present if (t := parse_time(v, unit)) is not None]
        if times:
            utc = sorted(t for t in times if t.endswith('Z'))
            local = sorted(t for t in times if not t.endswith('Z'))
            stat['time'] = {
                'parseable': len(times),
                'unparseable': len(present) - len(times),
                'examples': times[:3],
                'utcRange': [utc[0], utc[-1]] if utc else None,
                'noTimezoneRange': [local[0], local[-1]] if local else None,
            }
            if len(times) / len(present) >= 0.8 and field not in candidates['time']:
                candidates['time'].append(field)
        if (
            present
            and 2 <= len(unique) <= min(30, max(2, len(present) // 2))
            and not nums
            and field not in candidates['category']
        ):
            candidates['category'].append(field)
        stats[field] = stat
    return stats, candidates
