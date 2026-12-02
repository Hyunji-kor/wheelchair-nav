"""OSM ?? ?? ??? ??? ???? ???? ???."""
from __future__ import annotations

import re

from shapely import LineString, box, union_all


ESTIMATED_WIDTHS = {
    "motorway": 10, "trunk": 9, "primary": 8, "secondary": 8, "tertiary": 7,
    "unclassified": 6, "residential": 6, "living_street": 5, "service": 6,
}
CROSSING_WIDTH_M = 4


def width_m(tags):
    value = tags.get("width:carriageway") or tags.get("width") or ""
    number = re.fullmatch(r"([0-9]+(?:\.[0-9]+)?)\s*m?", value.strip())
    if number and float(number[1]) > 0:
        return float(number[1]), False
    lanes = tags.get("lanes", "")
    if lanes.isascii() and lanes.isdecimal() and int(lanes) > 0:
        return int(lanes) * 3.0, True
    if tags.get("oneway") in {"yes", "-1", "true", "1"}:
        return 3.5, True
    if tags.get("service") == "parking_aisle":
        return 5.0, True
    return ESTIMATED_WIDTHS[tags["highway"]], True


def marked_crossing(tags):
    crossing_way = (tags.get("footway"), tags.get("path"), tags.get("cycleway"))
    markings = tags.get("crossing:markings")
    if ("crossing" not in crossing_way or markings == "no" or
            tags.get("crossing") in {"no", "unmarked"}):
        return False
    return (markings not in {None, "unknown"} or
            tags.get("crossing") in {"marked", "zebra"} or tags.get("crossing_ref") == "zebra")


def on_ground(tags):
    return tags.get("layer", "0") == "0" and tags.get("tunnel", "no") == "no" and tags.get("bridge", "no") == "no"


def way_line(grid, way):
    return LineString([grid.to_grid_offsets(p["lat"], p["lon"]) for p in way["geometry"]])


def crossing_lines(grid, ways, bounds):
    crossings = {}
    for way in ways:
        tags = way["tags"]
        if on_ground(tags) and marked_crossing(tags):
            line = way_line(grid, way)
            if line.intersects(bounds):
                crossings[way["id"]] = line
    return crossings


def make_mask(grid, ways, *, road_way_ids=None):
    bounds = box(0, 0, grid.map_length, grid.map_width)
    roads = {}
    crossings = crossing_lines(grid, ways, bounds)
    estimated = 0
    for way in ways:
        tags = way["tags"]
        if road_way_ids is not None and way["id"] not in road_way_ids:
            continue
        if not on_ground(tags) or tags.get("highway") not in ESTIMATED_WIDTHS or marked_crossing(tags):
            continue
        line = way_line(grid, way)
        width, approximate = width_m(tags)
        footprint = line.buffer(width / 2, cap_style="flat").intersection(bounds)
        if footprint.area > 0:
            roads[way["id"]] = footprint
            estimated += approximate

    carriageway = union_all(list(roads.values()))
    openings = {}
    crossing_areas = {way: line.buffer(CROSSING_WIDTH_M / 2, cap_style="flat") for way, line in crossings.items()}
    for way, area in crossing_areas.items():
        opening = area.intersection(carriageway)
        if opening.area > 0:
            openings[way] = opening
    # 횡단보도 띠를 바로 빼서 경계에 미세한 차도 조각이 남지 않게 한다.
    road_mask = carriageway.difference(union_all(list(crossing_areas.values())))
    stats = {"surface_road_ways": len(roads), "estimated_width_ways": estimated,
             "marked_crossings": len(crossings), "crossing_openings": len(openings),
             "crossings_outside_road_mask": sorted(crossings.keys() - openings.keys()),
             "crossing_width_m": CROSSING_WIDTH_M}
    return bounds, road_mask, openings, stats
