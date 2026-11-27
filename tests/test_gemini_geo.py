"""Gemini self-healing, error classification, place lookup and the new endpoints."""
import pytest

from saans import app as appmod
from saans import gemini, geo, net
from saans.app import create_app, resolve_location
from saans.aq import AirService
from saans.config import Config
from saans.errors import GeminiError, UpstreamError, ValidationError
from conftest import NOW, REAL_REVERSE


def ok_body(text='{"ok": true}', finish="STOP"):
    return {"candidates": [{"content": {"parts": [{"text": text}]}, "finishReason": finish}]}


def run(monkeypatch, handler, cfg):
    calls = []

    def fake_post(url, body, headers=None, timeout=40):
        calls.append((url.split("/models/")[1].split(":")[0], body["generationConfig"]))
        assert headers == {"x-goog-api-key": cfg.gemini_key}      # key only ever in a header
        assert cfg.gemini_key not in url
        return handler(len(calls), calls[-1])

    monkeypatch.setattr(net, "post_json", fake_post)
    return calls


# ------------------------------------------------------------------ classification
@pytest.mark.parametrize("status,detail,kind", [
    (400, "API key not valid. Please pass a valid API key.", "key_invalid"),
    (401, "", "key_invalid"), (403, "PERMISSION_DENIED", "permission"),
    (404, "models/x is not found for API version v1beta", "model_not_found"),
    (400, "models/gemini-2.5-flash is no longer available", "model_not_found"),
    (429, "Resource exhausted", "quota"), (503, "overloaded", "unavailable"),
    (400, "Unknown name thinkingConfig", "bad_request"), (None, "", "network"),
    (400, "thinking_budget is not supported for this model", "bad_request"),   # shape, not model
    (400, "temperature is not supported for this model", "bad_request"),
])
def test_classify(status, detail, kind):
    assert gemini.classify(UpstreamError("x", status=status, detail=detail)) == kind


# ------------------------------------------------------------------ self-healing
def test_first_variant_disables_thinking_and_allows_big_output(monkeypatch, cfg):
    calls = run(monkeypatch, lambda n, c: ok_body(), cfg)
    assert gemini.generate_json("s", "p", cfg) == {"ok": True}
    gc = calls[0][1]
    assert gc["thinkingConfig"] == {"thinkingBudget": 0} and gc["maxOutputTokens"] == 8192
    assert gc["responseMimeType"] == "application/json"
    assert gemini.current_model(cfg) == cfg.gemini_model


def test_falls_through_thinking_shapes_then_remembers(monkeypatch, cfg):
    def handler(n, c):
        gc = c[1]
        if "thinkingConfig" in gc and "thinkingBudget" in gc["thinkingConfig"]:
            raise UpstreamError("HTTP 400", 400, "thinking_budget is not supported for this model")
        return ok_body()
    calls = run(monkeypatch, handler, cfg)
    assert gemini.generate_json("s", "p", cfg) == {"ok": True}
    assert calls[1][1]["thinkingConfig"] == {"thinkingLevel": "low"}
    calls.clear()
    gemini.generate_json("s", "p", cfg)
    assert len(calls) == 1 and "thinkingLevel" in calls[0][1]["thinkingConfig"]      # remembered


def test_retired_model_falls_back_to_alias(monkeypatch):
    cfg = Config(gemini_key="K", gemini_model="gemini-2.5-flash")

    def handler(n, c):
        if c[0] == "gemini-2.5-flash":
            raise UpstreamError("HTTP 404", 404, "models/gemini-2.5-flash is not found")
        return ok_body()
    calls = run(monkeypatch, handler, cfg)
    assert gemini.generate_json("s", "p", cfg) == {"ok": True}
    assert calls[-1][0] == "gemini-flash-latest" and gemini.current_model(cfg) == "gemini-flash-latest"


def test_quota_on_one_model_tries_the_next(monkeypatch, cfg):
    def handler(n, c):
        if c[0] == cfg.gemini_model:
            raise UpstreamError("HTTP 429", 429, "quota")
        return ok_body()
    run(monkeypatch, handler, cfg)
    assert gemini.generate_json("s", "p", cfg) == {"ok": True}
    assert gemini.current_model(cfg) == "gemini-flash-lite-latest"


def test_bad_key_is_fatal_immediately_and_key_is_scrubbed(monkeypatch, cfg):
    def handler(n, c):
        raise UpstreamError("HTTP 400", 400, f"API key not valid {cfg.gemini_key}")
    calls = run(monkeypatch, handler, cfg)
    with pytest.raises(GeminiError) as ei:
        gemini.generate_json("s", "p", cfg)
    assert ei.value.kind == "key_invalid" and len(calls) == 1
    assert cfg.gemini_key not in str(ei.value)


def test_truncated_output_is_reported_as_such(monkeypatch, cfg):
    run(monkeypatch, lambda n, c: ok_body('{"headline": "Keep the ki', "MAX_TOKENS"), cfg)
    with pytest.raises(GeminiError) as ei:
        gemini.generate_json("s", "p", cfg)
    assert ei.value.kind == "truncated"


def test_thought_parts_and_code_fences_are_ignored(monkeypatch, cfg):
    body = {"candidates": [{"content": {"parts": [{"text": "reasoning...", "thought": True},
                                                  {"text": '```json\n{"a": 1}\n```'}]}}]}
    run(monkeypatch, lambda n, c: body, cfg)
    assert gemini.generate_json("s", "p", cfg) == {"a": 1}


def test_blocked_and_missing_key(monkeypatch, cfg):
    run(monkeypatch, lambda n, c: {"promptFeedback": {"blockReason": "SAFETY"}}, cfg)
    with pytest.raises(GeminiError) as ei:
        gemini.generate_json("s", "p", cfg)
    assert ei.value.kind == "blocked"
    with pytest.raises(GeminiError) as ei:
        gemini.generate_json("s", "p", Config())
    assert ei.value.kind == "no_key"


# ------------------------------------------------------------------ geo.search / reverse
def test_search_filters_non_india_dedupes_and_sanitises(monkeypatch):
    rows = {"results": [
        {"name": "Kochi", "admin1": "Kerala", "admin2": "Ernakulam", "country_code": "IN", "latitude": 9.93, "longitude": 76.26},
        {"name": "Kochi", "admin1": "Kerala", "country_code": "IN", "latitude": 9.94, "longitude": 76.27},
        {"name": "Kochi", "admin1": "Kōchi", "country_code": "JP", "latitude": 33.5, "longitude": 133.5},
        {"name": "<b>Evil</b>{x}", "admin1": "State", "country_code": "IN", "latitude": 20, "longitude": 78},
        {"name": "Broken", "country_code": "IN"},
    ]}
    seen = {}

    def fake(url, params=None, headers=None, timeout=8):
        seen.update(params)
        return rows
    monkeypatch.setattr(net, "get_json", fake)
    out = geo.search("  kochi ")
    assert seen["countryCode"] == "IN" and seen["name"] == "kochi"
    assert len(out) == 2 and out[0]["name"] == "Kochi"           # JP row, duplicate and broken row dropped
    assert out[0]["label"] == "Kochi, Ernakulam, Kerala"
    assert not any(c in out[1]["name"] for c in "<>{}")
    assert geo.search("kochi") == out                       # cached: no second upstream call needed


@pytest.mark.parametrize("q", ["", "a", "x" * 80, "<script>", "delhi; drop"])
def test_search_rejects_bad_queries(q):
    with pytest.raises(ValidationError):
        geo.search(q)


def test_reverse_parses_caches_and_throttles(monkeypatch):
    n = {"calls": 0}

    def fake(url, params=None, headers=None, timeout=6):
        n["calls"] += 1
        assert "Saans" in headers["User-Agent"]
        return {"address": {"town": "Alappuzha", "state": "Kerala", "country_code": "in"}}
    monkeypatch.setattr(net, "get_json", fake)
    t = [100.0]
    r = REAL_REVERSE(9.49, 76.33, clock=lambda: t[0])
    assert r == {"name": "Alappuzha, Kerala", "city": "Alappuzha", "state": "Kerala", "country_code": "in"}
    assert REAL_REVERSE(9.49, 76.33, clock=lambda: t[0]) == r and n["calls"] == 1             # cached
    assert REAL_REVERSE(10.5, 77.3, clock=lambda: t[0] + 0.2) is None and n["calls"] == 1     # throttled: no call
    assert REAL_REVERSE(10.5, 77.3, clock=lambda: t[0] + 2) is not None and n["calls"] == 2


def test_reverse_survives_upstream_failure(monkeypatch):
    def boom(*a, **k):
        raise UpstreamError("Timeout")
    monkeypatch.setattr(net, "get_json", boom)
    assert REAL_REVERSE(9.0, 76.0) is None


# ------------------------------------------------------------------ resolve_location
def test_resolve_uses_reverse_name_and_adds_cpcb_hint(monkeypatch):
    monkeypatch.setattr(appmod.geo, "reverse", lambda la, lo, **k: {
        "name": "Thrissur, Kerala", "city": "Thrissur", "state": "Kerala", "country_code": "in"})
    p = resolve_location({"lat": 10.52, "lon": 76.21})
    assert p["name"] == "Thrissur, Kerala" and p["city"] is None and p["hints"] == ["Thrissur"]


def test_resolve_rejects_foreign_point_inside_bbox(monkeypatch):
    monkeypatch.setattr(appmod.geo, "reverse", lambda la, lo, **k: {
        "name": "Kathmandu", "city": "Kathmandu", "state": "", "country_code": "np"})
    with pytest.raises(ValidationError, match="India only"):
        resolve_location({"lat": 27.7, "lon": 85.3})            # inside the rough bbox, but Nepal


def test_resolve_fallback_names_when_reverse_unavailable():
    assert resolve_location({"lat": 28.62, "lon": 77.21})["name"] == "Delhi area"
    assert resolve_location({"lat": 18.0, "lon": 74.5})["name"] == "Near Pune"        # Satara: <120 km of a listed city
    far = resolve_location({"lat": 11.0, "lon": 92.7})                                  # Andamans: nothing close
    assert far["name"].endswith("°E") and far["city"] is None


# ------------------------------------------------------------------ endpoints
@pytest.fixture
def client(cfg, monkeypatch, model_payload):
    from saans import providers
    from saans.errors import ProviderError
    monkeypatch.setattr(providers, "fetch_openmeteo_aq", lambda la, lo, now=None: model_payload)
    monkeypatch.setattr(providers, "fetch_weather", lambda la, lo: None)

    def down(*a, **k):
        raise ProviderError("down")
    monkeypatch.setattr(providers, "fetch_openaq", down)
    monkeypatch.setattr(providers, "fetch_cpcb", down)
    svc = AirService(cfg, now_fn=lambda: NOW.astimezone(providers.utcnow().tzinfo))
    return lambda **kw: create_app(cfg, air_service=svc, **kw).test_client()


def test_geocode_endpoint(client, monkeypatch):
    monkeypatch.setattr(geo, "search", lambda q: [{"name": "Kochi", "label": "Kochi, Kerala", "state": "Kerala",
                                                   "district": "", "lat": 9.9, "lon": 76.2}])
    c = client()
    assert c.get("/api/geocode?q=koc").get_json()["results"][0]["label"] == "Kochi, Kerala"

    def boom(q):
        raise UpstreamError("Timeout")
    monkeypatch.setattr(geo, "search", boom)
    r = c.get("/api/geocode?q=koc")
    assert r.status_code == 503 and r.get_json()["error"] == "search_unavailable"

def test_geocode_rejects_short_query(client):
    assert client().get("/api/geocode?q=a").status_code == 400


def test_arbitrary_indian_coordinates_get_a_plan(client, monkeypatch):
    monkeypatch.setattr(appmod.geo, "reverse", lambda la, lo, **k: {
        "name": "Munnar, Kerala", "city": "Munnar", "state": "Kerala", "country_code": "in"})
    body = {"location": {"lat": 10.089, "lon": 77.059}, "profile": {}, "ai": False}
    j = client().post("/api/plan", json=body).get_json()
    assert j["air"]["location"]["name"] == "Munnar, Kerala" and j["air"]["location"]["city_id"] is None
    assert j["plan"]["verdicts"]


def test_ai_status_reports_reason_and_caches(client):
    calls = []

    def bad(system, prompt, cfg):
        calls.append(1)
        raise GeminiError("API key not valid", "key_invalid")
    c = client(generate=bad)
    j = c.get("/api/ai-status").get_json()
    assert j["ok"] is False and j["kind"] == "key_invalid" and j["configured"] is True
    c.get("/api/ai-status")
    assert len(calls) == 1                                   # cached for a minute
    assert client(generate=lambda s, p, cfg: {"ok": True}).get("/api/ai-status").get_json()["ok"] is True
    nokey = create_app(Config(), air_service=None).test_client().get("/api/ai-status").get_json()
    assert nokey == {"configured": False, "ok": False, "kind": "no_key",
                     "message": "GEMINI_API_KEY is not set on this server."}


def test_plan_reports_gemini_failure_kind_and_translates_verdicts(client):
    def hindi(system, prompt, cfg):
        assert "Devanagari" in prompt
        return {"headline": "आज बच्चों को घर के अंदर रखें।", "summary": "PM2.5 बहुत ज़्यादा है, इसलिए घर में रहें।",
                "verdicts": [{"id": "exercise", "label": "बाहर कसरत", "detail": "घर के अंदर करें।", "why": "तेज़ साँस से ज़्यादा कण अंदर जाते हैं।"}],
                "mask_text": "बाहर N95 पहनें।"}
    body = {"location": {"city": "delhi"}, "profile": {"members": ["children"], "lang": "hi"}}
    j = client(generate=hindi).post("/api/plan", json=body).get_json()
    assert j["ai"]["used"] is True
    assert j["plan"]["headline"].startswith("आज")
    ex = next(v for v in j["plan"]["verdicts"] if v["id"] == "exercise")
    assert ex["label"] == "बाहर कसरत" and ex["status"] in ("go", "limit", "avoid")    # status untouched
    assert j["plan"]["mask"]["text"] == "बाहर N95 पहनें।"

    def fail(system, prompt, cfg):
        raise GeminiError("Gemini ran out of output tokens", "truncated")
    j = client(generate=fail).post("/api/plan", json=body).get_json()
    assert j["ai"]["used"] is False and j["ai"]["kind"] == "truncated" and "tokens" in j["ai"]["detail"]
