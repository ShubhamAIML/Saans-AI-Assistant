"""Air-quality data providers. Every function returns real upstream data or raises
ProviderError - nothing here ever fabricates a value.

  OpenAQ v3        ground monitors (aggregates CPCB/CAAQMS etc.)   needs free X-API-Key
  data.gov.in      CPCB "Real time Air Quality Index" resource     needs free api-key
  Open-Meteo       CAMS model: current + hourly forecast + gases   no key (attribution req.)
"""
from __future__ import annotations

import datetime as dt
import logging
import math
import statistics
import time
from concurrent.futures import ThreadPoolExecutor

from . import aqi as aqimod
from . import net
from .cities import haversine_km
from .errors import ProviderError, UpstreamError

log = logging.getLogger("saans")
IST = dt.timezone(dt.timedelta(hours=5, minutes=30))
MAX_AGE = dt.timedelta(hours=4)          # older readings are NOT "live" -> rejected
CAPS = {"pm25": 1500.0, "pm10": 3000.0}  # physically-implausible sensor glitches are dropped

OPENAQ_BASE = "https://api.openaq.org/v3"
CPCB_URL = "https://api.data.gov.in/resource/3b01bcb8-0b14-4abf-b6f2-c1bfd384ba69"
OM_AQ = "https://air-quality-api.open-meteo.com/v1/air-quality"
OM_WEATHER = "https://api.open-meteo.com/v1/forecast"
METNO_WEATHER = "https://api.met.no/weatherapi/locationforecast/2.0/compact"


def utcnow() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


def _to_float(x):
    try:
        f = float(x)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def _plausible(v, param) -> bool:
    return v is not None and 0 <= v <= CAPS[param]


def _parse_utc(s) -> dt.datetime | None:
    try:
        d = dt.datetime.fromisoformat(str(s).replace("Z", "+00:00"))
    except ValueError:
        return None
    return d if d.tzinfo else d.replace(tzinfo=dt.timezone.utc)


def _fresh(ts: dt.datetime | None, now: dt.datetime) -> bool:
    return ts is not None and -dt.timedelta(minutes=30) <= (now - ts) <= MAX_AGE


# ----------------------------------------------------------------------------- OpenAQ
def fetch_openaq(lat: float, lon: float, key: str, now=None, radius_km: float = 25.0) -> dict:
    if not key:
        raise ProviderError("OPENAQ_API_KEY is not set")
    now = now or utcnow()
    hdr = {"X-API-Key": key}
    d = 0.3  # ~33 km half-width box; bbox order is lon,lat (unambiguous in OpenAQ docs)
    try:
        data = net.get_json(
            f"{OPENAQ_BASE}/locations",
            params={"bbox": f"{lon - d:.4f},{lat - d:.4f},{lon + d:.4f},{lat + d:.4f}",
                    "parameters_id": 2, "limit": 100},
            headers=hdr,
        )
    except UpstreamError as e:
        raise ProviderError(f"OpenAQ locations request failed ({e})") from None

    stations = []
    for loc in (data.get("results") or []) if isinstance(data, dict) else []:
        c = loc.get("coordinates") or {}
        la, lo = _to_float(c.get("latitude")), _to_float(c.get("longitude"))
        if la is None or lo is None:
            continue
        # Skip known stale/decommissioned stations before slicing nearest monitors
        dl_raw = (loc.get("datetimeLast") or {}).get("utc")
        if dl_raw is not None and not _fresh(_parse_utc(dl_raw), now):
            continue
        dist = haversine_km(lat, lon, la, lo)
        if dist > radius_km:
            continue
        sensors = {}
        for s in loc.get("sensors") or []:
            p = s.get("parameter") or {}
            name = str(p.get("name", "")).lower().replace(".", "")
            if name in ("pm25", "pm10") and "g/m" in str(p.get("units", "")):
                sensors[s.get("id")] = name
        if sensors:
            is_community = 1 if loc.get("isMonitor") is False else 0
            stations.append({"id": loc.get("id"), "name": loc.get("name") or "monitor",
                             "dist": dist, "sensors": sensors, "tier": is_community})
    stations.sort(key=lambda s: (s["tier"], s["dist"]))
    stations = stations[:8]
    if not stations:
        raise ProviderError(f"no PM monitors within {radius_km:.0f} km in OpenAQ")

    def latest(st):
        for attempt in range(2):
            try:
                r = net.get_json(f"{OPENAQ_BASE}/locations/{st['id']}/latest",
                                 params={"limit": 100}, headers=hdr)
                return st, (r.get("results") or []) if isinstance(r, dict) else []
            except UpstreamError as exc:
                if exc.status == 429 and attempt == 0:
                    time.sleep(0.35)
                    continue
                return st, []

    with ThreadPoolExecutor(max_workers=4) as ex:
        fetched = list(ex.map(latest, stations))

    vals = {"pm25": [], "pm10": []}
    used, newest = [], None
    for st, items in fetched:
        got = False
        for it in items:
            param = st["sensors"].get(it.get("sensorsId"))
            v = _to_float(it.get("value"))
            ts = _parse_utc(((it.get("datetime") or {}).get("utc")))
            if not param or not _plausible(v, param) or not _fresh(ts, now):
                continue
            vals[param].append(v)
            got = True
            newest = ts if newest is None or ts > newest else newest
        if got:
            used.append(st)
    if not used:
        raise ProviderError("OpenAQ monitors had no fresh PM readings (<4 h old)")
    return {
        "provider": "openaq",
        "label": "Ground monitors via OpenAQ (CPCB & partners)",
        "pm25": statistics.median(vals["pm25"]) if vals["pm25"] else None,
        "pm10": statistics.median(vals["pm10"]) if vals["pm10"] else None,
        "observed_at": newest.astimezone(IST).isoformat(),
        "stations": len(used),
        "nearest_km": round(min(s["dist"] for s in used), 1),
        "nearest_name": min(used, key=lambda s: s["dist"])["name"],
    }


# ----------------------------------------------------------------------------- CPCB
def _parse_cpcb_time(s) -> dt.datetime | None:
    try:
        return dt.datetime.strptime(str(s), "%d-%m-%Y %H:%M:%S").replace(tzinfo=IST)
    except ValueError:
        return None


def fetch_cpcb(city_name: str | None, key: str, now=None) -> dict:
    if not key:
        raise ProviderError("DATA_GOV_API_KEY is not set")
    if not city_name:
        raise ProviderError("location is not inside a CPCB-covered city")
    now = now or utcnow()
    try:
        data = net.get_json(CPCB_URL, params={"api-key": key, "format": "json", "limit": "500",
                                              "filters[city]": city_name})
    except UpstreamError as e:
        raise ProviderError(f"data.gov.in request failed ({e})") from None
    rows = data.get("records") if isinstance(data, dict) else None
    if not rows:
        raise ProviderError(f"no CPCB records returned for {city_name}")
    vals = {"pm25": [], "pm10": []}
    stations, newest = set(), None
    for r in rows:
        param = {"PM2.5": "pm25", "PM10": "pm10"}.get(str(r.get("pollutant_id", "")).upper().replace(" ", ""))
        if not param:
            continue
        v = _to_float(r.get("avg_value"))          # "NA" -> None
        ts = _parse_cpcb_time(r.get("last_update"))
        if not _plausible(v, param) or not _fresh(ts, now):
            continue
        vals[param].append(v)
        stations.add(r.get("station"))
        newest = ts if newest is None or ts > newest else newest
    if not stations:
        raise ProviderError(f"CPCB stations in {city_name} had no fresh PM readings (<4 h old)")
    med_pm25 = statistics.median(vals["pm25"]) if vals["pm25"] else None
    med_pm10 = statistics.median(vals["pm10"]) if vals["pm10"] else None
    return {
        "provider": "cpcb",
        "label": f"CPCB official monitoring stations, {city_name} (data.gov.in)",
        "value_kind": "sub_index",
        "pm25": med_pm25,
        "pm10": med_pm10,
        "pm25_ugm3": aqimod.conc_from_sub_index(med_pm25, aqimod.PM25_BREAKPOINTS),
        "pm10_ugm3": aqimod.conc_from_sub_index(med_pm10, aqimod.PM10_BREAKPOINTS),
        "observed_at": newest.isoformat(),
        "stations": len(stations),
        "nearest_km": None,
        "nearest_name": None,
    }


# ----------------------------------------------------------------------------- Open-Meteo
def _local(s) -> dt.datetime | None:
    try:
        return dt.datetime.fromisoformat(str(s)).replace(tzinfo=IST)
    except ValueError:
        return None


def fetch_openmeteo_aq(lat: float, lon: float, now=None) -> dict:
    now = (now or utcnow()).astimezone(IST)
    try:
        data = net.get_json(OM_AQ, params={
            "latitude": f"{lat:.4f}", "longitude": f"{lon:.4f}",
            "current": "pm2_5,pm10,nitrogen_dioxide,ozone,sulphur_dioxide,carbon_monoxide,us_aqi",
            "hourly": "pm2_5,pm10", "timezone": "Asia/Kolkata",
            "past_days": 1, "forecast_days": 2,
        })
    except UpstreamError as e:
        raise ProviderError(f"Open-Meteo air-quality request failed ({e})") from None
    cur = data.get("current") or {}
    hr = data.get("hourly") or {}
    cur_t = _local(cur.get("time"))
    current = {
        "pm25": _to_float(cur.get("pm2_5")), "pm10": _to_float(cur.get("pm10")),
        "no2": _to_float(cur.get("nitrogen_dioxide")), "o3": _to_float(cur.get("ozone")),
        "so2": _to_float(cur.get("sulphur_dioxide")), "co": _to_float(cur.get("carbon_monoxide")),
        "us_aqi": _to_float(cur.get("us_aqi")),
    }
    floor = now.replace(minute=0, second=0, microsecond=0)
    hourly = []
    for t, p25, p10 in zip(hr.get("time") or [], hr.get("pm2_5") or [], hr.get("pm10") or []):
        ts = _local(t)
        if ts is None:
            continue
        p25, p10 = _to_float(p25), _to_float(p10)
        idx = aqimod.naqi(p25, p10)
        hourly.append({
            "t": ts.isoformat(), "hour": ts.hour, "date": ts.date().isoformat(),
            "pm25": p25, "pm10": p10,
            "aqi": idx["value"] if idx else None, "level": idx["level"] if idx else None,
            "past": ts < floor,
        })
    if current["pm25"] is None and current["pm10"] is None and not hourly:
        raise ProviderError("Open-Meteo returned no air-quality values")
    return {"current": current, "observed_at": cur_t.isoformat() if cur_t else None, "hourly": hourly}


def _describe_weather(code, is_day, cloud_cover, precip) -> tuple[str | None, str | None]:
    """Map WMO weather_code + daylight/cloud/rain to UI sky key & human label."""
    try:
        c = int(code) if code is not None else None
    except (TypeError, ValueError):
        c = None
    day = True if is_day is None else bool(int(is_day))
    if c in (95, 96, 99):
        return "storm", "Thunderstorm"
    if c in (51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82) or (precip is not None and precip >= 0.2):
        label = "Drizzle" if c in (51, 53, 55, 56, 57) else "Rainy"
        return "rain", label
    if c in (71, 73, 75, 77, 85, 86):
        return "cloudy", "Snowfall"
    if c in (45, 48):
        return "fog", "Foggy & misty"
    if c == 3 or (cloud_cover is not None and cloud_cover >= 75 and c in (1, 2, None)):
        return "cloudy", "Cloudy day" if day else "Cloudy night"
    if c in (1, 2) or (cloud_cover is not None and cloud_cover >= 25):
        return "partly_cloudy", "Partly cloudy"
    if c == 0:
        return ("sunny", "Sunny day") if day else ("clear_night", "Clear night")
    return None, None


def _map_metno_symbol(symbol_code: str, cloud_cover: float | None) -> tuple[str | None, str | None]:
    sym = (symbol_code or "").lower()
    is_night = "_night" in sym
    if "thunder" in sym:
        return "storm", "Thunderstorm"
    if any(k in sym for k in ("rain", "sleet", "drizzle", "showers")):
        return "rain", "Rainy"
    if "snow" in sym:
        return "cloudy", "Snowfall"
    if "fog" in sym:
        return "fog", "Foggy & misty"
    if "partlycloudy" in sym or "fair" in sym:
        return "partly_cloudy", "Partly cloudy"
    if "cloudy" in sym:
        return "cloudy", "Cloudy night" if is_night else "Cloudy day"
    if "clearsky" in sym:
        return ("clear_night", "Clear night") if is_night else ("sunny", "Sunny day")
    if cloud_cover is not None:
        if cloud_cover >= 75:
            return "cloudy", "Cloudy night" if is_night else "Cloudy day"
        if cloud_cover >= 25:
            return "partly_cloudy", "Partly cloudy"
        return ("clear_night", "Clear night") if is_night else ("sunny", "Sunny day")
    return None, None


def _fetch_metno_weather(lat: float, lon: float) -> dict | None:
    """Fallback weather source (MET Norway Locationforecast 2.0, free/no-key, friendly to cloud IPs)."""
    try:
        d = net.get_json(
            METNO_WEATHER,
            params={"lat": f"{lat:.2f}", "lon": f"{lon:.2f}"},
            headers={"User-Agent": "SaansAirAssistant/1.0 (https://saans-ai-assistant.onrender.com)"},
            timeout=10,
        )
    except UpstreamError as exc:
        log.warning("MET Norway weather fallback failed: %s", exc)
        return None
    series = ((d.get("properties") or {}).get("timeseries")) or []
    if not series or not isinstance(series[0], dict):
        return None
    first = series[0]
    data = first.get("data") or {}
    details = ((data.get("instant") or {}).get("details")) or {}
    t = _to_float(details.get("air_temperature"))
    h = _to_float(details.get("relative_humidity"))
    w_ms = _to_float(details.get("wind_speed"))
    w = round(w_ms * 3.6, 1) if w_ms is not None else None
    if t is None and h is None and w is None:
        return None
    cloud = _to_float(details.get("cloud_area_fraction"))
    next1 = data.get("next_1_hours") or data.get("next_6_hours") or {}
    sym = ((next1.get("summary") or {}).get("symbol_code")) or ""
    precip = _to_float(((next1.get("details") or {}).get("precipitation_amount")))
    sky, cond = _map_metno_symbol(sym, cloud)
    return {
        "temp_c": t,
        "humidity": h,
        "wind_kmh": w,
        "stagnant": w is not None and w < 6,
        "weather_code": None,
        "is_day": None if not sym else ("_night" not in sym.lower()),
        "cloud_cover": cloud,
        "precipitation_mm": precip,
        "sky": sky,
        "condition": cond,
        "observed_at": first.get("time"),
    }


def fetch_weather(lat: float, lon: float) -> dict | None:
    """Context only (wind/humidity/sky decide dispersion & visual atmosphere). Failure is non-fatal."""
    """Context only (wind/humidity/sky decide dispersion & visual atmosphere). Falls back to MET Norway."""
    try:
        d = net.get_json(OM_WEATHER, params={
            "latitude": f"{lat:.4f}", "longitude": f"{lon:.4f}", "timezone": "Asia/Kolkata",
            "current": "temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code,is_day,cloud_cover,precipitation"})
    except UpstreamError:
        return None
            "current": "temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code,is_day,cloud_cover,precipitation"},
            timeout=10)
    except UpstreamError as exc:
        log.warning("Open-Meteo weather failed (%s) — trying MET Norway fallback", exc)
        return _fetch_metno_weather(lat, lon)
    c = d.get("current") or {}
    t, h, w = _to_float(c.get("temperature_2m")), _to_float(c.get("relative_humidity_2m")), _to_float(c.get("wind_speed_10m"))
    if t is None and h is None and w is None:
        return None
        return _fetch_metno_weather(lat, lon)
    wcode = c.get("weather_code")
    is_day = c.get("is_day")
    cloud = _to_float(c.get("cloud_cover"))
    precip = _to_float(c.get("precipitation"))
    sky, cond = _describe_weather(wcode, is_day, cloud, precip)
    return {
        "temp_c": t,
        "humidity": h,
        "wind_kmh": w,
        "stagnant": w is not None and w < 6,
        "weather_code": int(wcode) if wcode is not None else None,
        "is_day": None if is_day is None else bool(int(is_day)),
        "cloud_cover": cloud,
        "precipitation_mm": precip,
        "sky": sky,
        "condition": cond,
        "observed_at": c.get("time"),
    }


def fetch_city_snapshots(cities: list[dict]) -> list[dict]:
    """One multi-location Open-Meteo call -> current PM per city (for the India leaderboard)."""
    try:
        data = net.get_json(OM_AQ, params={
            "latitude": ",".join(str(c["lat"]) for c in cities),
            "longitude": ",".join(str(c["lon"]) for c in cities),
            "current": "pm2_5,pm10", "timezone": "Asia/Kolkata"})
    except UpstreamError as e:
        raise ProviderError(f"Open-Meteo multi-city request failed ({e})") from None
    items = data if isinstance(data, list) else [data]
    out = []
    for c, item in zip(cities, items):
        cur = (item or {}).get("current") or {}
        p25, p10 = _to_float(cur.get("pm2_5")), _to_float(cur.get("pm10"))
        idx = aqimod.naqi(p25, p10)
        if idx:
            out.append({"id": c["id"], "name": c["name"], "state": c["state"], "lat": c["lat"],
                        "lon": c["lon"], "pm25": p25, "pm10": p10, "aqi": idx["value"],
                        "level": idx["level"], "category": idx["category"],
                        "observed_at": cur.get("time")})
    return out
