"""OSM 차도와 횡단보도를 마스크로 만들어 지도에서 겹침을 확인한다."""
from __future__ import annotations

import argparse
import json
from pathlib import Path

from shapely import LineString, get_parts, prepare

from navtools.campus_grid import load_campus_grid
from navtools.outdoor import OutdoorMap
from navtools.road_mask import make_mask

ROOT = Path(__file__).resolve().parents[1]
REVIEW_DIR = ROOT / "output/road-gap-idw"
def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def polygon_feature(outdoor, geometry, kind, **properties):
    def ring_coords(ring):
        return [outdoor.latlng(xy)[::-1] for xy in ring.coords]

    polygons = [p for p in get_parts(get_parts(geometry)) if p.geom_type == "Polygon" and p.area > 0]
    return {"type": "Feature", "properties": {"kind": kind, **properties},
            "geometry": {"type": "MultiPolygon", "coordinates": [
                [ring_coords(p.exterior), *(ring_coords(r) for r in p.interiors)] for p in polygons]}}


def impacts(outdoor, road_mask, report, reviews):
    nav_text = (ROOT / "nav-data.js").read_text(encoding="utf-8")
    route = json.loads(nav_text.split("=", 1)[1].strip().removesuffix(";"))
    by_id = {n["id"]: n for n in route["nodes"] if not n.get("wheelchair_blocked_reason")}
    points = {gid: outdoor.point(node["center"]) for gid, node in by_id.items()}
    prepare(road_mask)
    affected = {gid for gid, point in points.items() if road_mask.contains(point)}

    def intersects_road(a, b):
        line = LineString([points[a], points[b]])
        return road_mask.intersects(line) and line.relate_pattern(road_mask, "T********")

    def main_component(edges):
        neighbors = {gid: [] for gid in points}
        for a, b, _ in edges:
            neighbors[a].append(b)
            neighbors[b].append(a)
        unseen = set(points)
        largest = set()
        while unseen:
            component = [unseen.pop()]
            for cell in component:
                unseen_neighbors = unseen.intersection(neighbors[cell])
                unseen.difference_update(unseen_neighbors)
                component.extend(unseen_neighbors)
            if len(component) > len(largest):
                largest = set(component)
        return largest

    before = main_component(route["edges"])
    kept_edges = [(a, b, d) for a, b, d in route["edges"]
                  if a not in affected and b not in affected and not intersects_road(a, b)]
    after = main_component(kept_edges)
    detached = [e["building"] + (f" · {e['name']}" if e["name"] else "")
                for e in route["entrances"] if e["target"] in before - after]
    overlaps = {}
    for candidate in [*report["summary"]["campus"]["examples"], *report["candidates"]]:
        line = LineString([outdoor.point(p) for p in candidate["centerline"]])
        length = line.intersection(road_mask).length
        if length > 0.1:
            overlaps["-".join(map(str, candidate["endpoints"]))] = round(length, 1)

    stats = {"covered_cell_centers": len(affected), "removed_graph_edges": len(route["edges"]) - len(kept_edges),
             "main_component_before": len(before), "main_component_after": len(after),
             "previously_connected_entrances_detached": detached,
             "covered_assistance_cells": sum(bool(by_id[i].get("assist")) for i in affected),
             "review_candidate_overlaps": len(overlaps)}
    if reviews:
        checked = {"-".join(map(str, c["endpoints"])): c["number"]
                   for c in reviews["candidates"] if c["state"] == "wheelchair"}
        stats["reviewed_wheelchair_candidates"] = len(checked)
        stats["reviewed_wheelchair_overlaps"] = sorted(checked[key] for key in checked.keys() & overlaps.keys())
    return stats, overlaps


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reviews", type=Path, help="이 컴퓨터에서 내보낸 확인 결과를 겹침 통계에만 쓴다.")
    args = parser.parse_args()
    grid = load_campus_grid()
    outdoor = OutdoorMap(grid)
    roads = read_json(ROOT / "data/osm_highways.json")["elements"]
    bounds, road_mask, openings, stats = make_mask(grid, roads)
    report = read_json(REVIEW_DIR / "results.json")
    summary, overlaps = impacts(outdoor, road_mask, report, read_json(args.reviews) if args.reviews else None)
    features = [polygon_feature(outdoor, outdoor.buildings.intersection(bounds), "building"),
                polygon_feature(outdoor, outdoor.planting_areas.intersection(bounds), "planting"),
                polygon_feature(outdoor, road_mask, "carriageway"),
                polygon_feature(outdoor, outdoor.walls.intersection(bounds), "wall")]
    features.extend(polygon_feature(outdoor, opening, "crossing", osm_way=way) for way, opening in openings.items())
    target = REVIEW_DIR / "road-mask.geojson"
    target.write_text(json.dumps({"type": "FeatureCollection", "features": features,
                                  "properties": {**stats, "candidate_overlap_m": overlaps}},
                                 ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(json.dumps({**stats, **summary}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
