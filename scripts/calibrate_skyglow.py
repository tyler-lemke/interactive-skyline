# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "scipy", "pyproj"]
# ///
"""Usage: calibrate_skyglow.py <city> [--sites tests/reference/sky_brightness_sites.json] [--no-write]

The sky-glow model's calibration (plan 01, section 7.8 step 4; task T4.7): the NumPy twin of src/sky/skyglow.cpu.js's
direct sums (`directZenith`, held to it by tests/fixtures/skyglow-twin.json), run over the city's night-lights grid
and street-lamp cells, fitted to measured zenith brightness by least squares in magnitudes:

  k           nW cm-2 sr-1 per cd/m2: the satellite's radiance over the ground's upward luminance (published 260 to 714;
              Otus 3 fits 278 and 371)
  gamma       the multiple-scattering factor: each source's light is multiplied by (1 + gamma tau) along its path
  ledFactor   the LED correction: the satellite's band starts at 500 nm and under-reports white LED light; street LED
              lumens are raised by it
  facadeEscape  the share of the registry's towers' facade light that leaves the street canyon for the sky (0 to 1; the
              rest strikes neighbouring walls and ground, where most of it is absorbed)

The model is linear in emission, so each site's zenith is a sum of precomputed responses:
  art = (1 + gamma tau) [ Z(base as the rest) / k - Z(street lamps as the rest) + Z(street lamps) + (ledFactor - 1) Z(LED)
                          + Z(the registry's buildings) ]
with Z the direct sum for unit coefficients (the street lamps' satellite share is taken out of the rest and put back
with the street lamps' own distribution). Then the shape checks of section 8.2: the fall-off with distance against the
Park Service's Garstang run, the total emission against Duriscoe, Luginbuhl and Elvidge (2014), a second model
(Duriscoe et al. 2018's distance kernel) and the dome seen from Death Valley.

Writes the constants to public/data/<city>/lights.json (`calibration`) and the residuals to
data/skyglow_report-<city>.json. A city without measured sites (Salt Lake City) gets the fitted city's constants
(`--from lv`), and its report lists predictions only.

With the stand-in night-lights grid (public/data/<city>/nightlights.json `source: "stand-in"`) every constant is
PROVISIONAL and must be fitted again on the real VNP46A4 grid; the report says so.
"""
import argparse
import json
import math
import sys
from datetime import date
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
EFFECTIVE_RADIUS = 6371000 * 7 / 6
G_GROUND, F_STREET, PSI4 = 0.15, 0.02, 0.554
LUMINAIRE_EFFICIENCY = 0.85
# src/sky/atmosphere/params.js at 550 nm: molecules (Bucholtz), the city's clear air (decision 18), the free troposphere
RAYLEIGH_550_PER_M, RAYLEIGH_SCALE_M = 1.16e-5, 8434.0
FREE_TROPOSPHERE_AOD, FREE_TROPOSPHERE_SCALE_M = 0.02, 8000.0
CLEAR_AIR = {"lv": {"aod550": 0.06, "layerHeightM": 2500, "ssa": 0.93, "g": 0.76},
             "slc": {"aod550": 0.08, "layerHeightM": 1800, "ssa": 0.93, "g": 0.76}}
MAX_G = 0.82
SAMPLES = 48
# The default fit (phase 4, recorded in plan 01's phase 4 outcome): with every parameter free the fit is ill-conditioned
# on the stand-in grid (k and gamma trade along a valley to the bounds; the LED correction is undetermined because the
# stand-in's LED share hardly varies between the sites' directions), so gamma and the LED correction are held at
# priors and k alone is fitted. Free them with --free once the real grid is in.
DEFAULT_FIXED = {"gamma": 0.25, "ledFactor": 1.0, "facadeEscape": 0.35}
FIXED_WHY = ("gamma 0.25: second-order scattering adds 15 to 30 % to the first order near a city at these optical depths "
             "(Kocifaj 2007; Aube's ILLUMINA runs); ledFactor 1: the stand-in carries no information on it; facadeEscape 0.35: "
             "the sky-view factor half way up a facade in a dense core of towers is about a third (fitted freely it went to 0 "
             "on the stand-in, which would leave the towers no part in the sky glow, against the physics)")
DEFAULT_EXCLUDE = ["tule-springs"]
EXCLUDE_WHY = {"tule-springs": ("its coordinates are approximate and its reading (20.7) is 1.3 mag darker than Mt. Charleston Road "
                                "(19.4) at about the same distance; with the approximate place no distance model reproduces both. "
                                "Reported, not fitted, until the paper's coordinates are in")}


# ---------------------------------------------------------------- the medium (skyglow.cpu.js glowMedium)
def medium(city, base_m):
    c = CLEAR_AIR[city]
    beta = max(0.0, c["aod550"] - FREE_TROPOSPHERE_AOD) / c["layerHeightM"]
    bg = FREE_TROPOSPHERE_AOD / FREE_TROPOSPHERE_SCALE_M
    return {"ray": RAYLEIGH_550_PER_M, "rayH": RAYLEIGH_SCALE_M, "rayBase": math.exp(-base_m / RAYLEIGH_SCALE_M),
            "mieSca": beta * c["ssa"], "mieExt": beta, "mieH": max(50.0, c["layerHeightM"]),
            "bgSca": bg * c["ssa"], "bgExt": bg, "bgH": FREE_TROPOSPHERE_SCALE_M, "g": min(MAX_G, c["g"])}


def layer_mean(dh, H):
    x = np.asarray(dh, dtype=np.float64) / H
    small = np.abs(x) < 1e-4
    return np.where(small, 1 - x / 2, (1 - np.exp(-x)) / np.where(small, 1, x))


def slant_depth(m, h0, h1, length):
    h0, h1 = np.asarray(h0, np.float64), np.asarray(h1, np.float64)
    lo = np.maximum(0, np.minimum(h0, h1))
    dh = np.abs(h1 - h0)
    return length * (m["ray"] * m["rayBase"] * np.exp(-lo / m["rayH"]) * layer_mean(dh, m["rayH"])
                     + m["mieExt"] * np.exp(-lo / m["mieH"]) * layer_mean(dh, m["mieH"])
                     + m["bgExt"] * np.exp(-lo / m["bgH"]) * layer_mean(dh, m["bgH"]))


def rayleigh_phase(c):
    return 3 / (16 * math.pi) * (1 + c * c)


def mie_phase(c, g):
    g2 = g * g
    return (3 / (8 * math.pi)) * (1 - g2) * (1 + c * c) / ((2 + g2) * np.power(np.maximum(1 + g2 - 2 * g * c, 1e-6), 1.5))


# ---------------------------------------------------------------- emission (skyglow.cpu.js buildEmission)
def upward_fraction(ratio):
    return np.clip(0.05 + 0.15 * (ratio - 1), 0.05, 0.2)


def garstang_i0(gle, F):
    return gle * 2 * G_GROUND * (1 - F) / (2 * math.pi)


def psi4_coefficient(a, F):
    return a * PSI4 * F / (2 * G_GROUND * (1 - F))


def gle_from_i0(a, F):
    return math.pi * a / (G_GROUND * (1 - F))


def build_emission(grid, radiance, ratio, lamps, k, led_factor=1.0):
    """The same as the JS: per cell (street a, b; rest a, b) in cd/m2, and lumens."""
    area = grid["step"] ** 2
    seen = (lamps["sodium"] + lamps["led"] + lamps["other"]) * LUMINAIRE_EFFICIENCY if lamps is not None else np.zeros_like(radiance)
    led = lamps["led"] * LUMINAIRE_EFFICIENCY if lamps is not None else np.zeros_like(radiance)
    base = np.maximum(radiance, 0) / k
    full = garstang_i0(seen / area, F_STREET)
    street_seen = np.minimum(full, base)
    scale = np.where(seen > 0, street_seen / np.where(full > 0, full, 1), 0)
    street_a = street_seen + garstang_i0((led_factor - 1) * led * scale / area, F_STREET)
    F = upward_fraction(ratio)
    rest_a = base - street_seen
    return {"street_a": street_a, "street_b": psi4_coefficient(street_a, F_STREET), "rest_a": rest_a, "rest_b": psi4_coefficient(rest_a, F),
            "streetLm": float((gle_from_i0(street_a, F_STREET) * area).sum()), "restLm": float((gle_from_i0(rest_a, F) * area).sum())}


def cell_centres(grid):
    xs = grid["x0"] + (np.arange(grid["nx"]) + 0.5) * grid["step"]
    ys = grid["y0"] + (np.arange(grid["ny"]) + 0.5) * grid["step"]
    X, Y = np.meshgrid(xs, ys)
    return X.ravel(), -Y.ravel()  # world x, world z


# ---------------------------------------------------------------- direct sums (skyglow.cpu.js directZenith)
def direct_luminance(grid, A, B, m, pos, view=(0.0, 1.0, 0.0), gamma=0.0, samples=SAMPLES, top_m=20000.0, max_m=None, tau_moment=False):
    """Artificial luminance (cd/m2) at world `pos` looking along `view` from cells of Lambert and psi^4 coefficients
    A, B (cd/m2, flat arrays on `grid`). Vertical views march to `top_m` with quadratic spacing in height, as the JS;
    slanted views march `max_m` along the ray (quadratic spacing in distance). Returns L (and the tau-weighted L)."""
    cx, cz = cell_centres(grid)
    keep = (A > 0) | (B > 0)
    cx, cz, A, B = cx[keep], cz[keep], A[keep], B[keep]
    area = grid["step"] ** 2
    v = np.asarray(view, np.float64)
    v = v / np.linalg.norm(v)
    vertical = abs(v[1] - 1) < 1e-12
    L = 0.0
    LT = 0.0
    tauV = 0.0
    prev_h, prev_t = pos[1], 0.0
    kc = (1 - v[1] * v[1]) / (2 * EFFECTIVE_RADIUS)
    if not vertical and max_m is None:
        max_m = 200000.0
    for s in range(samples):
        a, b = s / samples, (s + 1) / samples
        if vertical:
            h0, h1 = pos[1] + (top_m - pos[1]) * a * a, pos[1] + (top_m - pos[1]) * b * b
            h, dt = 0.5 * (h0 + h1), h1 - h0
            px, pz = pos[0], pos[2]
            tauV += float(slant_depth(m, prev_h, h, h - prev_h))
            prev_h = h
        else:
            ta, tb = max_m * a * a, max_m * b * b
            t, dt = 0.5 * (ta + tb), tb - ta
            h = pos[1] + v[1] * t - t * t * kc
            if h <= 0:
                break
            if h > top_m:
                break
            px, pz = pos[0] + v[0] * t, pos[2] + v[2] * t
            tauV += float(slant_depth(m, max(prev_h, 0), h, t - prev_t))
            prev_h, prev_t = h, t
        ray = m["ray"] * m["rayBase"] * math.exp(-h / m["rayH"])
        mie = m["mieSca"] * math.exp(-h / m["mieH"]) + m["bgSca"] * math.exp(-h / m["bgH"])
        dx, dz = px - cx, pz - cz
        s2 = dx * dx + dz * dz
        he = h - s2 / (2 * EFFECTIVE_RADIUS)
        ok = he > 0
        if not ok.any():
            continue
        dx, dz, s2, he, Ak, Bk = dx[ok], dz[ok], s2[ok], he[ok], A[ok], B[ok]
        r2 = s2 + he * he
        r = np.sqrt(r2)
        cos = he / r
        psi = np.arccos(np.clip(cos, -1, 1))
        I = area * (Ak * cos + Bk * psi ** 4)
        tau = slant_depth(m, 0, he, r)
        E = I * np.exp(-tau) / r2
        # the light travels along (dx, he, dz) / r; toward the viewer is -v
        cs = -(dx * v[0] + he * v[1] + dz * v[2]) / r
        ph = ray * rayleigh_phase(cs) + mie * mie_phase(cs, m["g"])
        Tv = math.exp(-tauV)
        L += float((E * ph * (1 + gamma * tau)).sum()) * Tv * dt
        LT += float((E * ph * tau).sum()) * Tv * dt
    return (L, LT) if tau_moment else L


# ---------------------------------------------------------------- the registry's buildings (skyglow.cpu.js addEmitter,
# phaseTable, inscatter; skyglow.js emitterZenith): facade emitters as points softened over EMITTER_SOFT_M, their
# light at each height summed and scattered down with the one-sided lobe of the app
EMITTER_SOFT_M = 150.0
PT = {"g": 17, "mu": 33, "th": 96, "ph": 24}
_phase_tables = {}


def phase_table(g):
    key = round(g, 4)
    if key in _phase_tables:
        return _phase_tables[key]
    ray = np.zeros((PT["g"], PT["mu"]))
    mie = np.zeros((PT["g"], PT["mu"]))
    i = np.arange(PT["th"])
    ct = 1 - 2 * (i + 0.5) / PT["th"]
    st = np.sqrt(1 - ct * ct)
    ph = 2 * math.pi * (np.arange(PT["ph"]) + 0.5) / PT["ph"]
    for a in range(PT["g"]):
        g_in = min(a / (PT["g"] - 1), 0.995)
        n = (2 * max(g_in, 0.01) - 1) / max(1 - g_in, 1e-3)
        w = np.where(ct > 0, np.power(np.maximum(ct, 1e-300), n), 0.0)
        keep = w > 0
        x = (st[keep][:, None] * np.cos(ph)[None, :]).ravel()
        z = np.repeat(ct[keep], PT["ph"])
        ww = np.repeat(w[keep], PT["ph"])
        for b in range(PT["mu"]):
            mu = -1 + 2 * b / (PT["mu"] - 1)
            sv = math.sqrt(max(0.0, 1 - mu * mu))
            c = x * sv + z * mu
            ray[a, b] = float((ww * rayleigh_phase(c)).sum() / ww.sum())
            mie[a, b] = float((ww * mie_phase(c, g)).sum() / ww.sum())
    _phase_tables[key] = (ray, mie)
    return ray, mie


def lookup_phase(t, g_in, mu):
    fa = min(max(g_in, 0.0), 1.0) * (PT["g"] - 1)
    fb = (min(max(mu, -1.0), 1.0) + 1) * 0.5 * (PT["mu"] - 1)
    a0, b0 = min(int(math.floor(fa)), PT["g"] - 2), min(int(math.floor(fb)), PT["mu"] - 2)
    ta, tb = fa - a0, fb - b0
    out = []
    for arr in t:
        out.append((arr[a0, b0] * (1 - tb) + arr[a0, b0 + 1] * tb) * (1 - ta) + (arr[a0 + 1, b0] * (1 - tb) + arr[a0 + 1, b0 + 1] * tb) * ta)
    return out


def facade_intensity(ipk, c):
    s = np.sqrt(np.maximum(0, 1 - c * c))
    return ipk * (s + np.where(c > 0, (G_GROUND * math.pi / 2) * c, 0))


def emitters_zenith(emitters, m, pos, gamma=0.0, samples=96, top_m=20000.0, tau_moment=False):
    """skyglow.js emitterZenith: the zenith luminance (cd/m2) the facade emitters put over `pos`."""
    if not emitters:
        return (0.0, 0.0) if tau_moment else 0.0
    E = np.array([e["position"] for e in emitters], np.float64)
    ipk = np.array([e["intensityCd"] for e in emitters], np.float64)
    up = np.array([e.get("upCd", 0) for e in emitters], np.float64)
    ex, ey, ez = E[:, 0], np.maximum(E[:, 1], 0), E[:, 2]
    p = (pos[0], max(pos[1], 1.0), pos[2])
    t = phase_table(m["g"])
    L = LT = 0.0
    tauV, prev_h = 0.0, p[1]
    for s in range(samples):
        a, b = s / samples, (s + 1) / samples
        h0, h1 = p[1] + (top_m - p[1]) * a * a, p[1] + (top_m - p[1]) * b * b
        h, dt = 0.5 * (h0 + h1), h1 - h0
        tauV += float(slant_depth(m, prev_h, h, h - prev_h))
        prev_h = h
        dx, dz = p[0] - ex, p[2] - ez
        s2 = dx * dx + dz * dz
        dh = h - ey - s2 / (2 * EFFECTIVE_RADIUS)
        ok = (h - s2 / (2 * EFFECTIVE_RADIUS)) > 0
        r2 = s2 + dh * dh + EMITTER_SOFT_M ** 2
        r = np.sqrt(r2)
        c = dh / r
        I = facade_intensity(ipk, c) + np.where(c > 0, up * c, 0)
        tau = slant_depth(m, ey, ey + dh, r)
        Eh = np.where(ok, I * np.exp(-tau) / r2, 0)
        moments = []
        for weight in (1 + gamma * tau, tau):
            e_ = Eh * weight
            F = np.array([(e_ * dx / r).sum(), (e_ * dh / r).sum(), (e_ * dz / r).sum()])
            Es = float(e_.sum())
            if Es <= 0:
                moments.append(0.0)
                continue
            Fl = float(np.linalg.norm(F))
            mu = -(F[1]) / Fl if Fl > 0 else 0.0  # the viewer looks up: -v = (0, -1, 0)
            pr, pm = lookup_phase(t, Fl / Es, mu)
            ray = m["ray"] * m["rayBase"] * math.exp(-h / m["rayH"])
            mie = m["mieSca"] * math.exp(-h / m["mieH"]) + m["bgSca"] * math.exp(-h / m["bgH"])
            moments.append(Es * (ray * pr + mie * pm))
        Tv = math.exp(-tauV)
        L += moments[0] * Tv * dt
        LT += moments[1] * Tv * dt
    return (L, LT) if tau_moment else L


# ---------------------------------------------------------------- data
def load_city(city):
    pub = ROOT / "public" / "data" / city
    meta = json.loads((pub / "nightlights.json").read_text())
    g = meta["grids"]["metro"]
    blob = (pub / g["file"]).read_bytes()
    n = g["nx"] * g["ny"]
    v = np.frombuffer(blob[: 2 * n], dtype="<u2").astype(np.float64)
    radiance = (v / 256) ** 2
    ratio = np.frombuffer(blob[2 * n: 3 * n], dtype=np.uint8).astype(np.float64) / 64
    lmeta = json.loads((pub / "lamp-cells.json").read_text())
    la = np.frombuffer((pub / "lamp-cells.bin").read_bytes(), dtype="<f4").astype(np.float64).reshape(3, -1)
    lamps = {"sodium": la[0], "led": la[1], "other": la[2]}
    grid = {"x0": g["x0"], "y0": g["y0"], "step": g["step"], "nx": g["nx"], "ny": g["ny"]}
    assert (lmeta["nx"], lmeta["ny"]) == (g["nx"], g["ny"])
    terrain = json.loads((pub / "terrain.json").read_text())
    cities = json.loads((ROOT / "data" / "cities.json").read_text())
    em_path = ROOT / "data" / "derived" / city / "emitters.json"
    emitters = json.loads(em_path.read_text())["emitters"] if em_path.exists() else []
    return {"meta": meta, "grid": grid, "radiance": radiance, "ratio": ratio, "lamps": lamps, "proj": terrain["projection"],
            "base": cities[city]["base"], "standIn": meta.get("source") == "stand-in", "emitters": emitters}


def site_points(sites, proj):
    from pyproj import Transformer
    tr = Transformer.from_crs("EPSG:4326", proj, always_xy=True)
    out = []
    for s in sites:
        if "ring" in s:
            r = s["ring"]["radiusKm"] * 1000
            pts = [(r * math.sin(2 * math.pi * i / s["ring"]["azimuths"]), 2.0, -r * math.cos(2 * math.pi * i / s["ring"]["azimuths"])) for i in range(s["ring"]["azimuths"])]
        else:
            x, y = tr.transform(s["lon"], s["lat"])
            pts = [(x, 2.0, -y)]
        out.append(pts)
    return out


# ---------------------------------------------------------------- the responses and the fit
def responses(d, m, points):
    """Per site (averaged over its points): Z (L and the tau moment) of each of the four components."""
    g, lamps = d["grid"], d["lamps"]
    area = g["step"] ** 2
    F_rest = upward_fraction(d["ratio"])
    seen = (lamps["sodium"] + lamps["led"] + lamps["other"]) * LUMINAIRE_EFFICIENCY
    led = lamps["led"] * LUMINAIRE_EFFICIENCY
    s_i0 = garstang_i0(seen / area, F_STREET)
    led_i0 = garstang_i0(led / area, F_STREET)
    comps = {
        "baseRest": (d["radiance"], psi4_coefficient(d["radiance"], F_rest)),
        "streetRest": (s_i0, psi4_coefficient(s_i0, F_rest)),
        "street": (s_i0, psi4_coefficient(s_i0, F_STREET)),
        "led": (led_i0, psi4_coefficient(led_i0, F_STREET)),
    }
    out = []
    for pts in points:
        r = {}
        for name, (A, B) in comps.items():
            vals = [direct_luminance(g, A, B, m, p, tau_moment=True) for p in pts]
            r[name] = (float(np.mean([v[0] for v in vals])), float(np.mean([v[1] for v in vals])))
        # the registry's buildings (the app adds them to the base's light; their satellite share is taken out of the base,
        # a small correction left out here)
        vals = [emitters_zenith(d["emitters"], m, p, tau_moment=True) for p in pts]
        r["buildings"] = (float(np.mean([v[0] for v in vals])), float(np.mean([v[1] for v in vals])))
        out.append(r)
    return out


def artificial(R, k, gamma, led, escape=1.0):
    z = lambda c: R[c][0] + gamma * R[c][1]  # noqa: E731
    return z("baseRest") / k - z("streetRest") + z("street") + (led - 1) * z("led") + (escape * z("buildings") if "buildings" in R else 0)


def mag_of(cd):
    return -2.5 * math.log10(max(cd, 1e-12) / 10.8e4)


def fit(Rs, measured, natural, fixed=None):
    """Least squares in magnitudes over the free parameters (those not in `fixed`)."""
    from scipy.optimize import least_squares
    fixed = fixed or {}
    if fixed.get("gamma") is not None and fixed.get("ledFactor") is not None:
        esc = fixed.get("facadeEscape", 1.0)

        def res1(p):
            return [mag_of(natural + max(artificial(R, math.exp(p[0]), fixed["gamma"], fixed["ledFactor"], esc), 0)) - mm for R, mm in zip(Rs, measured)]
        r = least_squares(res1, x0=[math.log(371)], bounds=([math.log(100)], [math.log(3000)]))
        sv = np.linalg.svd(r.jac, compute_uv=False).tolist()
        return {"k": math.exp(r.x[0]), "gamma": fixed["gamma"], "ledFactor": fixed["ledFactor"], "facadeEscape": esc,
                "residuals": list(map(float, r.fun)), "cost": float(r.cost), "jacobianSingularValues": sv}

    def unpack(p):
        k = math.exp(p[0])
        gamma = p[1] if "gamma" not in fixed else fixed["gamma"]
        led = p[2] if "ledFactor" not in fixed else fixed["ledFactor"]
        return k, gamma, led

    def res(p):
        k, gamma, led = unpack(p)
        return [mag_of(natural + max(artificial(R, k, gamma, led), 0)) - mm for R, mm in zip(Rs, measured)]

    r = least_squares(res, x0=[math.log(371), fixed.get("gamma", 0.5), fixed.get("ledFactor", 1.2)],
                      bounds=([math.log(150), 0.0, 1.0], [math.log(1500), 5.0, 2.0]), x_scale=[1, 1, 1])
    k, gamma, led = unpack(r.x)
    # how well each parameter is determined: the Jacobian's singular values
    J = r.jac
    sv = np.linalg.svd(J, compute_uv=False).tolist() if J.size else []
    return {"k": k, "gamma": gamma, "ledFactor": led, "residuals": list(map(float, r.fun)), "cost": float(r.cost), "jacobianSingularValues": sv}


# ---------------------------------------------------------------- shape checks
def duriscoe_kernel(grid, radiance, pos):
    """Duriscoe et al. (2018): sum of r_i d_i^-alpha, alpha = 2.3 (d / 350 km)^0.28, d in km, over 300 km (relative units)."""
    cx, cz = cell_centres(grid)
    d = np.sqrt((cx - pos[0]) ** 2 + (cz - pos[2]) ** 2) / 1000
    d = np.maximum(d, 0.25)
    ok = (d < 300) & (radiance > 0)
    alpha = 2.3 * (d[ok] / 350) ** 0.28
    return float((radiance[ok] * d[ok] ** (-alpha)).sum())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("city")
    ap.add_argument("--sites", default=str(ROOT / "tests" / "reference" / "sky_brightness_sites.json"))
    ap.add_argument("--from", dest="from_city", help="use this city's fitted constants (a city without measured sites)")
    ap.add_argument("--no-write", action="store_true")
    ap.add_argument("--free", action="store_true", help="fit gamma and the LED correction too (ill-conditioned on the stand-in)")
    ap.add_argument("--exclude", action="append", default=None, help="a site id left out of the fit (reported all the same)")
    a = ap.parse_args()
    city = a.city
    d = load_city(city)
    m = medium(city, d["base"])
    ref = json.loads(Path(a.sites).read_text())
    natural = ref["natural"]["cdM2"]
    report = {"city": city, "built": date.today().isoformat(), "nightLights": d["meta"].get("source", "VNP46A4"),
              "provisional": d["standIn"],
              "provisionalNote": ("PROVISIONAL: fitted on the labelled stand-in night-lights grid (scripts/lib/nightlights_standin.py), "
                                  "not on VNP46A4. k, gamma and the LED correction must be fitted again on the real grid: "
                                  "uv run scripts/build_nightlights.py <city> --raw <dir>, then this script.") if d["standIn"] else None,
              "model": "src/sky/skyglow.cpu.js directZenith (direct sums, single scattering x (1 + gamma tau)); medium: the city's clear air (decision 18)",
              "medium": m, "natural": natural}
    if a.from_city:
        src = json.loads((ROOT / "public" / "data" / a.from_city / "lights.json").read_text())["calibration"]
        cal = {"k": src["k"], "gamma": src["gamma"], "ledFactor": src["ledFactor"], "facadeEscape": src.get("facadeEscape", 1.0), "from": a.from_city}
        report["fit"] = {**cal, "note": f"no measured sites for {city}: {a.from_city}'s constants (k, gamma, the LED correction are properties of the product and the model, not of a city)"}
    else:
        sites = ref["sites"]
        pts = site_points(sites, d["proj"])
        Rs = responses(d, m, pts)
        measured = [float(np.mean(s["mag"])) for s in sites]
        exclude = set(a.exclude if a.exclude is not None else DEFAULT_EXCLUDE)
        fixed = None if a.free else DEFAULT_FIXED
        use = [i for i, s_ in enumerate(sites) if s_["id"] not in exclude]
        f = fit([Rs[i] for i in use], [measured[i] for i in use], natural, fixed)
        report["fitChoices"] = {"excluded": {x: EXCLUDE_WHY.get(x, "") for x in exclude}, "fixed": fixed or {}, "fixedWhy": FIXED_WHY if fixed else None}
        cal = {"k": f["k"], "gamma": f["gamma"], "ledFactor": f["ledFactor"], "facadeEscape": f.get("facadeEscape", 1.0)}
        rows = []
        for s, R, mm, p in zip(sites, Rs, measured, pts):
            art = artificial(R, cal["k"], cal["gamma"], cal["ledFactor"], cal["facadeEscape"])
            model = mag_of(natural + art)
            dist = float(np.mean([math.hypot(q[0], q[2]) for q in p])) / 1000
            rows.append({"id": s["id"], "name": s["name"], "distanceKm": round(dist, 1), "measured": mm, "model": round(model, 3),
                         "residual": round(model - mm, 3), "artificialCdM2": art, "tolerance": 0.5, "pass": abs(model - mm) <= 0.5})
        res = [r["residual"] for r in rows]
        report["fit"] = {**cal, "cost": f["cost"], "jacobianSingularValues": f["jacobianSingularValues"],
                         "degeneracy": "gamma and k trade against each other where every site sees the city through a similar optical depth; the LED correction is weakly determined (the LED share is similar everywhere)"}
        report["sites"] = rows
        report["sitesSummary"] = {"medianAbsResidual": float(np.median(np.abs(res))), "maxAbsResidual": float(np.max(np.abs(res))),
                                  "medianLimit": 0.3, "siteLimit": 0.5,
                                  "pass": bool(np.median(np.abs(res)) <= 0.3 and np.max(np.abs(res)) <= 0.5)}
        # Duriscoe's kernel as a second opinion: one scale fitted in log, then each site's ratio
        dk = [float(np.mean([duriscoe_kernel(d["grid"], d["radiance"], q) for q in p])) for p in pts]
        arts = [r["artificialCdM2"] for r in rows]
        scale = math.exp(np.mean([math.log(a_ / b_) for a_, b_ in zip(arts, dk) if a_ > 0 and b_ > 0]))
        report["secondModel"] = {"model": "Duriscoe et al. 2018 distance kernel, sum r d^-alpha, alpha = 2.3 (d/350)^0.28, one scale fitted in log",
                                 "scale": scale, "sites": [{"id": r["id"], "ratio": (r["artificialCdM2"] / (scale * k_)) if k_ > 0 else None,
                                                            "within1.5": bool(k_ > 0 and 1 / 1.5 <= r["artificialCdM2"] / (scale * k_) <= 1.5)}
                                                           for r, k_ in zip(rows, dk)],
                                 "note": "the comparison is on zenith brightness; Duriscoe's kernel predicts all-sky brightness, so only its shape (a scale is fitted) is compared"}
    # shape checks with the constants in hand
    em = build_emission(d["grid"], d["radiance"], d["ratio"], d["lamps"], cal["k"], cal["ledFactor"])
    total = em["streetLm"] + em["restLm"]
    report["total"] = {"lumens": total, "streetLm": em["streetLm"], "restLm": em["restLm"]}
    if city == "lv":
        t = ref["total"]
        report["total"].update({"reference": t["lumens"], "ratio": total / t["lumens"], "tolerance": t["tolerance"],
                                "pass": 1 / t["tolerance"] <= total / t["lumens"] <= t["tolerance"],
                                "note": "with the stand-in grid this is not independent: the stand-in's total was set from the same reference's street-lamp share" if d["standIn"] else ""})
    A = em["street_a"] + em["rest_a"]
    B = em["street_b"] + em["rest_b"]
    fall = []
    for km in ref["fallOff"]["km"]:
        vals = [direct_luminance(d["grid"], A, B, m, (km * 1000 * math.sin(a_), 2.0, -km * 1000 * math.cos(a_)), gamma=cal["gamma"]) for a_ in np.linspace(0, 2 * math.pi, 8, endpoint=False)]
        fall.append(float(np.mean(vals)) * 1000)
    if city == "lv":
        fo = ref["fallOff"]
        report["fallOff"] = {"km": fo["km"], "modelMcdM2": fall, "parkServiceMcdM2": fo["mcdM2"],
                             "ratios": [a_ / b_ for a_, b_ in zip(fall, fo["mcdM2"])], "tolerance": fo["tolerance"],
                             "pass": all(1 / fo["tolerance"] <= a_ / b_ <= fo["tolerance"] for a_, b_ in zip(fall, fo["mcdM2"]))}
        # the dome from Death Valley: how high above the horizon toward the city the artificial light exceeds a tenth
        # of the natural sky there (natural x van Rhijn's brightening)
        dv = next(s for s in ref["sites"] if s["id"] == ref["dome"]["site"])
        p = site_points([dv], d["proj"])[0][0]
        az = math.atan2(-p[0], p[2])  # toward the origin, from north clockwise
        prof = []
        for el in [1, 3, 5, 10, 15, 20, 25, 30, 40, 50]:
            e = math.radians(el)
            v = (math.sin(az) * math.cos(e), math.sin(e), -math.cos(az) * math.cos(e))
            art = direct_luminance(d["grid"], A, B, m, p, view=v, gamma=cal["gamma"], max_m=250000)
            nat = natural / math.sqrt(max(1 - 0.972 * (1 - math.sin(e) ** 2), 0.05))
            prof.append({"elevationDeg": el, "artificialCdM2": art, "naturalCdM2": nat, "ratio": art / nat})
        reach = max([q["elevationDeg"] for q in prof if q["ratio"] >= 0.1], default=0)
        report["dome"] = {"site": dv["name"], "profile": prof, "reachDeg": reach, "criterion": "artificial at least a tenth of the natural sky",
                          "accept": ref["dome"]["accept"], "pass": ref["dome"]["accept"][0] <= reach <= ref["dome"]["accept"][1]}
    else:
        report["fallOff"] = {"km": ref["fallOff"]["km"], "modelMcdM2": fall, "note": "no published run for this city"}
        report["predictions"] = {"zenithAtOriginMag": mag_of(natural + direct_luminance(d["grid"], A, B, m, (0, 2, 0), gamma=cal["gamma"]))}
    report["calibration"] = cal
    if not a.no_write:
        p = ROOT / "public" / "data" / city / "lights.json"
        lights = json.loads(p.read_text())
        lights["calibration"] = {"k": round(cal["k"], 2), "gamma": round(cal["gamma"], 4), "ledFactor": round(cal["ledFactor"], 4),
                                 "facadeEscape": round(cal["facadeEscape"], 4),
                                 "source": f"scripts/calibrate_skyglow.py on {date.today().isoformat()}; report data/skyglow_report-{city}.json",
                                 "provisional": d["standIn"], **({"from": cal["from"]} if "from" in cal else {})}
        p.write_text(json.dumps(lights, indent=1) + "\n")
        (ROOT / "data" / f"skyglow_report-{city}.json").write_text(json.dumps(report, indent=1) + "\n")
    print(json.dumps({k_: report[k_] for k_ in ("calibration", "sitesSummary", "total", "fallOff", "dome") if k_ in report}, indent=1))
    if "sites" in report:
        for r in report["sites"]:
            print(f"  {r['name']:42s} {r['distanceKm']:6.1f} km  measured {r['measured']:6.2f}  model {r['model']:6.2f}  {r['residual']:+.2f}")


if __name__ == "__main__":
    sys.exit(main())
