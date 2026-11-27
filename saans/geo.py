"""Place lookup so ANY Indian city, town or neighbourhood works.

  reverse(lat, lon)  coordinates -> readable name + country (OpenStreetMap Nominatim)
  search(q)          text -> candidate Indian places with coordinates (Open-Meteo geocoding)

Both are cached for a day. Nominatim's usage policy allows ~1 request/second and requires an
identifying User-Agent, so reverse() never calls it more often than that; when throttled or
down it returns None and callers fall back to the nearest known city / raw coordinates.
Names are sanitised before they can reach logs, the UI or an LLM prompt.
"""
from __future__ import annotations

import re
import threading
import time

from . import net
from .cache import TTLCache
from .errors import UpstreamError, ValidationError

NOMINATIM = "https://nominatim.openstreetmap.org/reverse"
OM_GEOCODE = "https://geocoding-api.open-meteo.com/v1/search"
UA = {"User-Agent": "Saans/1.0 (urban air quality assistant; contact via project repo)"}
DAY = 24 * 3600

_rev_cache = TTLCache(DAY, 2048)
_search_cache = TTLCache(DAY, 512)
_lock = threading.Lock()
_last_call = [0.0]

_BAD = re.compile(r"[^\w\s,.'()\-/]", re.UNICODE)
_QUERY_OK = re.compile(r"^[\w\s.'\-]{2,60}$", re.UNICODE)


def clean_name(s, limit: int = 80) -> str:
    if not isinstance(s, str):
        return ""
    return re.sub(r"\s+", " ", _BAD.sub("", s)).strip()[:limit]


def reverse(lat: float, lon: float, clock=time.monotonic) -> dict | None:
    key = (round(lat, 2), round(lon, 2))
    hit = _rev_cache.get(key)
    if hit is not None:
        return hit or None
    with _lock:
        now = clock()
        if now - _last_call[0] < 1.05:      # respect the 1 req/s policy; don't queue
            return None
        _last_call[0] = now
    try:
        data = net.get_json(NOMINATIM, params={
            "format": "jsonv2", "lat": f"{lat:.3f}", "lon": f"{lon:.3f}", "zoom": 12,
            "addressdetails": 1, "accept-language": "en"}, headers=UA, timeout=6)
    except UpstreamError:
        return None
    addr = data.get("address") if isinstance(data, dict) else None
    if not isinstance(addr, dict):
        _rev_cache.set(key, {})              # e.g. open sea: remember "nothing here"
        return None
    cc = str(addr.get("country_code", "")).lower()
    place = next((addr[k] for k in ("city", "town", "village", "municipality", "suburb",
                                     "county", "state_district") if addr.get(k)), "")
    state = addr.get("state") or ""
    place, state = clean_name(place), clean_name(state)
    label = f"{place}, {state}" if place and state and place != state else (place or state)
    result = {"name": label, "city": place, "state": state, "country_code": cc}
    _rev_cache.set(key, result)
    return result if label or cc else None


def search(q) -> list[dict]:
    q = re.sub(r"\s+", " ", q).strip() if isinstance(q, str) else ""
    if len(q) < 2:
        raise ValidationError("Type at least 2 letters.")
    if not _QUERY_OK.match(q):
        raise ValidationError("Use letters only when searching for a place.")
    key = q.lower()
    hit = _search_cache.get(key)
    if hit is not None:
        return hit
    data = net.get_json(OM_GEOCODE, params={"name": q, "count": 10, "language": "en",
                                             "format": "json", "countryCode": "IN"}, headers=UA)
    out, seen = [], set()
    for r in (data.get("results") or []) if isinstance(data, dict) else []:
        if str(r.get("country_code", "")).upper() != "IN":
            continue
        try:
            lat, lon = round(float(r["latitude"]), 4), round(float(r["longitude"]), 4)
        except (KeyError, TypeError, ValueError):
            continue
        name, admin1 = clean_name(r.get("name")), clean_name(r.get("admin1"))
        district = clean_name(r.get("admin2"))
        if not name or (name, admin1, round(lat, 1), round(lon, 1)) in seen:
            continue
        seen.add((name, admin1, round(lat, 1), round(lon, 1)))
        label = ", ".join(p for p in (name, district if district and district != name else "", admin1) if p)
        out.append({"name": name, "state": admin1, "district": district, "label": label,
                    "lat": lat, "lon": lon})
        if len(out) >= 8:
            break
    _search_cache.set(key, out)
    return out
