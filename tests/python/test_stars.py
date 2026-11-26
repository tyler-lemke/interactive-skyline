import gzip
import json

import numpy as np

import build_stars as bs
from conftest import ROOT

# four rows of the catalogue as published: HR 92 (Tycho's nova, no position), Polaris, Betelgeuse, Sirius
ROWS = (ROOT / "tests/fixtures/bsc5-sample.dat").read_text(encoding="latin-1").splitlines()


def test_parse_reads_j2000_position_and_photometry():
    stars, dropped = bs.parse(ROWS)
    assert len(stars) == 3
    assert dropped == [92]
    s = stars[2]
    assert s["hr"] == 2491 and s["v"] == -1.46 and s["bv"] == 0.0
    assert abs(s["ra"] - (6 + 45 / 60 + 8.9 / 3600) * 15) < 1e-9
    assert abs(s["dec"] - -(16 + 42 / 60 + 58 / 3600)) < 1e-9
    assert s["mult"]


def test_ballesteros_temperature():
    assert abs(bs.ballesteros_kelvin(0.0) - 10115) < 20  # an A0 star
    assert abs(bs.ballesteros_kelvin(0.65) - 5800) < 100  # the Sun
    assert bs.ballesteros_kelvin(1.85) < 3800  # Betelgeuse


def test_black_body_colour_runs_from_red_to_blue():
    red, sun, blue = bs.kelvin_rgb(3000), bs.kelvin_rgb(5800), bs.kelvin_rgb(20000)
    assert red[0] == 1 and red[2] < 0.4
    assert blue[2] == 1 and blue[0] < 0.8
    assert np.allclose(sun, 1, atol=0.2)  # near white (slightly warm against D65)


def test_encode_layout_and_rounding():
    stars, _ = bs.parse(ROWS[3:])
    rec = np.frombuffer(bs.encode(stars), dtype=bs.DTYPE)
    assert rec.itemsize == bs.RECORD == 10
    assert rec["mag"][0] == -1460
    v = bs.oct_decode(*(rec["oct"][0] / bs.OCT_SCALE * 2 - 1))
    assert abs(np.linalg.norm(v) - 1) < 1e-9
    assert rec["flags"][0] & bs.FLAGS["multiple"]


def test_octahedral_round_trip_within_0_0035_degree():
    rng = np.random.default_rng(7)
    worst = 0
    for v in rng.normal(size=(4000, 3)):
        v = v / np.linalg.norm(v)
        o = np.round((np.array(bs.oct_encode(v)) * 0.5 + 0.5) * bs.OCT_SCALE) / bs.OCT_SCALE * 2 - 1
        back = bs.oct_decode(*o)
        worst = max(worst, np.degrees(np.arccos(min(1, float(np.dot(back, v))))))
    assert worst < 0.0036
    # the poles and the octahedron's edges
    for v in [(0, 0, 1), (0, 0, -1), (1, 0, 0), (0, -1, 0), (0.6, 0, -0.8)]:
        o = np.round((np.array(bs.oct_encode(v)) * 0.5 + 0.5) * bs.OCT_SCALE) / bs.OCT_SCALE * 2 - 1
        assert np.degrees(np.arccos(min(1, float(np.dot(bs.oct_decode(*o), v))))) < 0.0036


def test_committed_output_is_within_its_gzip_budget():
    import gzip
    blob = (ROOT / "public/data/sky/stars.bin").read_bytes()
    assert len(gzip.compress(blob, 9)) < 80_000  # plan 01, section 9.3


def test_committed_output_matches_its_sidecar():
    meta = json.loads((ROOT / "public/data/sky/stars.json").read_text())
    blob = (ROOT / "public/data/sky/stars.bin").read_bytes()
    assert len(blob) == meta["count"] * meta["recordBytes"]
    assert meta["count"] + meta["dropped"]["count"] == meta["source"]["records"] == 9110
