"""Air-quality orchestration: ground monitors first, CAMS model as a clearly-labelled fallback.

Honesty rules enforced here:
  * ground reading older than 4 h is rejected (providers.MAX_AGE)
  * if no live source works at all we raise AQUnavailable - we never invent numbers
  * the UI is told whether each number is a *measurement* or a *model estimate*
"""
from __future__ import annotations

import datetime as dt
import threading
from concurrent.futures import ThreadPoolExecutor

from . import aqi as aqimod
from . import providers
from .cache import TTLCache
from .cities import CITIES, nearest_city
from .config import Config
from .errors import AQUnavailable, ProviderError

BIAS_MIN_MODEL_PM25 = 5.0
BIAS_CLAMP = (0.4, 3.0)


def _bias_adjust(hourly: list[dict], factor: float) -> list[dict]:
    """CAMS (~45 km global grid) tends to smooth out urban smog peaks. If a live monitor
    disagrees with the model *right now*, scale the not-yet-happened hours by that ratio."""
    out = []
    for h in hourly:
        h = dict(h)
        if not h["past"]:
            for k in ("pm25", "pm10"):
                if h[k] is not None:
                    h[k] = round(h[k] * factor, 1)
            idx = aqimod.naqi(h["pm25"], h["pm10"])
            h["aqi"], h["level"] = (idx["value"], idx["level"]) if idx else (None, None)
        out.append(h)
    return out


class AirService:
    def __init__(self, cfg: Config, now_fn=providers.utcnow):
        self.cfg = cfg
        self.now = now_fn
        self.cache = TTLCache(cfg.cache_ttl)
        self.board_cache = TTLCache(max(cfg.cache_ttl, 900), max_items=2)
        self._flight_lock = threading.Lock()
        self._inflight: dict = {}

    # ------------------------------------------------------------------ single location
    def get(self, lat: float, lon: float, city: dict | None = None, cpcb_name: str | None = None,
            force: bool = False) -> dict:
        key = (round(lat, 2), round(lon, 2), (cpcb_name or "").lower())
        wait_ev = None
        is_owner = False
        if not force:
            with self._flight_lock:
                hit = self.cache.get(key)
                if hit:
                    return hit
                wait_ev = self._inflight.get(key)
                if wait_ev is None:
                    wait_ev = threading.Event()
                    self._inflight[key] = wait_ev
                    is_owner = True
            if not is_owner:
                wait_ev.wait(timeout=15)
                hit = self.cache.get(key)
                if hit:
                    return hit
        try:
            return self._compute(key, lat, lon, city, cpcb_name, force=force)
        finally:
            if is_owner:
                with self._flight_lock:
                    self._inflight.pop(key, None)
                    wait_ev.set()

    def _compute(self, key, lat: float, lon: float, city: dict | None, cpcb_name: str | None,
                 force: bool = False) -> dict:
        if not force:
            hit = self.cache.get(key)
            if hit:
                return hit
        now = self.now()
        city = city or nearest_city(lat, lon)
        attempts: list[dict] = []

        with ThreadPoolExecutor(max_workers=2) as ex:
            f_model = ex.submit(providers.fetch_openmeteo_aq, lat, lon, now)
            f_wx = ex.submit(providers.fetch_weather, lat, lon)
            ground = self._ground(lat, lon, city, now, attempts, cpcb_name=cpcb_name)
            model = None
            try:
                model = f_model.result()
                attempts.append({"provider": "open-meteo", "ok": True})
            except ProviderError as e:
                attempts.append({"provider": "open-meteo", "ok": False, "reason": str(e)})
            weather = f_wx.result()

        cm = (model or {}).get("current", {})
        is_cpcb_sub = bool(ground and ground.get("value_kind") == "sub_index")
        comp, pm, subs = {}, {}, {}
        bp = {"pm25": ("PM2.5", aqimod.PM25_BREAKPOINTS), "pm10": ("PM10", aqimod.PM10_BREAKPOINTS)}
        for p in ("pm25", "pm10"):
            label_p, table = bp[p]
            if ground and ground.get(p) is not None:
                comp[p] = "measured"
                if is_cpcb_sub:
                    sub_v = round(float(ground[p]))
                    conc = ground.get(f"{p}_ugm3")
                    pm[p] = conc if conc is not None else aqimod.conc_from_sub_index(ground[p], table)
                    subs[label_p] = sub_v
                else:
                    pm[p] = round(ground[p], 1)
                    subs[label_p] = aqimod.sub_index(pm[p], table)
            elif cm.get(p) is not None:
                pm[p], comp[p] = round(cm[p], 1), "model"
                subs[label_p] = aqimod.sub_index(pm[p], table)
            else:
                pm[p], comp[p] = None, None
        index = aqimod.naqi_from_sub_indices(subs) if is_cpcb_sub else aqimod.naqi(pm["pm25"], pm["pm10"])
        if index is None:
            raise AQUnavailable(attempts)

        observed = (ground or model or {}).get("observed_at")
        age = None
        if observed:
            try:
                age = max(0, int((now - dt.datetime.fromisoformat(observed)).total_seconds() // 60))
            except ValueError:
                pass

        if ground:
            source = {"kind": "measured", "name": ground["label"], "stations": ground["stations"],
                      "nearest_km": ground["nearest_km"], "nearest_name": ground["nearest_name"]}
        else:
            source = {"kind": "model", "name": "CAMS atmospheric model via Open-Meteo (no live monitor reachable)",
                      "stations": 0, "nearest_km": None, "nearest_name": None}
        source.update(observed_at=observed, age_minutes=age)

        hourly = (model or {}).get("hourly", [])
        bias = None
        if pm.get("pm25") is not None and ground and ground.get("pm25") is not None and cm.get("pm25") and cm["pm25"] >= BIAS_MIN_MODEL_PM25:
            bias = round(min(max(pm["pm25"] / cm["pm25"], BIAS_CLAMP[0]), BIAS_CLAMP[1]), 2)
            hourly = _bias_adjust(hourly, bias)

        result = {
            "fetched_at": now.astimezone(providers.IST).isoformat(),
            "current": {**pm, "no2": cm.get("no2"), "o3": cm.get("o3"), "so2": cm.get("so2"),
                        "co": cm.get("co"), "us_aqi": cm.get("us_aqi"), "naqi": index},
            "components": comp, "source": source, "hourly": hourly,
            "bias_factor": bias, "weather": weather, "attempts": attempts,
        }
        self.cache.set(key, result)
        return result

    def _ground(self, lat, lon, city, now, attempts, cpcb_name: str | None = None):
        for name in self.cfg.ground_order:
            try:
                if name == "openaq":
                    g = providers.fetch_openaq(lat, lon, self.cfg.openaq_key, now)
                elif name == "cpcb":
                    target_city = cpcb_name or (city["cpcb_city"] if city else None)
                    g = providers.fetch_cpcb(target_city, self.cfg.data_gov_key, now)
                else:
                    continue
            except ProviderError as e:
                attempts.append({"provider": name, "ok": False, "reason": str(e)})
                continue
            attempts.append({"provider": name, "ok": True})
            return g
        return None

    # ------------------------------------------------------------------ India leaderboard
    def leaderboard(self, force: bool = False) -> dict:
        if not force:
            hit = self.board_cache.get("board")
            if hit:
                return hit
        rows = providers.fetch_city_snapshots(CITIES)
        rows.sort(key=lambda r: r["aqi"], reverse=True)
        out = {"updated_at": self.now().astimezone(providers.IST).isoformat(),
               "source": "CAMS model via Open-Meteo (city-level estimate)", "cities": rows}
        self.board_cache.set("board", out)
        return out
