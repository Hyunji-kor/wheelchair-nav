"""OSM 지상 보행로의 실제 중심선을 5m 칸과 간선으로 옮긴다."""
from __future__ import annotations

import math
from collections import defaultdict
from itertools import pairwise

from shapely import LineString, Point, get_parts, prepare

from navtools.road_mask import marked_crossing


SOURCE = "OSM 보행로(미주행)"
GEOMETRY_EPS_M = 0.02


def is_footway(tags):
    highway = tags.get("highway")
    foot_access = tags.get("foot", tags.get("access"))
    if (foot_access in {"no", "private", "customers"} or tags.get("wheelchair") == "no" or
            tags.get("layer", "0") != "0" or tags.get("indoor", "no") == "yes" or
            tags.get("tunnel", "no") != "no" or tags.get("bridge", "no") != "no"):
        return False
    if "crossing" in (tags.get("footway"), tags.get("path"), tags.get("cycleway")):
        return marked_crossing(tags)
    return highway in {"footway", "path", "pedestrian"} or (
        highway == "cycleway" and foot_access in {"yes", "designated", "permissive"})


def grid_sections(grid, line):
    """격자 경계에서 선을 나눠 각 칸 안의 중심선 조각을 순서대로 돌려준다."""
    size = grid.size
    last_id, coordinates = None, []
    for (ax, ay), (bx, by) in pairwise(line.coords):
        dx, dy = bx - ax, by - ay
        length = math.hypot(dx, dy)
        if not length:
            continue
        cuts = {0.0, 1.0}
        for start, end, delta in ((ax, bx, dx), (ay, by, dy)):
            low, high = sorted((start, end))
            for index in range(math.floor(low / size) + 1, math.ceil(high / size)):
                fraction = (index * size - start) / delta
                if 0 < fraction < 1:
                    cuts.add(fraction)
        for lo, hi in pairwise(sorted(cuts)):
            if (hi - lo) * length < 1e-7:
                continue
            mid = (lo + hi) / 2
            r = min(grid.rows - 1, max(0, math.floor((ax + dx * mid) / size)))
            c = min(grid.columns - 1, max(0, math.floor((ay + dy * mid) / size)))
            gid = r * grid.columns + c + 1
            a, b = (ax + dx * lo, ay + dy * lo), (ax + dx * hi, ay + dy * hi)
            if last_id != gid:
                if coordinates:
                    yield last_id, LineString(coordinates)
                last_id, coordinates = gid, [a]
            coordinates.append(b)
    if coordinates:
        yield last_id, LineString(coordinates)


def add_footways(cells, nodes, ways, bounds, mask):
    """마스크를 뺀 보행로에서 연속 칸만 연결한다. 다른 way는 공유 꼭짓점에서 만난다."""
    outdoor, grid = cells.outdoor, cells.grid
    prepare(mask)
    footways = [(way["id"], [(p["lat"], p["lon"]) for p in way["geometry"]])
                for way in ways if is_footway(way["tags"]) and len(way["geometry"]) > 1]
    footways.sort(key=lambda way: way[0] not in outdoor.protected_crossings)
    vertices = {way_id: {grid.to_grid_offsets(*p) for p in coords} for way_id, coords in footways}
    support = defaultdict(list)
    added = set()
    links = set()
    used_ways = set()
    for way_id, coords in footways:
        line = LineString([grid.to_grid_offsets(*p) for p in coords]).intersection(bounds).difference(mask)
        for section in get_parts(get_parts(line)):
            if section.geom_type != "LineString" or section.length < GEOMETRY_EPS_M:
                continue
            previous = None
            for gid, within_cell in grid_sections(grid, section):
                # 모서리만 스치는 칸은 작은 대각선 연결로 건너뛸 수 있다.
                if within_cell.length < GEOMETRY_EPS_M:
                    continue
                anchor = within_cell.interpolate(0.5, normalized=True)
                neighbors = support[gid]
                if neighbors and not any(
                    other.distance(within_cell) <= GEOMETRY_EPS_M and (
                        other_id == way_id or any(within_cell.distance(Point(p)) <= GEOMETRY_EPS_M and
                                                   other.distance(Point(p)) <= GEOMETRY_EPS_M
                                                   for p in vertices[other_id] & vertices[way_id]))
                    for other_id, other in neighbors
                ):
                    previous = None
                    continue
                node = nodes.get(gid)
                if node is None:
                    node = cells.node(gid, mask=mask, center=anchor)
                    if node is not None:
                        node.update(source=SOURCE, osm_way=way_id)
                elif node.get("wheelchair_blocked_reason"):
                    node = None
                elif way_id in outdoor.protected_crossings:
                    # 차도로 잘린 기존 칸의 대표점도 표시된 횡단보도 안에 둔다.
                    crossing_node = cells.node(gid, mask=mask, center=anchor)
                    if crossing_node is None:
                        node = None
                    else:
                        node.update(crossing_node)
                elif cells.shapes[gid].distance(anchor) > GEOMETRY_EPS_M:
                    node = None
                if node is None:
                    previous = None
                    continue
                if gid not in nodes:
                    nodes[gid] = node
                    added.add(gid)
                neighbors.append((way_id, within_cell))
                if previous is not None and gid != previous:
                    r, c = cells.pos[previous]
                    if max(abs(r - node["r"]), abs(c - node["c"])) <= 1:
                        edge = LineString([outdoor.point(nodes[previous]["center"]), outdoor.point(node["center"])])
                        if not edge.relate_pattern(mask, "T********"):
                            links.add(tuple(sorted((previous, gid))))
                            used_ways.add(way_id)
                previous = gid

    linked = {gid for edge in links for gid in edge}
    for gid in added - linked:
        del nodes[gid]
    return links, len(used_ways)
