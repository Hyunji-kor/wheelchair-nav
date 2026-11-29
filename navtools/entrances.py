"""출입구 기록(Supabase entrances) → 길찾기용 GeoJSON.

팀 저장소 app/map/entrance_map.py와 app/graph/registered_entrances.py의 규칙을 옮겼다.
  - '모름'은 '없음'으로 읽는다(팀 결정 2026-11-27). 가정한 항목은 assumed, 원래 입력은 recorded_as에 남긴다
  - 계단 있음, 문턱 있음(높이 상관없이), 이름·메모에 '계단실' → 휠체어 사용자 접근 불편
    (들어갈 수는 있지만 불편하다는 뜻). 경사로가 있으면 접근 가능으로 본다
  - 잰 적 없는 계단 단수·문턱 높이는 채우지 않는다(amount = null)
  - 메모가 "[장소]"로 시작하면 출입구가 아닌 장소(예: 셔틀버스 탑승 위치)
"""
from __future__ import annotations

from collections import Counter

PLACE_TAG = "[장소]"
ASSUMABLE = (("stairs", "계단"), ("threshold", "문턱"), ("ramp", "경사로"))
DOOR_LABEL = {"automatic": "자동문", "button": "버튼식", "push": "미는 문", "pull": "당기는 문",
              "revolving": "회전문", "open": "문 없음", "unknown": "문 종류 모름"}


def is_place(record: dict) -> bool:
    return (record.get("note") or "").startswith(PLACE_TAG)


def apply_unknown_policy(record: dict) -> tuple[dict, list[str]]:
    out, assumed = dict(record), []
    for key, label in ASSUMABLE:
        if out.get(key, "unknown") == "unknown":
            out[key] = "no"
            assumed.append(label)
    return out, assumed


def wheelchair_assessment(record: dict) -> dict:
    reasons = []
    if record.get("stairs") == "yes":
        n = record.get("stairs_count")
        reasons.append(f"계단 {n}단" if isinstance(n, (int, float)) and n > 0 else "계단 있음")
    if record.get("threshold") == "yes":
        cm = record.get("threshold_cm")
        reasons.append(f"문턱 {cm:g}cm" if isinstance(cm, (int, float)) and cm > 0 else "문턱 있음")
    if "계단실" in f"{record.get('entrance_name') or ''} {record.get('note') or ''}":
        reasons.append("계단실 출입구")
    if record.get("ramp") == "yes":
        reasons = []
    return {"recommended": not reasons, "reasons": reasons}


def _value(record: dict, key: str, amount_key: str) -> dict:
    state = record.get(key, "unknown")
    if state == "no":
        return {"state": "no", "amount": 0}
    if state == "yes":
        amount = record.get(amount_key)
        return {"state": "yes", "amount": amount if isinstance(amount, (int, float)) and amount > 0 else None}
    return {"state": "unknown", "amount": None}


def to_feature(original: dict, photo_base: str) -> dict:
    place = is_place(original)
    record, assumed = (original, []) if place else apply_unknown_policy(original)
    photo = record.get("photo_path")
    return {
        "type": "Feature",
        "geometry": {"type": "Point", "coordinates": [record["pin_lon"], record["pin_lat"]]},
        "properties": {
            "id": record["id"], "kind": "place" if place else "entrance",
            "wheelchair": None if place else wheelchair_assessment(record),
            "building_id": record.get("building_id"), "building_name": record.get("building_name"),
            "entrance_name": record.get("entrance_name"),
            "assumed": assumed, "recorded_as": {k: original.get(k, "unknown") for k in ("stairs", "threshold", "ramp")},
            "stairs": _value(record, "stairs", "stairs_count"),
            "threshold_cm": _value(record, "threshold", "threshold_cm"),
            "ramp": record.get("ramp", "unknown"), "door_type": record.get("door_type", "unknown"),
            "opening_hours": record.get("opening_hours"), "note": record.get("note"),
            "photo_url": f"{photo_base.rstrip('/')}/{photo}" if photo and photo_base else None,
            "photo_file": f"entrances/photos/{record['id']}.jpg" if photo else None,
            "gps_accuracy_m": record.get("gps_accuracy_m"), "pin_moved_m": record.get("pin_moved_m"),
            "recorded_at": record.get("recorded_at"), "recorder": record.get("recorder"),
        },
    }


def build_collection(records: list[dict], photo_base: str = "") -> dict:
    features = [to_feature(r, photo_base) for r in records
                if isinstance(r.get("pin_lat"), (int, float)) and isinstance(r.get("pin_lon"), (int, float))]
    kinds = Counter(f["properties"]["kind"] for f in features)
    inconvenient = sum(1 for f in features if f["properties"]["wheelchair"] and not f["properties"]["wheelchair"]["recommended"])
    return {"type": "FeatureCollection",
            "properties": {"count": len(features), "entrances": kinds["entrance"], "places": kinds["place"],
                           "wheelchair_inconvenient": inconvenient,
                           "rules": "'모름'은 '없음'으로 읽음. 계단·문턱·계단실 = 휠체어 사용자 접근 불편(경사로가 있으면 제외)"},
            "features": features}
