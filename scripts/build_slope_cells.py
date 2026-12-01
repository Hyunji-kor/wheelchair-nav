"""2초 창 경사를 5m 칸별 경사 크기와 오르막 방향으로 모은다.

    python -m scripts.build_slope_cells       # data/slope_windows.csv → data/slope_cells.json

입력 slope_windows.csv (한 행 = 2초 창): day, session, utc, lat, lon, slope_raw_pct, speed_mps
  11/19, 11/20, 12/01 Supabase slope_percent / 11/25 record_replay / 11/27 frames 기록

1. 편향: 날마다 센서 장착 기울기가 달라 날마다 뺀다(중앙값 근처 ±2%만 남겨 중앙값 다시 구하기).
2. 진행 방향: 같은 세션의 앞뒤 창 위치(약 ±2초)로 구한다. 이동이 2m 미만이거나 15m 넘으면(GPS 튐) 쓰지 않는다.
3. 부호: 경사 값은 '진행 방향으로 오르막이면 +'여야 하는데 날마다 센서 방향이 달랐다.
   - 현장에서 부호를 확인한 날짜는 field_corrections.json의 부호를 우선 적용한다.
   - 같은 세션을 따라 경사 × 이동 거리를 더해 상대 높이를 만들고, data/elevation_anchors.json의 위쪽 건물과
     아래쪽 건물 근처 높이를 비교한다. 위쪽이 높게 나오는 부호를 고른다.
   - 기준 건물 근처를 지나지 않은 날은 이미 정한 날과 같은 칸의 오르막 방향이 맞도록 고른다.
4. 칸 오르막 방향: 창마다 (부호 맞춘 경사) × (진행 방향 단위 벡터)를 평균한다. 오르막으로 가든 내리막으로 가든
   같은 쪽을 가리킨다. 일치도(평균 벡터 길이 / 경사 크기 평균)가 0.5 이상이고 경사 크기가 1% 이상이면 '주행'으로,
   아니면 기준 건물 높이(역거리 가중 보간)의 기울기 방향을 '지형 가정'으로 쓴다.

칸 값
  slope_abs_median_pct, slope_abs_p90_pct  경사 크기 중앙값·90번째 백분위 (방향과 무관)
  up_east, up_north                        오르막 방향 단위 벡터 (동, 북)
  dir_src                                  주행 | 지형 가정 | 현장 확인
  dir_consistency, dir_n                   방향 일치도, 방향을 계산한 창 수
간선 a→b의 경사 = 칸 경사 크기 × (오르막 방향 · a→b 방향). +면 오르막, -면 내리막 (화면에서 계산).
최종 방향에는 field_corrections.json의 전체 오르막 부호를 적용한다.
"""
from __future__ import annotations

import argparse
import csv
import json
import math
from collections import defaultdict
from pathlib import Path

import numpy as np

from navtools.campus_grid import load_campus_grid
from navtools.outdoor import OutdoorMap
from navtools.geo import local_xy

ROOT = Path(__file__).resolve().parents[1]
MIN_STEP_M, MAX_STEP_M = 2.0, 15.0
ANCHOR_RADIUS_M = 35.0
MIN_CONSISTENCY, MIN_DIR_SLOPE = 0.5, 1.0


def estimate_bias(values: np.ndarray, band: float = 2.0, rounds: int = 3) -> float:
    b = float(np.median(values))
    for _ in range(rounds):
        near = values[np.abs(values - b) < band]
        if near.size == 0:
            break
        b = float(np.median(near))
    return b


def load_anchors(path: Path):
    data = json.loads(path.read_text(encoding="utf-8"))
    pts = []
    for name, g in data["groups"].items():
        for place, (lon, lat) in g["places"].items():
            x, y = local_xy(lat, lon)
            pts.append({"group": name, "level": g["level"], "place": place, "x": x, "y": y})
    return pts


def anchor_height(pts, x, y, power=2.0):
    w = np.array([1 / max(5.0, math.hypot(x - p["x"], y - p["y"])) ** power for p in pts])
    return float(w @ np.array([p["level"] for p in pts]) / w.sum())


def anchor_up(pts, x, y, e=3.0):
    g = np.array([anchor_height(pts, x + e, y) - anchor_height(pts, x - e, y),
                  anchor_height(pts, x, y + e) - anchor_height(pts, x, y - e)]) / (2 * e)
    n = np.linalg.norm(g)
    return (g / n) if n > 1e-6 else None


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--windows", type=Path, default=ROOT / "data/slope_windows.csv")
    ap.add_argument("--anchors", type=Path, default=ROOT / "data/elevation_anchors.json")
    ap.add_argument("--out", type=Path, default=ROOT / "data/slope_cells.json")
    a = ap.parse_args(argv)
    rows = list(csv.DictReader(a.windows.open(encoding="utf-8-sig")))
    by_day = defaultdict(list)
    utc_dates = defaultdict(set)
    for r in rows:
        by_day[r["day"]].append(float(r["slope_raw_pct"]))
        utc_dates[r["day"]].add(r["utc"][:10])
    bias = {d: estimate_bias(np.array(v)) for d, v in by_day.items()}
    anchors = load_anchors(a.anchors)
    grid = load_campus_grid(); grid.init_grid()
    outdoor = OutdoorMap(grid)
    pos = {c["grid_id"]: ij for ij, c in grid.grid.items()}

    # 세션별 창 순서, 진행 방향, 칸
    sessions = defaultdict(list)
    for r in rows:
        sessions[(r["day"], r["session"])].append(r)
    win = []   # (day, session, gid, g(편향 뺀 값), heading or None, x, y, step)
    for key, v in sessions.items():
        v.sort(key=lambda r: r["utc"])
        P = np.array([local_xy(float(r["lat"]), float(r["lon"])) for r in v])
        for i, r in enumerate(v):
            d = P[min(len(v) - 1, i + 1)] - P[max(0, i - 1)]
            n = float(np.linalg.norm(d))
            h = d / n if MIN_STEP_M <= n <= MAX_STEP_M else None
            step = float(np.linalg.norm(P[i] - P[i - 1])) if i else 0.0
            try:
                gid = grid.grid[grid.get_grid(float(r["lat"]), float(r["lon"]))]["grid_id"]
            except ValueError:
                gid = None
            win.append((key[0], key[1], gid, float(r["slope_raw_pct"]) - bias[key[0]], h, P[i][0], P[i][1],
                        step if step <= MAX_STEP_M else 0.0))

    # 날짜별 부호: 기준 건물 근처 상대 높이 비교 (+ 부호 = '진행 방향 오르막이 +'로 가정했을 때)
    anchor_check = {}
    for day in sorted(by_day):
        diffs = []
        for (d, s), _ in sessions.items():
            if d != day:
                continue
            w = [x for x in win if x[0] == d and x[1] == s]
            z = np.cumsum([x[3] / 100 * x[7] for x in w])
            P = np.array([[x[5], x[6]] for x in w])
            seen = defaultdict(list)
            for p in anchors:
                dist = np.hypot(P[:, 0] - p["x"], P[:, 1] - p["y"])
                i = int(dist.argmin())
                if dist[i] < ANCHOR_RADIUS_M:
                    seen[p["level"]].append((p["place"], float(z[i])))
            levels = sorted(seen)
            for lo in levels:
                for hi in levels:
                    if hi > lo:
                        diffs.append({"session": s, "upper": seen[hi], "lower": seen[lo],
                                      "upper_minus_lower_m": float(np.mean([z for _, z in seen[hi]]) - np.mean([z for _, z in seen[lo]]))})
        anchor_check[day] = diffs
    sign, sign_reason = {}, {}
    for day, diffs in anchor_check.items():
        dates_with_override = utc_dates[day] & outdoor.slope_sign_overrides.keys()
        if dates_with_override:
            if len(utc_dates[day]) != 1:
                raise ValueError(f"경사 부호를 확인한 날짜({day})에 서로 다른 날짜 기록이 섞여 있습니다.")
            rule = outdoor.slope_sign_overrides[next(iter(dates_with_override))]
            sign[day] = rule["부호"]
            sign_reason[day] = rule["설명"]
            continue
        if diffs:
            votes = sum(np.sign(d["upper_minus_lower_m"]) for d in diffs)
            if votes:
                sign[day] = 1 if votes > 0 else -1
                sign_reason[day] = f"기준 건물 비교 {len(diffs)}건 중 위쪽이 높게 나오는 부호"
    # 기준 건물을 못 지난 날: 정해진 날과 같은 칸의 방향 일치로 정한다
    def cell_vectors(day, s):
        acc = defaultdict(list)
        for x in win:
            if x[0] == day and x[2] is not None and x[4] is not None:
                acc[x[2]].append(s * x[3] * x[4])
        return {g: np.mean(v, axis=0) for g, v in acc.items() if len(v) >= 2}
    for day in sorted(by_day):
        if day in sign:
            continue
        mine = cell_vectors(day, 1)
        score = 0.0
        for other, s in sign.items():
            ref = cell_vectors(other, s)
            score += sum(float(mine[g] @ ref[g]) for g in mine.keys() & ref.keys())
        sign[day] = 1 if score >= 0 else -1
        sign_reason[day] = "다른 날과 같은 칸의 오르막 방향 일치"

    cells = defaultdict(lambda: {"g": [], "v": [], "days": set()})
    for day, _, gid, g, h, *_ in win:
        if gid is None:
            continue
        c = cells[gid]
        c["g"].append(abs(g))
        c["days"].add(day)
        if h is not None:
            c["v"].append(sign[day] * g * h)
    out, src_count = {}, defaultdict(int)
    for gid, c in sorted(cells.items()):
        g = np.array(c["g"])
        cell = {"slope_abs_median_pct": round(float(np.median(g)), 2),
                "slope_abs_p90_pct": round(float(np.percentile(g, 90)), 2),
                "slope_n": int(g.size), "slope_days": sorted(c["days"])}
        up, src, cons = None, None, None
        if c["v"]:
            V = np.array(c["v"]); G = V.mean(axis=0); mag = float(np.mean(np.linalg.norm(V, axis=1)))
            cons = float(np.linalg.norm(G) / mag) if mag > 0 else 0.0
            if cons >= MIN_CONSISTENCY and mag >= MIN_DIR_SLOPE and len(V) >= 2:
                up, src = G / np.linalg.norm(G), "주행"
            cell.update(dir_consistency=round(cons, 2), dir_n=len(V))
        if up is None:
            i, j = pos[gid]
            corners = grid.get_cell_corners(i, j)
            x, y = local_xy(float(np.mean([p[0] for p in corners])), float(np.mean([p[1] for p in corners])))
            up = anchor_up(anchors, x, y)
            src = "지형 가정" if up is not None else None
        corners = grid.get_cell_corners(*pos[gid])
        if outdoor.ramp.covers(outdoor.polygon(corners).centroid):
            up, src = outdoor.ramp_reference_direction, "현장 확인"
        if up is not None:
            up = up * outdoor.uphill_sign
            cell.update(up_east=round(float(up[0]), 3), up_north=round(float(up[1]), 3), dir_src=src)
            src_count[src] += 1
        out[str(gid)] = cell
    sign = {day: value * outdoor.uphill_sign for day, value in sign.items()}
    if outdoor.uphill_sign == -1:
        sign_reason = {day: f"{reason} 이후 지도 전체 반전 적용" for day, reason in sign_reason.items()}
    payload = {"cell_size_m": grid.size, "bias_pct_by_day": {d: round(b, 2) for d, b in bias.items()},
               "sign_by_day": sign, "sign_reason": sign_reason,
               "anchor_check": {d: [{**x, "upper": [[p, round(z * sign[d], 2)] for p, z in x["upper"]],
                                     "lower": [[p, round(z * sign[d], 2)] for p, z in x["lower"]],
                                     "upper_minus_lower_m": round(x["upper_minus_lower_m"] * sign[d], 2)} for x in v]
                                for d, v in anchor_check.items()},
               "direction_sources": dict(src_count), "windows": len(rows), "cells": out}
    a.out.write_text(json.dumps(payload, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"창 {len(rows)}개, 칸 {len(out)}개, 편향 {payload['bias_pct_by_day']}")
    print(f"날짜별 부호 {sign} / 방향 출처 {dict(src_count)}")
    for d, v in payload["anchor_check"].items():
        for x in v:
            print(f"  {d} {x['session']}: 위쪽 {x['upper']} - 아래쪽 {x['lower']} = {x['upper_minus_lower_m']:+.2f} (상대 높이 m)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
