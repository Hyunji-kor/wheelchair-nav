"""거리 계산. 좌표는 [경도, 위도] 순서로 받는다 (팀 저장소 app/graph/geo.py와 같은 식)."""
from __future__ import annotations

import math

EARTH_RADIUS_M = 6_371_000.0


def haversine_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 2 * EARTH_RADIUS_M * math.asin(math.sqrt(a))


def local_xy(lat: float, lon: float, lat0: float = 37.382, lon0: float = 126.67) -> tuple[float, float]:
    """캠퍼스 근처를 평면으로 본 (동쪽 m, 북쪽 m)."""
    return (lon - lon0) * 111_320 * math.cos(math.radians(lat0)), (lat - lat0) * 110_540
