"""길찾기 데이터 검사: python -m pytest tests -q"""
import json
from pathlib import Path

import numpy as np

from scripts.build_nav_data import POSCO_ROAD_CELLS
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


def test_dorm_gaps_filled_with_blocks():
    """기숙사 출입구 앞 빈 구간은 보도블록 칸으로 채운다 (11/30 현장 확인)."""
    d = nav()
    nodes = {n["id"]: n for n in d["nodes"]}
    for e in d["entrances"]:
        if (e["building"] or "").startswith("송도학사"):
            assert e["target_m"] <= 15
    for n in nodes.values():
        if (n.get("fill_for") or "").startswith("송도학사"):
            assert n["surface"] == "blocks" and n["source"] == "블록 채움(미주행)"


def test_posco_marked_assist_needed():
    """포스코그린빌딩 앞은 보도가 없어 도움 필요로 표시한다. 길은 막지 않는다."""
    d = nav()
    posco = [e for e in d["entrances"] if e["building"] == "포스코그린빌딩"]
    assert posco and all(e.get("assist") for e in posco)
    assert all(not e.get("assist") for e in d["entrances"] if e["building"] != "포스코그린빌딩")
    assist_cells = [n for n in d["nodes"] if n.get("assist")]
    assert set(POSCO_ROAD_CELLS) <= {n["id"] for n in assist_cells}
    assert all(n.get("fill_for") == "포스코그린빌딩" or
               (n["source"] == "주행" and n["id"] in POSCO_ROAD_CELLS) for n in assist_cells)
