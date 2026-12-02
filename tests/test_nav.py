"""길찾기 데이터 검사: python -m pytest tests -q"""
import json
from pathlib import Path

import numpy as np
from shapely import LineString, union_all

from scripts.build_nav_data import POSCO_ASSIST_EXEMPT_CELLS, POSCO_ROAD_CELLS
from scripts.build_slope_cells import estimate_bias
from navtools.campus_grid import load_campus_grid
from navtools.comfort_idw import fill_missing_comfort
from navtools.outdoor import OutdoorMap

ROOT = Path(__file__).resolve().parents[1]


def nav():
    text = (ROOT / "nav-data.js").read_text(encoding="utf-8")
    return json.loads(text.split("=", 1)[1].strip().rstrip(";"))


def test_bias_ignores_ramps():
    assert abs(estimate_bias(np.concatenate([np.full(90, 6.0), np.full(10, 12.0)])) - 6.0) < 1e-9


def test_graph_consistent_and_avoids_obstacles():
    d = nav()
    nodes = {n["id"]: n for n in d["nodes"]}
    assert len(nodes) == len(d["nodes"])
    grid = load_campus_grid()
    outdoor = OutdoorMap(grid)
    assert abs(d["cell_size_m"] - 5) < 0.05
    for n in nodes.values():
        polygon = outdoor.polygon(n["corners"])
        for hole in n.get("holes", []):
            polygon = polygon.difference(outdoor.polygon(hole))
        assert polygon.intersection(outdoor.outdoor_obstacles).area < 0.001
        assert polygon.covers(outdoor.point(n["center"]))
    adj = {i: set() for i, n in nodes.items() if not n.get("wheelchair_blocked_reason")}
    for a, b, dist in d["edges"]:
        assert a in adj and b in adj and 0 < dist < 15
        assert outdoor.segment_clear(nodes[a]["center"], nodes[b]["center"])
        adj[a].add(b)
        adj[b].add(a)
    origin = max(adj, key=lambda i: len(adj[i]))
    seen, stack = set(), [origin]
    while stack:
        u = stack.pop()
        if u not in seen:
            seen.add(u); stack.extend(adj[u] - seen)
    assert len(seen) >= 0.9 * len(adj)
    assert all(e["outside_main_network"] == (e["target"] not in seen) for e in d["entrances"])
    for a, b, _ in d["pedestrian_only_edges"]:
        start, end = nodes[a]["center"], nodes[b]["center"]
        assert outdoor.segment_clear(start, end, wheelchair=False)
        assert a not in adj or b not in adj or not outdoor.segment_clear(start, end)


def test_expanded_road_display_avoids_obstacles_and_routing_nodes():
    data = nav()
    outdoor = OutdoorMap(load_campus_grid())
    road_ids = {n["id"] for n in data["nodes"]}
    display_ids = {n["id"] for n in data["road_display_cells"]}
    assert display_ids and display_ids.isdisjoint(road_ids)
    for cell in data["road_display_cells"]:
        shape = outdoor.polygon(cell["corners"])
        for hole in cell.get("holes", []):
            shape = shape.difference(outdoor.polygon(hole))
        assert shape.intersection(outdoor.barriers).area < 0.001


def test_comfort_idw_only_fills_blank_cells_from_measured_neighbors():
    nodes = {1: {"comfort": 1, "comfort_from": "측정"},
             2: {"comfort": 2, "comfort_from": "측정"},
             3: {}, 4: {}, 5: {"comfort": 0.75, "comfort_from": "재질 추정"},
             6: {"wheelchair_blocked_reason": "계단"}, 7: {}}
    fill_missing_comfort(nodes, [(1, 3, 5), (2, 3, 10), (3, 4, 32), (3, 5, 12), (3, 6, 5), (3, 7, 25)])
    assert nodes[3] == {"comfort": 1.2, "comfort_from": "길망 IDW", "comfort_radius_m": 30}
    assert nodes[7]["comfort_radius_m"] == 40
    assert nodes[5] == {"comfort": 0.75, "comfort_from": "재질 추정"}
    assert "comfort" not in nodes[4] and "comfort" not in nodes[6]


def test_field_corrections():
    d = nav()
    stairs = [n for n in d["nodes"] if n["parent"] == 3686]
    assert len(stairs) == 4 and all(n.get("wheelchair_blocked_reason") for n in stairs)
    stair_ids = {n["id"] for n in stairs}
    assert stair_ids <= {i for a, b, _ in d["pedestrian_only_edges"] for i in (a, b)}
    ramp = [n for n in d["nodes"] if n["parent"] in {1227, 1326, 1425} and "slope" in n]
    outdoor = OutdoorMap(load_campus_grid())
    uphill = outdoor.uphill_sign * outdoor.ramp_reference_direction
    assert any(n["id"] == 5225 for n in ramp)
    assert all(n["dir_src"] == "현장 확인" and np.dot(n["up"], uphill) > 0.99 for n in ramp)
    assert all(n["up"][0] < 0 and n["up"][1] < 0 for n in ramp)


def test_all_entrances_included_with_targets():
    d = nav()
    raw = json.loads((ROOT / "entrances/entrances_raw.json").read_text(encoding="utf-8"))
    assert len(d["entrances"]) == len(raw)
    ids = {n["id"] for n in d["nodes"]}
    for e in d["entrances"]:
        assert e["target"] in ids
        if e["photo"]:
            assert (ROOT / e["photo"]).exists()


def test_y_plaza_passage_reaches_library_door():
    d = nav()
    entrance = next(e for e in d["entrances"]
                    if e["building"] == "언더우드 기념도서관" and e["name"] == "1층 출입문")
    node = next(n for n in d["nodes"] if n["id"] == entrance["target"])
    assert node["source"] == "OSM 보행통로(미주행)"
    assert not entrance["outside_main_network"]
    assert not entrance["outdoor_target_only"]


def test_ground_passages_below_buildings_are_open():
    grid = load_campus_grid()
    outdoor = OutdoorMap(grid)
    buildings = json.loads((ROOT / "data/buildings.json").read_text(encoding="utf-8"))["buildings"]
    footprints = {b["id"]: outdoor.polygon([(lat, lon) for lon, lat in b["outline"]])
                  for b in buildings if b.get("outline")}
    assert footprints["osm_relation_14607357"].area > 1000
    passages = [p for p in outdoor.mapped_passages if "건물 ID" in p]
    assert len(passages) == 4
    for passage in passages:
        line = LineString([outdoor.point(p).coords[0] for p in passage["중심선"]])
        assert any(line.intersection(footprints[id]).length > 1 for id in passage["건물 ID"])
        assert line.intersection(outdoor.buildings).length < 0.001


def test_osm_building_paths_follow_surface_footways():
    outdoor = OutdoorMap(load_campus_grid())
    sections = json.loads((ROOT / "data/osm_building_paths.json").read_text(encoding="utf-8"))["roads"]
    lines = {}
    for section in sections:
        way = section["osm_way"]
        line = LineString([outdoor.point(p).coords[0] for p in section["centerline"]])
        lines[way] = union_all([lines[way], line]) if way in lines else line
    nodes = [n for n in nav()["nodes"] if n.get("osm_way") is not None]
    assert nodes
    for node in nodes:
        assert "slope" not in node
        shape = outdoor.polygon(node["corners"])
        for hole in node.get("holes", []):
            shape = shape.difference(outdoor.polygon(hole))
        assert shape.distance(lines[node["osm_way"]]) <= 0.031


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
    assert cells["sign_by_day"]["12/01"] == nav()["slope_sign_by_day"]["12/01"] == 1
    for c in cells["cells"].values():
        if "up_east" in c:
            assert abs(np.hypot(c["up_east"], c["up_north"]) - 1) < 0.01
            assert c["dir_src"] in ("주행", "지형 가정", "현장 확인")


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
    assert set(POSCO_ROAD_CELLS) - POSCO_ASSIST_EXEMPT_CELLS <= {n["parent"] for n in assist_cells}
    exempt = [n for n in d["nodes"] if n["parent"] in POSCO_ASSIST_EXEMPT_CELLS]
    assert {15570, 16157} <= {n["id"] for n in exempt}
    assert all(not n.get("assist") for n in exempt)
    assert all(n.get("fill_for") == "포스코그린빌딩" or
               (n["source"] == "주행" and n["parent"] in POSCO_ROAD_CELLS) for n in assist_cells)
