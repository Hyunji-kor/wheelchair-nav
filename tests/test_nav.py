"""길찾기 데이터 검사: python -m pytest tests -q"""
import json
from pathlib import Path

import numpy as np

from scripts.build_slope_cells import estimate_bias

ROOT = Path(__file__).resolve().parents[1]


def nav():
    text = (ROOT / "nav-data.js").read_text(encoding="utf-8")
    return json.loads(text.split("=", 1)[1].strip().rstrip(";"))


def test_bias_ignores_ramps():
    assert abs(estimate_bias(np.concatenate([np.full(90, 6.0), np.full(10, 12.0)])) - 6.0) < 1e-9


def test_graph_consistent_and_connected():
    d = nav()
    ids = {n["id"] for n in d["nodes"]}
    assert len(ids) == len(d["nodes"])
    adj = {i: set() for i in ids}
    for a, b, dist in d["edges"]:
        assert a in ids and b in ids and 0 < dist < 20
        adj[a].add(b); adj[b].add(a)
    seen, stack = set(), [d["nodes"][0]["id"]]
    while stack:
        u = stack.pop()
        if u not in seen:
            seen.add(u); stack.extend(adj[u] - seen)
    assert len(seen) >= len(ids) - 1          # 떨어진 칸은 1개까지 (기존과 같음)


def test_all_entrances_included_with_targets():
    d = nav()
    raw = json.loads((ROOT / "entrances/entrances_raw.json").read_text(encoding="utf-8"))
    assert len(d["entrances"]) == len(raw)
    ids = {n["id"] for n in d["nodes"]}
    for e in d["entrances"]:
        assert e["target"] in ids
        if e["photo"]:
            assert (ROOT / e["photo"]).exists()


def test_road_fill_only_for_its_building():
    d = nav()
    nodes = {n["id"]: n for n in d["nodes"]}
    for e in d["entrances"]:
        n = nodes[e["target"]]
        if n["source"] != "주행":
            assert n["fill_for"] == e["building"]


def test_slope_direction_units():
    cells = json.loads((ROOT / "data/slope_cells.json").read_text(encoding="utf-8"))
    assert set(cells["sign_by_day"].values()) <= {1, -1}
    for c in cells["cells"].values():
        if "up_east" in c:
            assert abs(np.hypot(c["up_east"], c["up_north"]) - 1) < 0.01
            assert c["dir_src"] in ("주행", "지형 가정")
