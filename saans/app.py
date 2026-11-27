from __future__ import annotations

import datetime as dt
import html
import ipaddress
import logging
import math
import os
import re
import smtplib
import ssl
import threading
from email.message import EmailMessage
from email.utils import parseaddr
from urllib.parse import quote

import requests
from flask import Flask, jsonify, render_template, request, session

from . import engine, narrative, net
from .aq import AirService
from .cache import RateLimiter, TTLCache
from .cities import (CITIES, get_city, haversine_km, in_india, match_city_name,
                     nearest_city, reverse_geocode_name)
from .config import Config
from .errors import AQUnavailable, ProviderError, UpstreamError, ValidationError
from .sheets_store import SheetsStore

log = logging.getLogger("saans")

CSP = ("default-src 'self'; "
       "script-src 'self' https://accounts.google.com/gsi/client; "
       "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com; "
       "font-src https://fonts.gstatic.com; "
       "img-src 'self' data: https://lh3.googleusercontent.com https://*.googleusercontent.com; "
       "connect-src 'self' https://accounts.google.com/gsi/; "
       "frame-src https://accounts.google.com/gsi/; "
       "base-uri 'none'; form-action 'self'; frame-ancestors 'none'")


def _verify_google_id_token(token: str, client_id: str) -> dict:
    from google.auth.transport import requests as greq
    from google.oauth2 import id_token

    info = id_token.verify_oauth2_token(token, greq.Request(), client_id)
    if info.get("iss") not in ("accounts.google.com", "https://accounts.google.com"):
        raise ValueError("invalid token issuer")
    if not info.get("email_verified") or not info.get("email") or not info.get("sub"):
        raise ValueError("unverified Google email")
    return {
        "id": str(info["sub"]),
        "email": str(info["email"]),
        "name": str(info.get("name") or str(info["email"]).split("@")[0])[:80],
        "picture": str(info.get("picture") or "")[:300],
    }


def _coord(v, lo, hi, name):
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) or not lo <= v <= hi:
        raise ValidationError(f"{name} must be a number between {lo} and {hi}")
    return float(v)


def resolve_location(loc) -> tuple[float, float, dict | None, str]:
    if not isinstance(loc, dict):
        raise ValidationError("location is required")
    if "city" in loc:
        city = get_city(str(loc["city"]))
        if not city:
            raise ValidationError("unknown city")
        return city["lat"], city["lon"], city, city["name"]
    lat, lon = _coord(loc.get("lat"), -90, 90, "lat"), _coord(loc.get("lon"), -180, 180, "lon")
    if not in_india(lat, lon):
        raise ValidationError("Saans currently covers locations in India only (lat 6–38, lon 68–98).")
    raw_name = str(loc.get("name") or "").strip()
    display_name = " ".join(raw_name.split())[:120]
    matched = match_city_name(display_name) if display_name else None
    if matched and haversine_km(lat, lon, matched["lat"], matched["lon"]) <= 20.0:
        # Canonicalize city center coordinates so Search, Top-10, and India Now share the exact cache & stations
        lat, lon = matched["lat"], matched["lon"]
    city = matched or nearest_city(lat, lon)
    if display_name:
        name = display_name
    else:
        geo_name = reverse_geocode_name(lat, lon)
        if geo_name:
            name = geo_name
        elif city:
            name = f"{city['name']} area"
        else:
            name = f"{lat:.2f}°N, {lon:.2f}°E"
    return lat, lon, city, name


def create_app(config: Config | None = None, air_service: AirService | None = None,
               generate=None, sheets_store: SheetsStore | None = None,
               verify_token=None) -> Flask:
    cfg = config or Config.from_env()
    app = Flask(__name__, static_folder="../static", template_folder="../templates")
    app.secret_key = cfg.session_secret or os.urandom(32)
    app.config["MAX_CONTENT_LENGTH"] = 16 * 1024
    app.config["SEND_FILE_MAX_AGE_DEFAULT"] = 0
    app.config["TEMPLATES_AUTO_RELOAD"] = True
    app.config["SESSION_COOKIE_HTTPONLY"] = True
    app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
    app.json.sort_keys = False
    if cfg.trust_proxy:
        from werkzeug.middleware.proxy_fix import ProxyFix
        app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1)

    svc = air_service or AirService(cfg)
    store = sheets_store if sheets_store is not None else SheetsStore(
        sheet_id=cfg.google_sheet_id,
        sa_file=cfg.google_service_account_file,
        sa_json=cfg.google_service_account_json,
    )
    token_verifier = verify_token or _verify_google_id_token
    limiter = RateLimiter(cfg.ai_rate_per_min)
    search_cache = TTLCache(ttl_seconds=600, max_items=256)
    ip_loc_cache = TTLCache(ttl_seconds=600, max_items=256)
    mx_cache = TTLCache(ttl_seconds=1800, max_items=512)
    gen_kw = {"generate": generate} if generate else {}

    @app.after_request
    def headers(resp):
        resp.headers["Content-Security-Policy"] = CSP
        resp.headers["X-Content-Type-Options"] = "nosniff"
        resp.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        resp.headers["Permissions-Policy"] = "geolocation=(self)"
        if request.path.startswith("/api/"):
            resp.headers["Cache-Control"] = "no-store"
        return resp

    # ------------------------------------------------------------------ pages
    @app.get("/")
    def index():
        return render_template("index.html")

    @app.get("/api/health")
    def health():
        return jsonify(status="ok")

    @app.get("/api/search")
    def api_search():
        """Live Indian city/town/area search via Open-Meteo Geocoding API (cached 10 min)."""
        q = " ".join(str(request.args.get("q", "")).split()).strip()
        if not 2 <= len(q) <= 60:
            return jsonify([])
        cache_key = q.lower()
        hit = search_cache.get(cache_key)
        if hit is not None:
            return jsonify(hit)
        try:
            data = net.get_json(
                "https://geocoding-api.open-meteo.com/v1/search",
                params={"name": q, "count": 8, "language": "en", "format": "json", "countryCode": "IN"},
                timeout=5,
            )
        except UpstreamError:
            return jsonify(
                error="search_unavailable",
                message="Location search service is unavailable right now. Please try again in a moment.",
            ), 503
        raw_results = data.get("results") if isinstance(data, dict) else None
        out = []
        for r in (raw_results or []):
            if not isinstance(r, dict):
                continue
            try:
                lat, lon = float(r["latitude"]), float(r["longitude"])
            except (KeyError, TypeError, ValueError):
                continue
            name = str(r.get("name") or "").strip()
            if not name or not in_india(lat, lon):
                continue
            out.append({
                "id": r.get("id"),
                "name": name,
                "state": str(r.get("admin1") or "").strip(),
                "lat": round(lat, 4),
                "lon": round(lon, 4),
            })
        search_cache.set(cache_key, out)
        return jsonify(out)

    @app.get("/api/geocode")
    def api_geocode():
        """Geocode a pincode, city, or address string in India using Nominatim (server-side, CSP-safe)."""
        q = str(request.args.get("q", "")).strip()
        if not q or len(q) > 120:
            raise ValidationError("provide ?q=<city, address, or pincode>")
        try:
            results = net.get_json(
                "https://nominatim.openstreetmap.org/search",
                params={"q": f"{q}, India", "format": "json", "limit": 1, "countrycodes": "in"},
                headers={"User-Agent": "Saans/2.0 (air quality assistant)"},
                timeout=6,
            )
        except UpstreamError as e:
            return jsonify(error="geocode_error", message=str(e)), 503
        if not isinstance(results, list) or not results:
            return jsonify(error="not_found", message="No location found in India for that query."), 404
        r = results[0]
        try:
            lat, lon = float(r["lat"]), float(r["lon"])
        except (KeyError, TypeError, ValueError):
            return jsonify(error="geocode_error", message="Invalid geocode response."), 503
        if not in_india(lat, lon):
            return jsonify(error="outside_india", message="Saans currently covers locations in India only."), 400
        parts = [p.strip() for p in str(r.get("display_name", "")).split(",") if p.strip()]
        name = ", ".join(parts[:2]) if len(parts) >= 2 and parts[1].lower() != "india" else (parts[0] if parts else q)
        return jsonify(lat=round(lat, 4), lon=round(lon, 4), name=name)

    @app.get("/api/ip-location")
    def api_ip_location():
        """Approximate Indian city/coords via IP geolocation when browser GPS is unavailable or HTTP-blocked."""
        ip_param = ""
        try:
            addr = ipaddress.ip_address(request.remote_addr or "")
            if addr.is_global:
                ip_param = str(addr)
        except ValueError:
            pass

        ip_key = ip_param or "local"
        cached_ip = ip_loc_cache.get(ip_key)
        if cached_ip is not None:
            return jsonify(cached_ip)

        candidates = [
            (f"https://ipwho.is/{ip_param}" if ip_param else "https://ipwho.is/", None),
            (f"http://ip-api.com/json/{ip_param}" if ip_param else "http://ip-api.com/json/",
             {"fields": "status,countryCode,city,regionName,lat,lon"}),
        ]
        for url, params in candidates:
            try:
                d = net.get_json(url, params=params, timeout=4)
            except UpstreamError:
                continue
            if not isinstance(d, dict):
                continue
            if d.get("success") is False or (d.get("status") and d.get("status") != "success"):
                continue
            try:
                lat, lon = float(d["lat"] if "lat" in d else d["latitude"]), float(d["lon"] if "lon" in d else d["longitude"])
            except (KeyError, TypeError, ValueError):
                continue
            if not in_india(lat, lon):
                return jsonify(error="outside_india", message="Detected IP location is outside India."), 400
            city = str(d.get("city") or "").strip()
            region = str(d.get("regionName") or d.get("region") or "").strip()
            name = f"{city}, {region}" if city and region and city != region else (city or region or f"{lat:.2f}°N, {lon:.2f}°E")
            payload = {"lat": round(lat, 4), "lon": round(lon, 4), "name": name, "source": "ip"}
            ip_loc_cache.set(ip_key, payload)
            return jsonify(payload)
        return jsonify(error="ip_location_unavailable", message="Could not detect your location automatically."), 503

    @app.get("/api/config")
    def public_config():
        return jsonify(
            cities=[{"id": c["id"], "name": c["name"], "state": c["state"]} for c in CITIES],
            members=list(engine.MEMBERS),
            commute_modes=[{"id": k, "label": v[0], "g_per_km": v[1]} for k, v in engine.COMMUTE.items()],
            services={"gemini": bool(cfg.gemini_key), "openaq": bool(cfg.openaq_key),
                      "cpcb": bool(cfg.data_gov_key), "smtp": bool(cfg.brevo_api_key or cfg.smtp_host)},
            google={"auth_enabled": bool(cfg.google_client_id),
                    "sheets_enabled": bool(store.configured),
                    "client_id": cfg.google_client_id},
        )

    # ------------------------------------------------------------------ data
    def _air(lat, lon, city, name, force: bool = False):
        matched = match_city_name(name) if name else None
        base_name = name.split(",")[0].strip() if name else None
        if matched:
            cpcb_target = matched["cpcb_city"]
        elif base_name and not base_name.endswith(" area") and "°" not in base_name:
            cpcb_target = base_name
        elif city and haversine_km(lat, lon, city["lat"], city["lon"]) <= 30.0:
            cpcb_target = city["cpcb_city"]
        else:
            cpcb_target = None
        try:
            data = dict(svc.get(lat, lon, city, cpcb_name=cpcb_target, force=force))
        except TypeError:
            try:
                data = dict(svc.get(lat, lon, city, cpcb_name=cpcb_target))
            except TypeError:
                data = dict(svc.get(lat, lon, city))
        data["location"] = {"name": name, "lat": round(lat, 4), "lon": round(lon, 4),
                            "city_id": city["id"] if city else None,
                            "state": city["state"] if city else None}
        return data

    @app.get("/api/air")
    def api_air():
        if "city" in request.args:
            loc = {"city": request.args["city"]}
        else:
            try:
                loc = {"lat": float(request.args.get("lat", "")), "lon": float(request.args.get("lon", ""))}
            except ValueError:
                raise ValidationError("provide ?city=<id> or ?lat=&lon=") from None
            if request.args.get("name"):
                loc["name"] = request.args["name"]
        force = request.args.get("refresh", "").lower() in ("1", "true", "yes")
        lat, lon, city, name = resolve_location(loc)
        return jsonify(_air(lat, lon, city, name, force=force))

    @app.get("/api/leaderboard")
    def api_leaderboard():
        force = request.args.get("refresh", "").lower() in ("1", "true", "yes")
        try:
            try:
                return jsonify(svc.leaderboard(force=force))
            except TypeError:
                return jsonify(svc.leaderboard())
        except ProviderError as e:
            return jsonify(error="leaderboard_unavailable", message=str(e)), 503

    # ------------------------------------------------------------------ plan + chat
    def _body():
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            raise ValidationError("send a JSON object body")
        return data

    def _throttle():
        if not limiter.allow(request.remote_addr or "?"):
            return jsonify(error="rate_limited", message="Too many requests - please wait a minute."), 429
        return None

    def _cache_profiles_summary(profiles: list[dict]) -> list[dict]:
        summary = [
            {
                "label": p.get("label", "Saved place"),
                "location": {"name": (p.get("location") or {}).get("name", "")},
                "profile": p.get("profile") or {},
            }
            for p in (profiles or [])[:8]
        ]
        session["profiles_summary"] = summary
        return summary

    def _active_saved_profiles() -> list[dict] | None:
        u = session.get("user")
        if not (isinstance(u, dict) and u.get("id")):
            return None
        cached_ps = session.get("profiles_summary")
        if isinstance(cached_ps, list):
            return cached_ps
        ps, _w = _safe_profiles(u["id"])
        return _cache_profiles_summary(ps)

    def _active_account(data=None) -> dict | None:
        if isinstance(data, dict) and isinstance(data.get("account"), dict):
            return engine.clean_account(data["account"])
        u = session.get("user")
        if not (isinstance(u, dict) and u.get("id")):
            return None
        cached_acc = session.get("account")
        if isinstance(cached_acc, dict):
            return cached_acc
        acc, _w = _safe_account(u)
        session["account"] = acc
        return acc

    def _context(data, force: bool = False):
        lat, lon, city, name = resolve_location(data.get("location"))
        profile = engine.clean_profile(data.get("profile"))
        account = _active_account(data)
        air = _air(lat, lon, city, name, force=force)
        plan = engine.build_plan(air, profile, account=account)
        return air, profile, plan, name, account

    @app.post("/api/plan")
    def api_plan():
        data = _body()
        use_ai = data.get("ai", True) is not False      # first page load skips the LLM
        if use_ai:
            blocked = _throttle()
            if blocked:
                return blocked
        air, profile, plan, name, account = _context(data, force=bool(data.get("refresh")))
        saved_profiles = _active_saved_profiles()
        ai = (narrative.enrich(plan, air, profile, name, cfg, **gen_kw, account=account, saved_profiles=saved_profiles)
              if use_ai else {"used": False, "reason": "skipped"})
        return jsonify(air=air, plan=plan, ai=ai, profile=profile)

    @app.post("/api/chat")
    def api_chat():
        blocked = _throttle()
        if blocked:
            return blocked
        data = _body()
        question = narrative.clean_question(data.get("question"))
        air, profile, plan, name, account = _context(data)
        saved_profiles = _active_saved_profiles()
        return jsonify(narrative.answer(question, air, profile, plan, name, cfg, **gen_kw, account=account, saved_profiles=saved_profiles))

    _EMAIL_RE = re.compile(r"^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$")
    _DOMAIN_TYPOS = {
        "gmial.com": "gmail.com",
        "gmal.com": "gmail.com",
        "gmai.com": "gmail.com",
        "gmil.com": "gmail.com",
        "gamil.com": "gmail.com",
        "gnail.com": "gmail.com",
        "gmail.con": "gmail.com",
        "gmail.co": "gmail.com",
        "gmail.cm": "gmail.com",
        "gmail.om": "gmail.com",
        "gmail.in": "gmail.com",
        "gmaill.com": "gmail.com",
        "googlemal.com": "googlemail.com",
        "yaho.com": "yahoo.com",
        "yahooo.com": "yahoo.com",
        "yahoo.con": "yahoo.com",
        "yahoo.cm": "yahoo.com",
        "hotmal.com": "hotmail.com",
        "hotmai.com": "hotmail.com",
        "hotnail.com": "hotmail.com",
        "outlok.com": "outlook.com",
        "outllok.com": "outlook.com",
        "outloook.com": "outlook.com",
        "redifmail.com": "rediffmail.com",
    }
    _MAJOR_DOMAINS = (
        "gmail.com", "yahoo.com", "yahoo.co.in", "outlook.com",
        "hotmail.com", "icloud.com", "live.com", "rediffmail.com",
        "protonmail.com", "proton.me",
    )
    _ALLOWED_REGIONAL = {
        "yahoo.in", "yahoo.co.uk", "outlook.in", "hotmail.in",
        "hotmail.co.uk", "live.in", "aol.com", "zoho.com", "zoho.in",
        "yandex.com", "gmx.com", "mail.com", "me.com", "msn.com",
        "nic.in", "gov.in", "edu.in",
    }
    _FAKE_DOMAINS = {
        "test.com", "testing.com", "fake.com", "dummy.com", "invalid.com",
        "null.com", "none.com", "asdf.com", "mailinator.com", "yopmail.com",
        "tempmail.com", "guerrillamail.com", "10minutemail.com", "sharklasers.com",
    }

    def _edit_dist(a: str, b: str) -> int:
        if len(a) < len(b):
            a, b = b, a
        prev = list(range(len(b) + 1))
        for i, ca in enumerate(a, 1):
            cur = [i]
            for j, cb in enumerate(b, 1):
                cur.append(min(cur[-1] + 1, prev[j] + 1, prev[j - 1] + (0 if ca == cb else 1)))
            prev = cur
        return prev[-1]

    def _validate_email_domain(domain: str, strict_null_mx: bool) -> str | None:
        """Return an error reason if domain is mistyped, fake, or DNS shows it cannot receive email."""
        dom = domain.lower().strip(".")
        if dom in ("localhost", "example.invalid") or dom.endswith((".invalid", ".local", ".localhost", ".test")):
            return f"The email domain '@{dom}' is not a valid public email domain."
        if dom in _FAKE_DOMAINS:
            return f"The email domain '@{dom}' is a test or disposable domain and cannot be used."
        if dom in _DOMAIN_TYPOS:
            return f"Check the email spelling: did you mean '@{_DOMAIN_TYPOS[dom]}' instead of '@{dom}'?"
        if dom not in _MAJOR_DOMAINS and dom not in _ALLOWED_REGIONAL:
            for maj in _MAJOR_DOMAINS:
                if abs(len(dom) - len(maj)) <= 2 and _edit_dist(dom, maj) <= 2:
                    return f"Check the email spelling: did you mean '@{maj}' instead of '@{dom}'?"
        cached = mx_cache.get(dom)
        if cached is not None:
            status, has_mx, null_mx, has_addr = cached
        else:
            try:
                mx_res = net.get_json(
                    "https://dns.google/resolve",
                    params={"name": dom, "type": "MX"},
                    timeout=3,
                )
            except UpstreamError:
                return None
            if not isinstance(mx_res, dict) or "Status" not in mx_res:
                return None
            status = mx_res.get("Status")
            answers = mx_res.get("Answer") or []
            mx_records = [a for a in answers if isinstance(a, dict) and a.get("type") == 15]
            null_mx = any(str(a.get("data", "")).strip() == "0 ." for a in mx_records)
            has_mx = bool(mx_records) and not null_mx
            has_addr = has_mx
            if status == 0 and not mx_records:
                try:
                    a_res = net.get_json("https://dns.google/resolve", params={"name": dom, "type": "A"}, timeout=3)
                    has_addr = bool((a_res or {}).get("Answer")) if isinstance(a_res, dict) else False
                except UpstreamError:
                    has_addr = True
            mx_cache.set(dom, (status, has_mx, null_mx, has_addr))
        if status == 3:
            return f"The email domain '@{dom}' does not exist. Please check the email address."
        if status == 0 and not has_mx:
            if strict_null_mx or (not null_mx and not has_addr):
                return f"The email domain '@{dom}' cannot receive emails. Please check the address."
        return None

    @app.post("/api/email-report")
    def api_email_report():
        """Send today's air quality report directly via SMTP (supports SSL 465 & STARTTLS 587)."""
        data = _body()
        to_email = str(data.get("email", "")).strip()
        if not to_email or len(to_email) > 120 or ".." in to_email or not _EMAIL_RE.match(to_email):
            raise ValidationError("Invalid email format. Please enter an address like name@gmail.com.")
        local_part, _, domain_part = to_email.partition("@")
        dom_labels = domain_part.split(".")
        if local_part.startswith(".") or local_part.endswith(".") or any(len(lbl) == 0 for lbl in dom_labels):
            raise ValidationError("Invalid email format. Please check the domain name (e.g. name@gmail.com).")
        if not re.match(r"^[A-Za-z]{2,24}$", dom_labels[-1]):
            raise ValidationError("Invalid email format. Please check the domain name (e.g. name@gmail.com).")
        dom_low = domain_part.lower()
        if dom_low in ("gmail.com", "googlemail.com"):
            gmail_base = local_part.split("+", 1)[0]
            if not (6 <= len(gmail_base) <= 30) or not re.match(r"^[A-Za-z0-9.]+$", gmail_base):
                raise ValidationError("Invalid Gmail address: username must be 6–30 characters using only letters, numbers, or dots.")
        dom_err = _validate_email_domain(domain_part, strict_null_mx=bool(cfg.brevo_api_key or cfg.smtp_host))
        if dom_err:
            raise ValidationError(dom_err)
        blocked = _throttle()
        if blocked:
            return blocked
        air, _profile, plan, name, account = _context(data)
        subject, body_text, html_body = _compose_detailed_email(air, plan, name, account)

        if cfg.brevo_api_key or cfg.smtp_host:
            try:
                method = _deliver_email(to_email, subject, body_text, html_body)
                return jsonify(sent=True, method=method, to=to_email)
            except smtplib.SMTPRecipientsRefused:
                log.warning("SMTP recipient refused for domain %s", domain_part)
                return jsonify(
                    error="email_not_found",
                    message=f"This email address does not exist or could not receive mail ({to_email}). Please check the address.",
                ), 400
            except smtplib.SMTPDataError as exc:
                log.warning("SMTP data/recipient error (%s)", getattr(exc, "smtp_code", ""))
                return jsonify(
                    error="email_rejected",
                    message=f"Mail server rejected delivery to {to_email}. Verify that the email address exists.",
                ), 400
            except smtplib.SMTPAuthenticationError:
                log.warning("SMTP authentication failed")
                return jsonify(
                    error="email_auth_failed",
                    message="SMTP login failed. Check SMTP_USER and App Password in .env.",
                ), 502
            except UpstreamError as exc:
                return jsonify(error="email_failed", message=str(exc)), (400 if exc.status == 400 else 502)
            except Exception as exc:
                log.warning("SMTP send failed: %s", type(exc).__name__)
                return jsonify(error="email_failed", message="Could not send email via SMTP right now. Check SMTP_HOST/SMTP_PORT in .env."), 502

        mailto = f"mailto:{quote(to_email)}?subject={quote(subject)}&body={quote(body_text)}"
        gmail = f"https://mail.google.com/mail/?view=cm&fs=1&to={quote(to_email)}&su={quote(subject)}&body={quote(body_text)}"
        return jsonify(
            sent=False,
            method="mailto",
            smtp_configured=False,
            message="Direct email requires SMTP setup in .env (SMTP_HOST, SMTP_USER, SMTP_PASS).",
            to=to_email,
            mailto=mailto,
            gmail=gmail,
            subject=subject,
            body=body_text,
        )

    def _compose_detailed_email(air: dict, plan: dict, name: str, account: dict | None) -> tuple[str, str, str]:
        naqi = air["current"]["naqi"]
        cur = air["current"]
        wx = air.get("weather") or {}
        pur = plan.get("indoor", {}).get("purifier") or {}
        psugs = plan.get("personal_suggestions") or []
        daily_rows = plan.get("daily") or []
        indoor_tips = (plan.get("indoor") or {}).get("tips") or []
        watch_out = plan.get("watch_out") or []
        recipient_name = (account or {}).get("display_name") or ""

        subject = f"Saans Air Report: {name} — AQI {naqi['value']} ({naqi['category']})"
        lines = [
            f"Detailed Air Quality Report for {name}" + (f" (Prepared for {recipient_name})" if recipient_name else ""),
            f"AQI: {naqi['value']} ({naqi['category']}, main pollutant {naqi['dominant']}) | Breathing Score: {plan.get('breathing_score', '-')}/100",
            " | ".join(
                p for p in [
                    f"PM2.5: {round(cur['pm25'])} ug/m3" if cur.get("pm25") is not None else "",
                    f"PM10: {round(cur['pm10'])} ug/m3" if cur.get("pm10") is not None else "",
                    f"NO2: {round(cur['no2'])} ug/m3" if cur.get("no2") is not None else "",
                    f"O3: {round(cur['o3'])} ug/m3" if cur.get("o3") is not None else "",
                ] if p
            ),
            f"24h Exposure: ~{plan.get('cigarettes', 0)} cigarettes/day ({plan.get('pm25_vs_who', '-')}x WHO guideline)",
        ]
        if wx.get("temp_c") is not None or wx.get("humidity") is not None or wx.get("wind_kmh") is not None:
            wx_parts = [
                f"Temp {round(wx['temp_c'])} C" if wx.get("temp_c") is not None else "",
                f"Humidity {round(wx['humidity'])}%" if wx.get("humidity") is not None else "",
                f"Wind {round(wx['wind_kmh'])} km/h" if wx.get("wind_kmh") is not None else "",
            ]
            lines.append("Weather: " + " | ".join(p for p in wx_parts if p))
        lines.extend([
            "",
            f"Verdict: {plan['headline']}",
            plan["summary"],
            f"Mask: {plan['mask']['text']}",
        ])
        if plan.get("best_window"):
            bw = plan["best_window"]
            lines.append(f"Cleanest window: {bw['label']}{' tomorrow' if bw.get('tomorrow') else ''} (AQI ~{bw['aqi']})")
        if psugs:
            lines.extend(["", "Personalized Suggestions:"])
            for ps in psugs:
                lines.append(f"- [{ps.get('tag', 'Personal')}] {ps['title']}: {ps['detail']}")
        lines.extend(["", "Activity Verdicts:"])
        for v in plan["verdicts"]:
            lines.append(f"- {v['label']}: {v['status'].upper()} — {v['detail']}")
        if daily_rows:
            lines.extend(["", "Next 36-Hour Routine:"])
            for d in daily_rows:
                lines.append(f"- {d['slot'].title()} ({d['window']}, AQI ~{d['aqi']}): {d['action']}")
        if pur:
            lines.append(f"\nIndoor Purifier Check: Required >= {pur.get('required_cadr_cfm')} CFM (Your CADR: {pur.get('your_cadr_cfm')} CFM, {pur.get('your_ach')} ACH)")
        if indoor_tips:
            lines.extend(["", "Indoor Actions:"])
            for tip in indoor_tips[:4]:
                lines.append(f"- {tip['tip']}")
        if watch_out:
            lines.extend(["", "Watch Out:"])
            for w in watch_out:
                lines.append(f"- {w}")
        lines.extend(["", "Sent via Saans Air Quality Assistant"])
        body_text = "\n".join(x for x in lines if x is not None and x != "")

        esc = html.escape
        verdicts_html = "".join(
            f"<li><strong>{esc(v['label'])}:</strong> {esc(v['status'].upper())} &mdash; {esc(v['detail'])}</li>"
            for v in plan["verdicts"]
        )
        psugs_html = ""
        if psugs:
            items = "".join(
                f"<li style='margin-bottom:6px;'><strong>[{esc(ps.get('tag', 'Personal'))}] {esc(ps['title'])}:</strong> "
                f"{esc(ps['detail'])} <em style='color:#506a76;'>({esc(ps['why'])})</em></li>"
                for ps in psugs
            )
            psugs_html = f"<h3 style='margin:16px 0 8px;font-size:15px;color:#0e5a8a;'>Personalized Suggestions</h3><ul style='margin:0 0 12px;padding-left:18px;'>{items}</ul>"
        daily_html = ""
        if daily_rows:
            ditems = "".join(
                f"<li><strong>{esc(d['slot'].title())}</strong> ({esc(d['window'])}, AQI ~{d['aqi']}): {esc(d['action'])}</li>"
                for d in daily_rows
            )
            daily_html = f"<h3 style='margin:16px 0 8px;font-size:15px;'>Day Schedule</h3><ul style='margin:0 0 12px;padding-left:18px;'>{ditems}</ul>"
        indoor_html = ""
        if indoor_tips:
            iitems = "".join(f"<li>{esc(tip['tip'])}</li>" for tip in indoor_tips[:4])
            indoor_html = f"<h3 style='margin:16px 0 8px;font-size:15px;'>Indoor Protection</h3><ul style='margin:0 0 12px;padding-left:18px;'>{iitems}</ul>"
        pm_line = " &bull; ".join(
            p for p in [
                f"PM2.5: <strong>{round(cur['pm25'])}</strong> &mu;g/m&sup3;" if cur.get("pm25") is not None else "",
                f"PM10: <strong>{round(cur['pm10'])}</strong> &mu;g/m&sup3;" if cur.get("pm10") is not None else "",
                f"NO2: <strong>{round(cur['no2'])}</strong>" if cur.get("no2") is not None else "",
                f"O3: <strong>{round(cur['o3'])}</strong>" if cur.get("o3") is not None else "",
            ] if p
        )
        best_html = ""
        if plan.get("best_window"):
            bw = plan["best_window"]
            best_html = f"<p style='margin:0 0 10px;'><strong>Cleanest window:</strong> {esc(bw['label'])}{' tomorrow' if bw.get('tomorrow') else ''} (AQI ~{bw['aqi']})</p>"
        greeting_html = f"<p style='margin:0 0 8px;font-size:13px;color:#324a55;'>Prepared for <strong>{esc(recipient_name)}</strong></p>" if recipient_name else ""
        pur_html = (
            f"<p style='margin:0 0 10px;font-size:13px;color:#324a55;'><strong>Purifier Sizing:</strong> Need &ge;{pur.get('required_cadr_cfm')} CFM &bull; Yours: {pur.get('your_cadr_cfm')} CFM ({pur.get('your_ach')} ACH)</p>"
            if pur else ""
        )
        html_body = (
            "<!doctype html><html><body style='font-family:system-ui,-apple-system,sans-serif;color:#11232c;line-height:1.5;max-width:640px;margin:0 auto;padding:20px;'>"
            "<div style='border:1px solid #d5e0e5;border-radius:14px;padding:22px;background:#f7fafb;'>"
            "<p style='margin:0 0 6px;font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:#4a6572;'>Saans Detailed Air Quality Report</p>"
            f"{greeting_html}"
            f"<h2 style='margin:0 0 10px;font-size:22px;'>{esc(name)} &mdash; AQI {naqi['value']} ({esc(naqi['category'])})</h2>"
            f"<p style='margin:0 0 8px;'>Breathing score: <strong>{plan.get('breathing_score', '-')}/100</strong> &bull; Main pollutant: <strong>{esc(naqi['dominant'])}</strong>"
            f"{' &bull; ' + pm_line if pm_line else ''}</p>"
            f"<p style='margin:0 0 10px;font-size:16px;'><strong>{esc(plan['headline'])}</strong></p>"
            f"<p style='margin:0 0 12px;color:#324a55;'>{esc(plan['summary'])}</p>"
            f"<p style='margin:0 0 10px;'><strong>Mask advice:</strong> {esc(plan['mask']['text'])}</p>"
            f"{best_html}{pur_html}{psugs_html}"
            f"<h3 style='margin:16px 0 8px;font-size:15px;'>Activity guidance</h3>"
            f"<ul style='margin:0 0 12px;padding-left:18px;'>{verdicts_html}</ul>"
            f"{daily_html}{indoor_html}"
            "<p style='margin:12px 0 0;font-size:12px;color:#5f7883;'>Sent directly from Saans Urban Air Quality Assistant</p>"
            "</div></body></html>"
        )
        return subject, body_text, html_body

    def _send_smtp_message(to_email: str, subject: str, body_text: str, html_body: str) -> None:
        msg = EmailMessage()
        msg["Subject"] = subject
        msg["From"] = cfg.smtp_from or cfg.smtp_user or "saans@localhost"
        msg["To"] = to_email
        msg.set_content(body_text)
        msg.add_alternative(html_body, subtype="html")
        if int(cfg.smtp_port) == 465:
            with smtplib.SMTP_SSL(cfg.smtp_host, cfg.smtp_port, timeout=12, context=ssl.create_default_context()) as srv:
                if cfg.smtp_user and cfg.smtp_pass:
                    srv.login(cfg.smtp_user, cfg.smtp_pass)
                srv.send_message(msg)
        else:
            with smtplib.SMTP(cfg.smtp_host, cfg.smtp_port, timeout=12) as srv:
                srv.ehlo()
                srv.starttls(context=ssl.create_default_context())
                srv.ehlo()
                if cfg.smtp_user and cfg.smtp_pass:
                    srv.login(cfg.smtp_user, cfg.smtp_pass)
                srv.send_message(msg)

    def _send_brevo_email(to_email: str, subject: str, html_body: str) -> None:
        raw_sender = cfg.brevo_sender_email or cfg.smtp_from or cfg.smtp_user or ""
        sender_name, sender_addr = parseaddr(raw_sender)
        sender_addr = (sender_addr or raw_sender).strip()
        if not sender_addr or "@" not in sender_addr:
            raise UpstreamError("Set BREVO_SENDER_EMAIL (or SMTP_USER) to a verified Brevo sender email.", status=400)
        payload = {
            "sender": {"name": sender_name or "Saans Air Assistant", "email": sender_addr},
            "to": [{"email": to_email}],
            "subject": subject,
            "htmlContent": html_body,
        }
        try:
            resp = requests.post(
                "https://api.brevo.com/v3/smtp/email",
                json=payload,
                headers={
                    "api-key": cfg.brevo_api_key,
                    "accept": "application/json",
                    "content-type": "application/json",
                },
                timeout=12,
            )
        except requests.RequestException as exc:
            log.warning("Brevo HTTPS send failed: %s", type(exc).__name__)
            raise UpstreamError("Could not reach Brevo email API right now.", status=502) from None
        if resp.status_code >= 400:
            detail = ""
            try:
                detail = str((resp.json() or {}).get("message") or "").strip()
            except ValueError:
                detail = ""
            log.warning("Brevo HTTP %s: %s", resp.status_code, detail[:120])
            if resp.status_code in (401, 403):
                raise UpstreamError("Brevo API authentication failed. Check BREVO_API_KEY and verified sender email.", status=502)
            if resp.status_code == 400:
                raise UpstreamError(detail or "Brevo rejected this email request. Verify sender and recipient addresses.", status=400)
            raise UpstreamError(f"Brevo email service returned HTTP {resp.status_code}.", status=502)

    def _deliver_email(to_email: str, subject: str, body_text: str, html_body: str) -> str:
        # Prefer HTTPS API when configured so Render free tier (which blocks SMTP ports 465/587) works out of the box
        if cfg.brevo_api_key:
            _send_brevo_email(to_email, subject, html_body)
            return "brevo"
        _send_smtp_message(to_email, subject, body_text, html_body)
        return "smtp"

    # ------------------------------------------------------------------ Google Sign-In & Sheets profiles
    def _current_user() -> dict | None:
        u = session.get("user")
        return u if isinstance(u, dict) and u.get("id") else None

    def _safe_profiles(uid: str) -> tuple[list[dict], str | None]:
        if not store.configured:
            return [], "Google Sheets storage is not configured in .env yet."
        try:
            return store.list_profiles(uid), None
        except UpstreamError as exc:
            log.warning("Sheets list failed: %s", exc)
            return [], str(exc)

    def _default_account(u: dict) -> dict:
        return {
            "display_name": u.get("name") or "",
            "phone": "",
            "home_city": "",
            "alert_aqi": 150,
            "health_notes": "",
            "age_group": "",
            "occupation": "",
            "sensitivities": [],
            "routine_window": "",
            "outdoor_activity": "",
            "mask_preference": "",
            "email_auto_enabled": False,
            "email_condition": "aqi_above",
            "email_schedule_time": "07:30",
            "email_interval_hours": 6,
            "email_location_id": "",
            "email_last_sent_at": "",
            "email_rules": [],
        }

    def _safe_account(u: dict) -> tuple[dict, str | None]:
        if not store.configured:
            return _default_account(u), "Google Sheets storage is not configured in .env yet."
        try:
            return store.get_user_details(u), None
        except UpstreamError as exc:
            log.warning("Sheets account read failed: %s", exc)
            return _default_account(u), str(exc)

    @app.get("/api/auth/me")
    def api_auth_me():
        u = _current_user()
        if not u:
            return jsonify(user=None, account=None, profiles=[], sheets_enabled=bool(store.configured), warning=None)
        account, acc_warn = _safe_account(u)
        session["account"] = account
        profiles, warn = _safe_profiles(u["id"])
        _cache_profiles_summary(profiles)
        return jsonify(user=u, account=account, profiles=profiles, sheets_enabled=bool(store.configured), warning=acc_warn or warn)

    @app.post("/api/auth/google")
    def api_auth_google():
        if not cfg.google_client_id:
            return jsonify(error="google_auth_unconfigured",
                           message="Google Sign-In is not configured on this server (missing GOOGLE_CLIENT_ID in .env)."), 503
        data = _body()
        token = str(data.get("credential") or "").strip()
        if not token:
            raise ValidationError("Google credential token is required.")
        try:
            user = token_verifier(token, cfg.google_client_id)
        except Exception:
            return jsonify(error="invalid_google_token", message="Could not verify your Google Sign-In token. Please try again."), 401
        session["user"] = user
        sheet_warn = None
        account = _default_account(user)
        if store.configured:
            try:
                account = store.upsert_user(user)
            except UpstreamError as exc:
                log.warning("Sheets user upsert failed: %s", exc)
                sheet_warn = str(exc)
        session["account"] = account
        profiles, list_warn = _safe_profiles(user["id"])
        _cache_profiles_summary(profiles)
        return jsonify(user=user, account=account, profiles=profiles, sheets_enabled=bool(store.configured), warning=sheet_warn or list_warn)

    @app.post("/api/account")
    def api_save_account():
        u = _current_user()
        if not u:
            return jsonify(error="auth_required", message="Please sign in with Google to update your profile details."), 401
        if not store.configured:
            return jsonify(error="sheets_unconfigured",
                           message="Google Sheets storage is not configured in .env (GOOGLE_SHEET_ID & service account)."), 503
        data = _body()
        try:
            alert_aqi = int(float(data.get("alert_aqi", 150)))
        except (TypeError, ValueError):
            raise ValidationError("Alert AQI threshold must be a number between 50 and 500.")
        if not 50 <= alert_aqi <= 500:
            raise ValidationError("Alert AQI threshold must be between 50 and 500.")
        cleaned = engine.clean_account({**data, "alert_aqi": alert_aqi})
        try:
            account = store.update_user_details(u, cleaned)
        except UpstreamError as exc:
            return jsonify(error="sheets_error", message=str(exc)), 502
        session["account"] = account
        return jsonify(account=account)

    @app.post("/api/auth/logout")
    def api_auth_logout():
        session.pop("user", None)
        session.pop("account", None)
        session.pop("profiles_summary", None)
        return jsonify(ok=True)

    @app.get("/api/profiles")
    def api_list_profiles():
        u = _current_user()
        if not u:
            return jsonify(error="auth_required", message="Please sign in with Google to view your saved profiles."), 401
        if not store.configured:
            return jsonify(error="sheets_unconfigured",
                           message="Google Sheets storage is not configured in .env (GOOGLE_SHEET_ID & service account)."), 503
        try:
            return jsonify(profiles=store.list_profiles(u["id"]))
        except UpstreamError as exc:
            return jsonify(error="sheets_error", message=str(exc)), 502

    @app.post("/api/profiles")
    def api_save_profile():
        u = _current_user()
        if not u:
            return jsonify(error="auth_required", message="Please sign in with Google to save your household profile."), 401
        if not store.configured:
            return jsonify(error="sheets_unconfigured",
                           message="Google Sheets storage is not configured in .env (GOOGLE_SHEET_ID & service account)."), 503
        data = _body()
        label = " ".join(str(data.get("label") or "").split())[:40] or "Home"
        raw_id = data.get("profile_id")
        profile_id = str(raw_id).strip()[:32] if raw_id else None
        lat, lon, city, name = resolve_location(data.get("location"))
        profile = engine.clean_profile(data.get("profile"))
        loc_payload = {
            "name": name,
            "lat": round(lat, 4),
            "lon": round(lon, 4),
            "city_id": city["id"] if city else None,
        }
        try:
            saved = store.save_profile(u["id"], u["email"], label, loc_payload, profile, profile_id=profile_id)
            all_profiles = store.list_profiles(u["id"])
            _cache_profiles_summary(all_profiles)
        except UpstreamError as exc:
            return jsonify(error="sheets_error", message=str(exc)), 502
        return jsonify(saved=saved, profiles=all_profiles)

    @app.delete("/api/profiles/<profile_id>")
    def api_delete_profile(profile_id):
        u = _current_user()
        if not u:
            return jsonify(error="auth_required", message="Please sign in with Google first."), 401
        if not store.configured:
            return jsonify(error="sheets_unconfigured", message="Google Sheets storage is not configured in .env."), 503
        try:
            deleted = store.delete_profile(u["id"], profile_id)
            if not deleted:
                return jsonify(error="not_found", message="Saved profile not found."), 404
            all_profiles = store.list_profiles(u["id"])
            _cache_profiles_summary(all_profiles)
            return jsonify(ok=True, profiles=all_profiles)
        except UpstreamError as exc:
            return jsonify(error="sheets_error", message=str(exc)), 502

    def process_scheduled_emails(now: dt.datetime | None = None) -> int:
        """Evaluate every auto-email enabled user and send detailed reports when conditions match."""
        if not cfg.smtp_host or not store.configured:
            return 0
        now_ist = (now or dt.datetime.now(engine.IST)).astimezone(engine.IST)
        try:
            entries = store.list_auto_email_users()
        except Exception as exc:
            log.warning("Auto-email user scan failed: %s", exc)
            return 0

        sent_count = 0
        hhmm_now = now_ist.strftime("%H:%M")
        for item in entries:
            u = item["user"]
            acc = item["account"]
            to_email = str(u.get("email") or "").strip()
            if not to_email:
                continue
            rules = acc.get("email_rules") or []
            if not rules and acc.get("email_auto_enabled"):
                rules = [{
                    "rule_id": "default",
                    "label": "Auto alert",
                    "enabled": True,
                    "condition": acc.get("email_condition") or "aqi_above",
                    "schedule_time": acc.get("email_schedule_time") or "07:30",
                    "interval_hours": int(acc.get("email_interval_hours") or 6),
                    "location_id": acc.get("email_location_id") or "",
                    "alert_aqi": int(acc.get("alert_aqi") or 150),
                    "last_sent_at": acc.get("email_last_sent_at") or "",
                }]
            profiles_list, _pw = _safe_profiles(u["id"])

            for rl in rules:
                if not rl.get("enabled"):
                    continue
                cond = rl.get("condition") or "aqi_above"
                sched_time = rl.get("schedule_time") or "07:30"
                interval_h = max(1, int(rl.get("interval_hours") or 6))
                alert_aqi = int(rl.get("alert_aqi") or acc.get("alert_aqi") or 150)
                last_dt = None
                raw_last = rl.get("last_sent_at") or ""
                if raw_last:
                    try:
                        last_dt = dt.datetime.fromisoformat(raw_last)
                        if last_dt.tzinfo is None:
                            last_dt = last_dt.replace(tzinfo=engine.IST)
                        else:
                            last_dt = last_dt.astimezone(engine.IST)
                    except ValueError:
                        last_dt = None

                chosen_prof = None
                target_pid = rl.get("location_id") or ""
                if target_pid:
                    chosen_prof = next((p for p in profiles_list if p.get("profile_id") == target_pid), None)
                if chosen_prof is None and profiles_list:
                    chosen_prof = profiles_list[0]

                if chosen_prof:
                    loc_obj = chosen_prof["location"]
                    prof_obj = engine.clean_profile(chosen_prof["profile"])
                elif acc.get("home_city"):
                    m = match_city_name(acc["home_city"])
                    loc_obj = {"city": m["id"]} if m else {"city": "delhi"}
                    prof_obj = engine.clean_profile({})
                else:
                    loc_obj = {"city": "delhi"}
                    prof_obj = engine.clean_profile({})

                try:
                    lat, lon, city, name = resolve_location(loc_obj)
                    air = _air(lat, lon, city, name, force=False)
                    plan = engine.build_plan(air, prof_obj, now=now_ist, account=acc)
                except Exception as exc:
                    log.warning("Auto-email air fetch failed for %s: %s", u["id"], exc)
                    continue

                cur_aqi = air["current"]["naqi"]["value"]
                daily_due = (hhmm_now >= sched_time) and (last_dt is None or last_dt.date() < now_ist.date())
                spike_due = (cur_aqi >= alert_aqi) and (last_dt is None or (now_ist - last_dt) >= dt.timedelta(hours=4))
                interval_due = (last_dt is None) or ((now_ist - last_dt) >= dt.timedelta(hours=interval_h))

                if cond == "daily_time":
                    due = daily_due
                elif cond == "interval_hours":
                    due = interval_due
                elif cond == "both":
                    due = daily_due or spike_due
                else:
                    due = spike_due

                if not due:
                    continue

                subject, body_text, html_body = _compose_detailed_email(air, plan, name, acc)
                try:
                    _deliver_email(to_email, subject, body_text, html_body)
                    try:
                        store.mark_auto_email_sent(u["id"], now_ist.isoformat(), rule_id=rl.get("rule_id"))
                    except TypeError:
                        store.mark_auto_email_sent(u["id"], now_ist.isoformat())
                    sent_count += 1
                except Exception as exc:
                    log.warning("Auto-email delivery failed for %s: %s", u["id"], type(exc).__name__)
        return sent_count

    app.process_scheduled_emails = process_scheduled_emails

    if (cfg.brevo_api_key or cfg.smtp_host) and store.configured and not os.environ.get("PYTEST_CURRENT_TEST"):
        def _auto_mail_loop():
            while True:
                try:
                    process_scheduled_emails()
                except Exception:
                    log.exception("Auto-email scheduler iteration failed")
                threading.Event().wait(60)

        t_sched = threading.Thread(target=_auto_mail_loop, name="saans-auto-mail", daemon=True)
        t_sched.start()

    # ------------------------------------------------------------------ errors
    @app.errorhandler(ValidationError)
    def _bad(e):
        return jsonify(error="invalid_request", message=str(e)), 400

    @app.errorhandler(AQUnavailable)
    def _down(e):
        return jsonify(error="air_data_unavailable", message=str(e), attempts=e.attempts), 503

    @app.errorhandler(404)
    def _404(e):
        return jsonify(error="not_found"), 404

    @app.errorhandler(413)
    def _413(e):
        return jsonify(error="too_large", message="Request body too large."), 413

    @app.errorhandler(Exception)
    def _500(e):
        from werkzeug.exceptions import HTTPException
        if isinstance(e, HTTPException):
            return jsonify(error=e.name.lower().replace(" ", "_")), e.code
        log.exception("unhandled error")
        return jsonify(error="server_error", message="Something went wrong on our side."), 500

    return app
