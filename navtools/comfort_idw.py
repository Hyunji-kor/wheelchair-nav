"""실측 편안함을 길망 거리로 보간한다."""

import heapq
import math
from collections import defaultdict

MAX_NEIGHBORS = 4
MIN_NEIGHBORS = 2
POWER = 2
FILL_RADII_M = (30, 40)
SOURCE = "길망 IDW"


def network_distances(start, adjacency, limit_m):
    """거리 한도 안의 최단 경로 거리만 구한다."""
    distances = {start: 0.0}
    pending = [(0.0, start)]
    while pending:
        distance, cell = heapq.heappop(pending)
        if distance != distances[cell]:
            continue
        for neighbor, edge_m in adjacency[cell].items():
            total = distance + edge_m
            if total <= limit_m and total < distances.get(neighbor, math.inf):
                distances[neighbor] = total
                heapq.heappush(pending, (total, neighbor))
    return distances


def weighted_neighbors(neighbors, radius_m):
    """거리순 후보에서 IDW에 사용할 칸과 정규화한 가중치를 구한다."""
    selected = [(dist, cell) for dist, cell in neighbors[:MAX_NEIGHBORS] if dist <= radius_m]
    if len(selected) < MIN_NEIGHBORS:
        return []
    weights = [1 / max(0.001, dist) ** POWER for dist, _ in selected]
    total = sum(weights)
    return [(dist, cell, weight / total) for (dist, cell), weight in zip(selected, weights)]


def fill_missing_comfort(nodes, edges):
    """실측·재질 추정값을 유지하고 값이 없는 통행 칸만 채운다."""
    measured = {i: n["comfort"] for i, n in nodes.items()
                if n.get("comfort_from") == "측정" and not n.get("wheelchair_blocked_reason")}
    adjacency = defaultdict(dict)
    for a, b, distance in edges:
        adjacency[a][b] = adjacency[b][a] = distance

    for cell, node in nodes.items():
        if node.get("comfort") is not None or node.get("wheelchair_blocked_reason"):
            continue
        distances = network_distances(cell, adjacency, max(FILL_RADII_M))
        neighbors = sorted((dist, i) for i, dist in distances.items() if i in measured)
        for radius in FILL_RADII_M:
            donors = weighted_neighbors(neighbors, radius)
            if donors:
                estimate = sum(measured[i] * weight for _, i, weight in donors)
                node.update(comfort=round(estimate, 3), comfort_from=SOURCE, comfort_radius_m=radius)
                break
