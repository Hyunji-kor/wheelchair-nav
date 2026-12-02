"""5m 실측 통행 칸과 연결을 숨겨 도로 공백 예측을 비교한다."""
from __future__ import annotations

import argparse
import json
import math
import random
from collections import Counter, defaultdict
from itertools import pairwise
from pathlib import Path

import numpy as np
from shapely import LineString, STRtree, box, get_parts, intersects, points

from navtools.campus_grid import load_campus_grid
from navtools.comfort_idw import network_distances
from navtools.outdoor import OutdoorMap

ROOT = Path(__file__).resolve().parents[1]
SEED = 20261202
GAP_SIZES = (1, 3, 5)
TRIALS_PER_KIND = 10
IDW_RADIUS_M = 25
IDW_THRESHOLD = 0.55
MAX_SPAN_M = 36
WINDOW_PAD = 3
DIRECTIONS = ((0, 1), (1, 1), (1, 0), (1, -1), (0, -1), (-1, -1), (-1, 0), (-1, 1))
EXAMPLES = ((14297, 14301), (11763, 11769))


def chain_edges(chain):
    return {tuple(sorted((a, b))) for a, b in pairwise(chain)}


def holdouts(grid, measured, adjacency):
    """직선과 45도 굽은 길에서 평가 구간을 고른다."""
    candidates = defaultdict(set)
    for start in sorted(measured):
        r, c = divmod(start - 1, grid.columns)
        for length in GAP_SIZES:
            for direction in range(len(DIRECTIONS)):
                for turn in (0, -1, 1):
                    i, j = r, c
                    chain = [start]
                    for step in range(length + 1):
                        dr, dc = DIRECTIONS[(direction + (turn if step > length // 2 else 0)) % 8]
                        i, j = i + dr, j + dc
                        cell = i * grid.columns + j + 1
                        if not (0 <= i < grid.rows and 0 <= j < grid.columns and
                                cell in measured and cell in adjacency[chain[-1]]):
                            break
                        chain.append(cell)
                    if len(chain) == length + 2:
                        ordered = tuple(chain)
                        candidates[length, bool(turn)].add(min(ordered, ordered[::-1]))

    rng = random.Random(SEED)
    taken = set()
    kinds = [(length, curved) for length in GAP_SIZES for curved in (False, True)]
    for length, curved in sorted(kinds, key=lambda kind: len(candidates[kind])):
        choices = sorted(candidates[length, curved])
        rng.shuffle(choices)
        count = 0
        for chain in choices:
            if taken.isdisjoint(chain):
                taken.update(chain)
                yield length, curved, chain
                count += 1
            if count == TRIALS_PER_KIND:
                break
        if count < TRIALS_PER_KIND:
            raise ValueError(f"{length}칸 구간(굽은 길={curved})을 {count}개만 찾았습니다.")


class Experiment:
    def __init__(self, navigation):
        self.grid = load_campus_grid()
        self.outdoor = OutdoorMap(self.grid)
        self.size = self.grid.size
        self.cols = self.grid.columns
        self.shape = (self.grid.rows, self.cols)
        self.xy = np.indices(self.shape).reshape(2, -1).T * self.size + self.size / 2
        self.blocked = intersects(self.outdoor.barriers, points(self.xy)).reshape(self.shape)
        self.original = {n["id"]: n for n in navigation["nodes"] if not n.get("wheelchair_blocked_reason")}
        self.adj = {i: {} for i in self.original}
        for a, b, d in navigation["edges"]:
            self.adj[a][b] = self.adj[b][a] = d
        for node in navigation["nodes"]:
            if node.get("wheelchair_blocked_reason"):
                self.blocked.flat[node["id"] - 1] = True

    def idw(self, visible):
        """미조사 칸을 표본에서 빼고, 1(길)과 0(장애물)에 거리 제곱 역수 가중치를 준다."""
        road = np.isin(np.arange(1, self.xy.shape[0] + 1), list(visible)).reshape(self.shape)
        weighted_road = np.zeros(self.shape)
        weighted_known = np.zeros(self.shape)
        donors = np.zeros(self.shape, dtype=int)
        reach = int(IDW_RADIUS_M / self.size)
        known = road | self.blocked
        for dr in range(-reach, reach + 1):
            for dc in range(-reach, reach + 1):
                distance = self.size * math.hypot(dr, dc)
                if not 0 < distance <= IDW_RADIUS_M:
                    continue
                shift = tuple(slice(max(0, s), min(n, n + s)) for n, s in zip(self.shape, (dr, dc)))
                base = tuple(slice(max(0, -s), min(n, n - s)) for n, s in zip(self.shape, (dr, dc)))
                weight = 1 / distance ** 2
                weighted_road[base] += weight * road[shift]
                weighted_known[base] += weight * known[shift]
                donors[base] += road[shift]
        usable = (donors >= 2) & ~self.blocked & (weighted_known > 0)
        score = np.divide(weighted_road, weighted_known, out=np.zeros(self.shape), where=usable)
        return score.ravel()

    def intersected_cells(self, a, b):
        """격자 경계를 넘는 순서대로, 중심선이 통과하는 칸을 반환한다."""
        start, end = self.xy[[a - 1, b - 1]]
        delta = end - start
        distance = math.hypot(*delta)
        cuts = {0.0, 1.0}
        for begin, finish, change in zip(start, end, delta):
            low, high = sorted((begin, finish))
            for i in range(math.floor(low / self.size) + 1, math.ceil(high / self.size)):
                cuts.add((i * self.size - begin) / change)
        path = []
        for lo, hi in pairwise(sorted(cuts)):
            if (hi - lo) * distance < 0.01:
                continue
            r, c = (np.floor((start + delta * (lo + hi) / 2) / self.size)).astype(int)
            path.append(int(r * self.cols + c + 1))
        return tuple(dict.fromkeys([a, *path, b]))

    def clear(self, a, b):
        return not self.outdoor.barriers.intersects(LineString(self.xy[[a - 1, b - 1]]))

    def branches(self, visible, area):
        anchors = set(area) & visible
        vectors = {}
        for a in anchors:
            neighbors = sorted(set(self.adj[a]) & visible)
            if neighbors:
                vec = self.xy[np.array(neighbors) - 1] - self.xy[a - 1]
                vectors[a] = vec / np.linalg.norm(vec, axis=1)[:, None]
        reach = int(MAX_SPAN_M / self.size) + 1
        paths = []
        for a in sorted(vectors):
            r, c = divmod(a - 1, self.cols)
            for i in range(r, min(self.grid.rows, r + reach + 1)):
                for j in range(max(0, c - reach), min(self.cols, c + reach + 1)):
                    b = i * self.cols + j + 1
                    if b <= a or b not in vectors or b in self.adj[a]:
                        continue
                    delta = self.xy[b - 1] - self.xy[a - 1]
                    distance = math.hypot(*delta)
                    if distance > MAX_SPAN_M or distance < self.size * 1.5:
                        continue
                    unit = delta / distance
                    left, right = vectors[a] @ unit, vectors[b] @ -unit
                    # 양 끝에 공백을 향하는 기존 간선이 없고, 반대쪽에서 들어오는 방향을 확인한다.
                    if left.min() > -0.82 or right.min() > -0.82 or max(left.max(), right.max()) > 0.55:
                        continue
                    chain = self.intersected_cells(a, b)
                    missing = chain[1:-1]
                    if (not missing or len(missing) > max(GAP_SIZES) or
                            any(i not in area or i in visible or self.blocked.flat[i - 1] for i in missing)):
                        continue
                    if not self.clear(a, b):
                        continue
                    if not all(self.clear(u, v) and np.linalg.norm(self.xy[u - 1] - self.xy[v - 1]) < self.size * 1.7
                               for u, v in pairwise(chain)):
                        continue
                    paths.append(((2 + left.min() + right.min()) * self.size + distance, chain))
        return sorted(paths)

    def direction_prediction(self, proposals, score=None):
        chosen, used = [], set()
        for _, chain in proposals:
            if not used.isdisjoint(chain):
                continue
            if score is not None and any(score[i - 1] < IDW_THRESHOLD for i in chain[1:-1]):
                continue
            used.update(chain)
            chosen.append(chain)
        return chosen

    def rank_by_idw(self, proposals, score):
        return sorted(proposals, key=lambda item: item[0] + self.size * (1 - min(score[i - 1] for i in item[1][1:-1])))

    def idw_prediction(self, score, visible, area):
        candidates = {i for i in area - visible if score[i - 1] >= IDW_THRESHOLD}
        links = set()
        for a in candidates:
            r, c = divmod(a - 1, self.cols)
            for dr, dc in DIRECTIONS:
                i, j = r + dr, c + dc
                b = i * self.cols + j + 1
                if (0 <= i < self.grid.rows and 0 <= j < self.cols and b in area and
                        (b in visible or b in candidates) and self.clear(a, b)):
                    links.add(tuple(sorted((a, b))))
        return candidates, links

    def window(self, chain):
        rows, cols = zip(*(divmod(i - 1, self.cols) for i in chain))
        return {r * self.cols + c + 1
                for r in range(max(0, min(rows) - WINDOW_PAD), min(self.grid.rows, max(rows) + WINDOW_PAD + 1))
                for c in range(max(0, min(cols) - WINDOW_PAD), min(self.cols, max(cols) + WINDOW_PAD + 1))}

    def predictions(self, visible, area):
        score = self.idw(visible)
        branches = self.branches(visible, area)
        predictions = {"idw": self.idw_prediction(score, visible, area)}
        for name, paths in (("direction", self.direction_prediction(branches)),
                            ("idw_direction", self.direction_prediction(branches, score)),
                            ("idw_rank", self.direction_prediction(self.rank_by_idw(branches, score)))):
            predictions[name] = ({i for path in paths for i in path[1:-1]},
                                 {edge for path in paths for edge in chain_edges(path)})
        return predictions

    def compare(self):
        measured = {i for i, n in self.original.items() if n["source"] == "주행"}
        rows = []
        for length, curved, chain in holdouts(self.grid, measured, self.adj):
            hidden = set(chain[1:-1])
            visible = self.original.keys() - hidden
            truth = chain_edges(chain)
            results = {}
            for name, (cells, links) in self.predictions(visible, self.window(chain)).items():
                results[name] = {"recovered_cells": len(cells & hidden), "recovered_links": len(links & truth),
                                 "recovered_whole": int(truth <= links), "unmapped_cells": len(cells - hidden),
                                 "unmapped_links": sum(b not in self.adj.get(a, {}) for a, b in links)}
            rows.append({"chain": chain, "hidden_cells": length, "curved": curved, "results": results})
        return rows

    def campus_candidates(self):
        visible = set(self.original)
        area = set(range(1, self.xy.shape[0] + 1))
        score = self.idw(visible)
        proposals = self.branches(visible, area)
        selected = self.direction_prediction(proposals, score)
        ranked = self.direction_prediction(self.rank_by_idw(proposals, score))
        osm = []
        for way in json.loads((ROOT / "data/osm_highways.json").read_text(encoding="utf8"))["elements"]:
            tags = way.get("tags", {})
            if (tags.get("highway") in {"footway", "path", "pedestrian"} and tags.get("tunnel", "no") == "no"
                    and tags.get("layer", "0") == "0" and tags.get("wheelchair") != "no"
                    and not {tags.get("foot"), tags.get("access")} & {"no", "private"}):
                shape = LineString([self.grid.to_grid_offsets(p["lat"], p["lon"]) for p in way["geometry"]])
                osm.append((way["id"], shape.buffer(self.size / 2)))
        tree = STRtree([shape for _, shape in osm])

        def details(chain):
            a, *missing, b = chain
            line = LineString(self.xy[np.array(chain) - 1])
            osm_ids = sorted(osm[i][0] for i in tree.query(line, predicate="intersects")
                             if line.difference(osm[i][1]).length <= 0.1)
            route = network_distances(a, self.adj, math.inf).get(b)
            return {"endpoints": [a, b], "missing": missing, "osm_ways": osm_ids,
                    "current_route_m": round(route, 1) if route is not None else None,
                    "candidate_m": round(line.length, 1),
                    "min_idw": round(float(min(score[i - 1] for i in missing)), 3)}

        candidates = [details(chain) for chain in selected]
        candidates.sort(key=lambda row: (row["current_route_m"] is not None,
                                         row["candidate_m"] - (row["current_route_m"] or 0)))
        examples = []
        for a, b in EXAMPLES:
            row = details(self.intersected_cells(a, b))
            row["direction_candidate_found"] = any(path[0] == a and path[-1] == b for _, path in proposals)
            row["idw_rank_found"] = any(path[0] == a and path[-1] == b for path in ranked)
            row["idw_direction_found"] = any(path[0] == a and path[-1] == b for path in selected)
            examples.append(row)
        return {"grid_cells": len(area), "direction_proposals": len(proposals), "selected": candidates,
                "osm_supported_count": sum(bool(row["osm_ways"]) for row in candidates),
                "idw_rank_count": len(ranked), "examples": examples}

    def map_geometry(self, candidates):
        """보완 중심선과 마스크를 적용한 새 칸의 윤곽을 저장한다."""
        for candidate in candidates:
            a, b = candidate["endpoints"]
            chain = [a, *candidate["missing"], b]
            candidate["centerline"] = [self.outdoor.latlng(self.xy[cell - 1]) for cell in chain]
            shapes = []
            for cell in candidate["missing"]:
                r, c = divmod(cell - 1, self.cols)
                square = box(self.grid.row_edge(r), self.grid.column_edge(c),
                             self.grid.row_edge(r + 1), self.grid.column_edge(c + 1))
                parts = get_parts(square.difference(self.outdoor.clip_mask).difference(self.outdoor.stairs))
                center = points(self.xy[cell - 1])
                shape = next(part for part in parts if part.geom_type == "Polygon" and part.covers(center))
                rings = [shape.exterior, *shape.interiors]
                shapes.append({"id": cell, "rings": [[self.outdoor.latlng(xy) for xy in ring.coords] for ring in rings]})
            candidate["cells"] = shapes


def parallel_controls():
    """서로 연결되지 않는 평행 보도 두 줄에서 실제로 새 연결이 생기는지 검사한다."""
    study = Experiment({"nodes": [], "edges": []})
    height, width = 8, 14
    row, col = next((r, c) for r in range(0, study.grid.rows - height, height)
                    for c in range(0, study.cols - width, width)
                    if not study.outdoor.barriers.intersects(box(r * study.size, c * study.size,
                                                                 (r + height) * study.size, (c + width) * study.size)))
    area = {r * study.cols + c + 1 for r in range(row, row + height) for c in range(col, col + width)}
    cases = []
    for separation in (2, 3, 4):
        for stagger in (-3, 0, 3):
            left = [(row + 1) * study.cols + col + c + 1 for c in range(3, 11)]
            right = [(row + 1 + separation) * study.cols + col + c + 1 for c in range(3 + stagger, 11 + stagger)]
            visible = set(left + right)
            study.adj = {a: {} for a in visible}
            for a, b in chain_edges(left) | chain_edges(right):
                study.adj[a][b] = study.adj[b][a] = study.size
            methods = {}
            for name, (cells, links) in study.predictions(visible, area).items():
                adjacency = {a: dict(study.adj.get(a, {})) for a in visible | cells}
                for a, b in links:
                    distance = float(np.linalg.norm(study.xy[a - 1] - study.xy[b - 1]))
                    adjacency[a][b] = adjacency[b][a] = distance
                methods[name] = right[0] in network_distances(left[0], adjacency, math.inf)
            cases.append({"separation_m": round(separation * study.size, 1), "stagger_cells": stagger,
                          "false_connection": methods})
    totals = Counter(name for case in cases for name, connected in case["false_connection"].items() if connected)
    return {"trials": len(cases), "false_connections": {name: totals[name] for name in cases[0]["false_connection"]},
            "cases": cases}


def summarize(trials):
    methods = defaultdict(Counter)
    for trial in trials:
        for name, result in trial["results"].items():
            methods[name].update(result)
    return {"trials": len(trials), "hidden_cells": sum(t["hidden_cells"] for t in trials),
            "hidden_links": sum(t["hidden_cells"] + 1 for t in trials), "methods": dict(methods)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, help="평가와 공백 후보를 저장할 JSON 경로")
    args = parser.parse_args()
    text = (ROOT / "nav-data.js").read_text(encoding="utf8")
    experiment = Experiment(json.loads(text.split("=", 1)[1].strip().removesuffix(";")))
    trials = experiment.compare()
    campus = experiment.campus_candidates()
    if args.out:
        experiment.map_geometry([*campus["examples"], *campus["selected"]])
    summary = {"all": summarize(trials), "by_length": {
        length: summarize([t for t in trials if t["hidden_cells"] == length]) for length in GAP_SIZES},
        "by_shape": {label: summarize([t for t in trials if t["curved"] == curved])
                     for label, curved in (("straight", False), ("curved", True))},
        "campus": {**campus, "selected": len(campus["selected"])}}
    parallel = parallel_controls()
    summary["parallel_controls"] = {key: parallel[key] for key in ("trials", "false_connections")}
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        report = {"settings": {"seed": SEED, "idw_radius_m": IDW_RADIUS_M, "idw_threshold": IDW_THRESHOLD,
                               "max_gap_span_m": MAX_SPAN_M, "window_pad_cells": WINDOW_PAD},
                  "summary": summary, "trials": trials, "candidates": campus["selected"],
                  "parallel_controls": parallel["cases"]}
        args.out.write_text(json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf8")
    print(json.dumps(summary, ensure_ascii=False, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
