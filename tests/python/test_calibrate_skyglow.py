# T4.7: the calibration's NumPy model against src/sky/skyglow.cpu.js (tests/fixtures/skyglow-twin.json, written by
# tools/skyglow-twin.mjs), and the committed report against its tolerances.
import json
import math

import numpy as np
import pytest

import calibrate_skyglow as C
from conftest import ROOT

FIX = json.loads((ROOT / "tests" / "fixtures" / "skyglow-twin.json").read_text())


def test_medium_is_the_apps():
    m = C.medium(FIX["city"], FIX["baseM"])
    for key, v in FIX["medium"].items():
        if key in m:
            assert m[key] == pytest.approx(v, rel=1e-9), key


def test_emission_is_the_apps():
    lamps = {k: np.asarray(v, np.float64) for k, v in FIX["lamps"].items()}
    em = C.build_emission(FIX["grid"], np.asarray(FIX["radiance"]), np.asarray(FIX["ratio"]), lamps, FIX["k"], FIX["ledFactor"])
    assert em["streetLm"] == pytest.approx(FIX["emission"]["streetLm"], rel=1e-5)
    assert em["restLm"] == pytest.approx(FIX["emission"]["restLm"], rel=1e-5)
    assert np.allclose(em["street_a"], FIX["emission"]["streetA"], rtol=1e-5, atol=1e-12)
    assert np.allclose(em["rest_a"], FIX["emission"]["restA"], rtol=1e-5, atol=1e-12)


def test_direct_zenith_is_the_apps():
    lamps = {k: np.asarray(v, np.float64) for k, v in FIX["lamps"].items()}
    em = C.build_emission(FIX["grid"], np.asarray(FIX["radiance"]), np.asarray(FIX["ratio"]), lamps, FIX["k"], FIX["ledFactor"])
    m = C.medium(FIX["city"], FIX["baseM"])
    for p, z in zip(FIX["points"], FIX["zenith"]):
        for ch, key in (("street", "street"), ("rest", "rest")):
            L, LT = C.direct_luminance(FIX["grid"], em[f"{ch}_a"], em[f"{ch}_b"], m, p, gamma=FIX["gamma"], tau_moment=True)
            assert L == pytest.approx(z[key], rel=1e-4), (p, ch)
            assert LT == pytest.approx(z[key + "Tau"], rel=1e-4), (p, ch)


REPORT = ROOT / "data" / "skyglow_report-lv.json"


@pytest.mark.skipif(not REPORT.exists(), reason="calibrate_skyglow.py has not been run")
def test_report_residuals_within_tolerance():
    """Section 8.2's sky-glow rows. Fails if any fitted site's residual exceeds 0.5 or the median 0.3; the sites left
    out of the fit (with the reason in the report) and the shape checks are reported in the plan, not gated here."""
    r = json.loads(REPORT.read_text())
    excluded = set(r.get("fitChoices", {}).get("excluded", {}))
    fitted = [s for s in r["sites"] if s["id"] not in excluded]
    assert max(abs(s["residual"]) for s in fitted) <= 0.5
    assert float(np.median([abs(s["residual"]) for s in fitted])) <= 0.3
    assert 260 <= r["calibration"]["k"] <= 714  # the published range (section 7.8)


@pytest.mark.skipif(not REPORT.exists(), reason="calibrate_skyglow.py has not been run")
def test_constants_in_lights_json_are_the_reports():
    r = json.loads(REPORT.read_text())
    for city in ("lv", "slc"):
        lights = json.loads((ROOT / "public" / "data" / city / "lights.json").read_text())
        assert lights["calibration"]["k"] == pytest.approx(r["calibration"]["k"], rel=1e-3)
        assert lights["calibration"]["provisional"] == r["provisional"]


def test_emitter_zenith_is_the_apps():
    m = C.medium(FIX["city"], FIX["baseM"])
    for p, want in zip(FIX["points"], FIX["emitterZenith"]):
        assert C.emitters_zenith(FIX["emitters"], m, p, gamma=FIX["gamma"]) == pytest.approx(want, rel=2e-4), p
