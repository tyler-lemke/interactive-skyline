"""A labelled stand-in for the VNP46A4 night-lights grids (plan 01, T4.4; phase 4, the orchestrator's decision).

The real product needs a NASA Earthdata token, which this project does not have. Everything downstream of the grid
(terrain emission, the light registry, sky glow, calibration) is built and tested against this stand-in, written in
the real grid's layout with `source: "stand-in"` in nightlights.json, so that

    uv run scripts/build_nightlights.py <city> --raw <dir>

replaces it with no other change. Nothing here is a measurement of the sky; it is a model of the satellite's view made
from what the repository holds:

  street lamps   public/data/<city>/lamp-cells.bin (T4.0): lamp lumens per 500 m cell. Emitted with Garstang's
                 function at F = 0.02 (luminaires send little straight up) over a ground of reflectance G = 0.15.
  everything     commercial, residential, signs and car parks: STREET_SHARE says street lamps are 16 % of the city's
  else           emission. Las Vegas' inventory lumens (2.47e9 lm) over Duriscoe, Luginbuhl and Elvidge (2014)'s
                 total for the area (about 1.5e10 lm: 7,680 lm per person, 1.95 million people) is 0.165; Kyba et al.
                 (2020) measured 13 % from orbit over Tucson after midnight. The same share is assumed for Salt Lake
                 City, where no total was found. The rest is spread over (a) developed land, taken as the street
                 lamps' density smoothed over about 1 km (lit roads go where people are), and (b) floor area, from
                 public/data/<city>/buildings.json (footprint x height / 3.5 m), which the core's casinos and towers
                 dominate; (b) gets CORE_LM_PER_M2 lumens per m2 of built area, (a) the remainder.
  off-nadir      the satellite's off-nadir to near-nadir ratio: 1 where nothing stands, rising with the floor-area-
  ratio          weighted height of the cell's buildings to 2.5 at 150 m and above (tall lit facades send light out
                 sideways), which the runtime maps to Garstang's F of 0.05 to 0.20 (src/sky/nightlights.js).
  radiance       R = K_STANDIN x i(0), with i(0) Garstang's intensity per unit area toward the zenith (cd/m2) and
                 K_STANDIN = 371 nW cm-2 sr-1 per cd/m2 (Otus 3's fit, plan 01 section 7.8). calibrate_skyglow.py fits
                 its own k against measured sky brightness; with this stand-in that fit tests the emission's scale,
                 not the satellite.

The region grid (1 km over +-420 km) holds the metro grid's light, summed into its cells, and nothing elsewhere: the
repository has no data for the towns beyond the metro grid (Pahrump, Laughlin, St. George; Logan, Heber). Their glow
is missing until the real product arrives.
"""
import json
import math
from pathlib import Path

import numpy as np

K_STANDIN = 371.0  # nW cm-2 sr-1 per cd/m2 toward the zenith (Otus 3, Buhler et al. 2025)
G = 0.15  # ground reflectance (Garstang's default)
F_STREET = 0.02  # direct-upward fraction of street luminaires
# street lamps' share of the city's emission, per city: Las Vegas' from its inventory (2.47e9 lm) over Duriscoe,
# Luginbuhl and Elvidge's total (1.5e10 lm); Salt Lake City has no published total, so its share is what an ASSUMED
# 3,000 lm per person over the Wasatch Front's 2.4 million people (the metro grid holds Ogden to Provo) gives against
# its 2.2e9 lm of lamps (OSM and the rule): Las Vegas' 7,680 lm per person is the brightest in the West, and the same
# street share gave Salt Lake City about 6,000. A stand-in assumption, replaced by the real grid
STREET_SHARE_BY_CITY = {"lv": 0.165, "slc": 0.31}
STREET_SHARE = STREET_SHARE_BY_CITY["lv"]
# lumens per m2 of built area (footprint raised with height, floor_area_grid) for the light that follows buildings
# rather than developed land: the same in both cities, so a small downtown is not handed a fixed share of the city's
# light. 60 makes the Strip (Flamingo Road) the brightest Las Vegas cell, at about 1,200 nW cm-2 sr-1 after the
# sensor's blur, with downtown next (35 put downtown first: its streets carry denser lamps); the product's Strip cells
# are remembered to lie at several hundred to about a thousand (an assumption, to check against the real grid)
CORE_LM_PER_M2 = 60.0
SENSOR_SIGMA_M = 315.0  # the sensor's 742 m footprint (full width at half maximum) as a Gaussian blur
LUMINAIRE_EFFICIENCY = 0.85  # lamp lumens to luminaire lumens
SMOOTH_M = 1000.0  # developed land: the lamps' density smoothed with a Gaussian of this sigma
FLOOR_M = 3.5  # metres per storey
RATIO_FULL_M = 150.0  # buildings this tall (floor-area weighted) give the largest off-nadir ratio
RATIO_MAX = 2.5


def garstang_i0(gle, F):
    """Intensity per unit ground area toward the zenith (cd/m2) for upward emission `gle` (lm/m2)."""
    return gle * 2 * G * (1 - F) / (2 * math.pi)


def read_lamp_cells(public_dir):
    meta = json.loads((public_dir / "lamp-cells.json").read_text())
    a = np.frombuffer((public_dir / "lamp-cells.bin").read_bytes(), dtype="<f4").reshape(3, meta["ny"], meta["nx"])
    return meta, a.astype(np.float64)


def ring_area(flat):
    pts = np.asarray(flat, dtype=np.float64).reshape(-1, 2)
    x, y = pts[:, 0], pts[:, 1]
    return 0.5 * abs(np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1))), pts.mean(axis=0)


def floor_area_grid(buildings, grid):
    """Built area (m2: footprint raised with height, below) and area-weighted height (m) per cell of `grid`."""
    nx, ny, cell = grid["nx"], grid["ny"], grid["cell"]
    area = np.zeros((ny, nx))
    hsum = np.zeros((ny, nx))
    for b in buildings:
        for v in b["v"]:
            a, c = ring_area(v["o"])
            for h in v["h"]:
                a -= ring_area(h)[0]
            height = max(0.0, v["t"] - v["b"])
            if a <= 0 or height <= 0:
                continue
            # what the satellite sees of a building is its lit roof, grounds, car parks and signs more than its
            # floors: footprint, raised gently with height (a tower's podium, porte-cochere and signs)
            fa = a * (1 + min(height, 150.0) / 50.0)
            col = int((c[0] - grid["x0"]) // cell)
            row = int((c[1] - grid["y0"]) // cell)
            if 0 <= col < nx and 0 <= row < ny:
                area[row, col] += fa
                hsum[row, col] += fa * (v["t"] - b["ground"])
    with np.errstate(invalid="ignore", divide="ignore"):
        height = np.where(area > 0, hsum / np.maximum(area, 1e-9), 0.0)
    return area, height


def gaussian_smooth(a, sigma_cells):
    r = int(math.ceil(3 * sigma_cells))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma_cells) ** 2)
    k /= k.sum()
    out = np.apply_along_axis(lambda m: np.convolve(m, k, mode="same"), 1, a)
    return np.apply_along_axis(lambda m: np.convolve(m, k, mode="same"), 0, out)


def build_standin(public_dir, grid, street_share=None):
    """(radiance, off-nadir ratio, details) on the metro grid, row 0 = south. `grid`: x0, y0, cell, nx, ny."""
    street_share = street_share or STREET_SHARE_BY_CITY.get(public_dir.name, STREET_SHARE)
    meta, lamps = read_lamp_cells(public_dir)
    assert (meta["nx"], meta["ny"], meta["step"], meta["x0"], meta["y0"]) == (grid["nx"], grid["ny"], grid["cell"], grid["x0"], grid["y0"]), \
        "lamp-cells.bin is not on the metro grid of cities.json"
    cell_area = grid["cell"] ** 2
    street_lm = lamps.sum(axis=0) * LUMINAIRE_EFFICIENCY
    total_street = street_lm.sum()
    rest_total = total_street * (1 - street_share) / street_share

    developed = gaussian_smooth(street_lm, SMOOTH_M / grid["cell"])
    developed *= street_lm.sum() / max(developed.sum(), 1e-9)
    buildings = json.loads((public_dir / "buildings.json").read_text())["buildings"]
    floor, height = floor_area_grid(buildings, grid)
    core_lm = CORE_LM_PER_M2 * floor
    rest_lm = max(rest_total - core_lm.sum(), 0.0) * developed / max(developed.sum(), 1e-9) + core_lm

    ratio = np.where(floor > 0, 1 + (RATIO_MAX - 1) * np.clip(height / RATIO_FULL_M, 0, 1), 1.0)
    F_rest = np.clip(0.05 + 0.15 * (ratio - 1), 0.05, 0.20)
    i0 = garstang_i0(street_lm / cell_area, F_STREET) + garstang_i0(rest_lm / cell_area, F_rest)
    # the sensor's footprint blurs the satellite's view (the real product carries it too)
    radiance = K_STANDIN * gaussian_smooth(i0, SENSOR_SIGMA_M / grid["cell"])
    details = {
        "streetLm": float(total_street), "restLm": float(rest_lm.sum()), "totalLm": float(total_street + rest_lm.sum()),
        "streetShare": street_share, "coreLmPerM2": CORE_LM_PER_M2, "coreLm": float(core_lm.sum()), "sensorSigmaM": SENSOR_SIGMA_M, "kStandIn": K_STANDIN, "G": G, "fStreet": F_STREET,
        "luminaireEfficiency": LUMINAIRE_EFFICIENCY, "smoothM": SMOOTH_M, "floorAreaM2": float(floor.sum()),
        "buildingsCounted": len(buildings),
    }
    return radiance, ratio, details


def to_region(radiance, ratio, metro, region):
    """Sum the metro grid's light into the region grid's cells (radiance is per area, so average it)."""
    out = np.zeros((region["ny"], region["nx"]))
    wsum = np.zeros((region["ny"], region["nx"]))
    rat = np.zeros((region["ny"], region["nx"]))
    f = region["cell"] / metro["cell"]
    assert abs(f - round(f)) < 1e-9
    for r in range(metro["ny"]):
        y = metro["y0"] + (r + 0.5) * metro["cell"]
        rr = int((y - region["y0"]) // region["cell"])
        for c in range(metro["nx"]):
            x = metro["x0"] + (c + 0.5) * metro["cell"]
            cc = int((x - region["x0"]) // region["cell"])
            if 0 <= rr < region["ny"] and 0 <= cc < region["nx"]:
                out[rr, cc] += radiance[r, c] / (f * f)
                rat[rr, cc] += ratio[r, c] * radiance[r, c]
                wsum[rr, cc] += radiance[r, c]
    region_ratio = np.where(wsum > 0, rat / np.maximum(wsum, 1e-12), 1.0)
    return out, region_ratio


STANDIN_NOTE = ("STAND-IN, not a measurement: built by scripts/lib/nightlights_standin.py from the street-lamp "
                "inventories (lamp-cells.bin) and building footprints and heights (buildings.json), because the VNP46A4 "
                "tiles need a NASA Earthdata token this project does not have. `uv run scripts/build_nightlights.py "
                "<city> --raw <dir>` with the real tiles replaces it with no other change. Every constant fitted on it "
                "(calibrate_skyglow.py: k, the multiple-scattering factor, the LED correction) must be fitted again on "
                "the real grid.")


def standin_meta(city, proj, grids, details):
    return {
        "source": "stand-in",
        "standInNote": STANDIN_NOTE,
        "standIn": details,
        "product": "stand-in for VNP46A4", "collection": None, "years": [], "tiles": [], "files": [],
        "units": "nW cm-2 sr-1", "band": "VIIRS Day/Night Band, 0.5-0.9 um (modelled)", "overpassLocal": "01:30",
        "frame": f"local metres of public/data/{city}/terrain.json (x east, y north); row 0 = south, column 0 = west; world z = -y",
        "projection": proj,
        "encoding": {"radiance": "uint16 little-endian, R = (v / 256)^2", "offNadirRatio": "uint8, ratio = v / 64, clipped to 0..4; 1.0 where R < 0.5"},
        "grids": grids,
        "calibration": {"k": None, "kNote": "nW cm-2 sr-1 per cd/m2 toward the zenith; fitted by calibrate_skyglow.py (T4.7)",
                        "G": G, "F": "per cell, 0.05 to 0.20 from offNadirRatio, for everything but street lamps (plan 01, 7.8)"},
        "credit": "Stand-in built from the street-light inventories (see lamp-cells.json) and OpenStreetMap buildings; not NASA Black Marble",
    }
