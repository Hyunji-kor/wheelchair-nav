"""연속 실측 칸을 가린 뒤 직선 거리와 길망 거리 IDW를 비교한다."""
from __future__ import annotations

import argparse
import json
import math
import random
from collections import defaultdict
from pathlib import Path
from statistics import fmean

from navtools.comfort_idw import MAX_NEIGHBORS, MIN_NEIGHBORS, POWER, network_distances, weighted_neighbors
from navtools.geo import haversine_m

ROOT = Path(__file__).resolve().parents[1]
LENGTHS = (7, 5, 3)
TRIALS_PER_LENGTH = 20
SEED = 20261201
RADII_M = (20, 30, 40)
NEAR_M = 15
DETOUR_M = 15
DETOUR_RATIO = 2


def holdout_segments(measured, adjacency):
    """실측 칸끼리 맞닿고 길망에서 연결된 직선 구간을 고른다."""
    grid = {(n["r"], n["c"]): n["id"] for n in measured.values()}
    rng = random.Random(SEED)
    taken = set()
    segments = []
    for size in LENGTHS:
        options = []
        for r, c in sorted(grid):
            for dr, dc in ((1, 0), (0, 1)):
                segment = tuple(grid.get((r + i * dr, c + i * dc)) for i in range(size))
                if None not in segment and all(b in adjacency[a] for a, b in zip(segment, segment[1:])):
                    options.append(segment)
        rng.shuffle(options)
        count = 0
        for segment in options:
            if taken.isdisjoint(segment):
                taken.update(segment)
                segments.append(segment)
                count += 1
            if count == TRIALS_PER_LENGTH:
                break
        if count < TRIALS_PER_LENGTH:
            raise ValueError(f"{size}칸짜리 중복 없는 실측 구간이 {count}개뿐입니다.")
    return segments


def predict(neighbors, radius_m, measured, straight, network):
    selected = weighted_neighbors(neighbors, radius_m)
    if not selected:
        return None
    donors = []
    for distance, cell, weight in selected:
        air = straight[cell]
        road = network.get(cell, math.inf)
        donors.append({"cell": cell, "distance_m": distance, "straight_m": air,
                       "network_m": road if math.isfinite(road) else None, "weight": weight,
                       "possible_cross_path": air <= NEAR_M and road >= max(air + DETOUR_M, air * DETOUR_RATIO)})
    return {"estimate": sum(d["weight"] * measured[d["cell"]]["comfort"] for d in donors), "donors": donors}


def error_metrics(errors):
    if not errors:
        return {"mae": None, "rmse": None}
    return {"mae": fmean(abs(e) for e in errors), "rmse": math.sqrt(fmean(e ** 2 for e in errors))}


def summarize(rows):
    methods = ("straight", "network")
    paired = [r for r in rows if all(r[m] is not None for m in methods)]
    by_method = {}
    for method in methods:
        usable = [r for r in rows if r[method] is not None]
        risk = [sum(d["weight"] for d in r[method]["donors"] if d["possible_cross_path"]) for r in usable]
        by_method[method] = {
            "predicted": len(usable), "coverage": len(usable) / len(rows),
            **error_metrics([r[method]["estimate"] - r["actual"] for r in usable]),
            "paired_errors": error_metrics([r[method]["estimate"] - r["actual"] for r in paired]),
            "possible_cross_path_targets": sum(w > 0 for w in risk),
            "possible_cross_path_mean_weight": fmean(risk) if risk else None,
        }
    return {"hidden": len(rows), "paired": len(paired), **by_method}


def evaluate(navigation):
    measured = {n["id"]: n for n in navigation["nodes"]
                if n.get("comfort_from") == "측정" and not n.get("wheelchair_blocked_reason")}
    adjacency = defaultdict(dict)
    for a, b, distance in navigation["edges"]:
        adjacency[a][b] = distance
        adjacency[b][a] = distance
    segments = holdout_segments(measured, adjacency)
    results = {radius: [] for radius in RADII_M}
    for trial, segment in enumerate(segments, start=1):
        # 가린 칸의 길망 연결은 유지하고 편안함만 학습 후보에서 뺀다.
        training = measured.keys() - set(segment)
        for cell in segment:
            lat, lon = measured[cell]["center"]
            straight = {i: haversine_m(lon, lat, measured[i]["center"][1], measured[i]["center"][0])
                        for i in training}
            network = network_distances(cell, adjacency, max(*RADII_M, NEAR_M * DETOUR_RATIO, NEAR_M + DETOUR_M))
            straight_choices = sorted((distance, i) for i, distance in straight.items())
            network_choices = sorted((network[i], i) for i in training if i in network)
            for radius in RADII_M:
                row = {"trial": trial, "length_cells": len(segment), "cell": cell, "actual": measured[cell]["comfort"]}
                row["straight"] = predict(straight_choices, radius, measured, straight, network)
                row["network"] = predict(network_choices, radius, measured, straight, network)
                results[radius].append(row)
    summary = {str(radius): {"all": summarize(rows), "by_length": {
        str(length): summarize([r for r in rows if r["length_cells"] == length]) for length in sorted(LENGTHS)
    }} for radius, rows in results.items()}
    return {"measured_cells": len(measured),
            "settings": {"seed": SEED, "trials_per_length": TRIALS_PER_LENGTH, "radii_m": RADII_M,
                         "max_neighbors": MAX_NEIGHBORS, "min_neighbors": MIN_NEIGHBORS, "power": POWER,
                         "near_m": NEAR_M, "detour_m": DETOUR_M, "detour_ratio": DETOUR_RATIO},
            "segments": segments, "summary": summary, "results": results}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, help="구간별 추정치와 요약을 저장할 JSON 경로")
    args = parser.parse_args()
    text = (ROOT / "nav-data.js").read_text(encoding="utf-8")
    result = evaluate(json.loads(text.split("=", 1)[1].strip().rstrip(";")))
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    print(json.dumps(result["summary"], ensure_ascii=False, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
