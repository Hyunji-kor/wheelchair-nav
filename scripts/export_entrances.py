"""Supabase에 등록한 출입구 기록을 이 저장소로 내려받는다.

    python -m scripts.export_entrances --env ~/dev/Mobility-Aware-Accessibility-Map/.env
    python -m scripts.export_entrances --offline        # 이미 받은 entrances_raw.json으로 다시 만들기

읽는 값: SUPABASE_URL, SUPABASE_KEY(비밀 키, 조회 전용으로만 쓴다). 키는 저장하지 않는다.
결과 (entrances/)
    entrances_raw.json   Supabase 원본 기록 (휴대폰 브라우저 정보 client 열만 뺌)
    entrances.geojson    팀 규칙을 적용한 출입구·장소 점 (navtools/entrances.py)
    entrances.csv        표로 보기 쉬운 한 줄 한 출입구
    photos/<id>.jpg      출입구 사진 사본 (Supabase 사진이 지워져도 남도록)
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import ssl
import sys
import urllib.request
from pathlib import Path

from navtools.entrances import DOOR_LABEL, build_collection

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "entrances"
YN = {"yes": "있음", "no": "없음", "unknown": "모름"}


def read_env(path: Path) -> None:
    for line in path.read_text(encoding="utf-8").splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def get(url: str, key: str = "") -> bytes:
    headers = {"apikey": key, "Authorization": f"Bearer {key}"} if key else {}
    req = urllib.request.Request(url, headers=headers)
    try:   # python.org 맥 설치본은 인증서 묶음이 없어 certifi를 쓴다
        import certifi
        context = ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        context = None
    with urllib.request.urlopen(req, timeout=60, context=context) as r:
        return r.read()


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="출입구 기록 내려받기")
    ap.add_argument("--env", type=Path, help="SUPABASE_URL, SUPABASE_KEY가 든 .env")
    ap.add_argument("--offline", action="store_true", help="Supabase에 접속하지 않고 entrances_raw.json으로 다시 만든다")
    ap.add_argument("--no-photos", action="store_true")
    a = ap.parse_args(argv)
    if a.env:
        read_env(a.env.expanduser())
    base = os.environ.get("SUPABASE_URL", "").strip().rstrip("/").removesuffix("/rest/v1")
    photo_base = f"{base}/storage/v1/object/public/entrance-photos" if base else ""
    OUT.mkdir(exist_ok=True)
    raw_path = OUT / "entrances_raw.json"
    if a.offline:
        records = json.loads(raw_path.read_text(encoding="utf-8"))
    else:
        key = os.environ.get("SUPABASE_KEY") or os.environ.get("SUPABASE_SECRET_KEY")
        if not base or not key:
            print("SUPABASE_URL과 SUPABASE_KEY가 필요합니다 (--env 사용)", file=sys.stderr)
            return 1
        records = json.loads(get(f"{base}/rest/v1/entrances?select=*&order=recorded_at.asc", key))
        for r in records:
            r.pop("client", None)
        raw_path.write_text(json.dumps(records, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    fc = build_collection(records, photo_base)
    (OUT / "entrances.geojson").write_text(json.dumps(fc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    with (OUT / "entrances.csv").open("w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["id", "종류", "건물", "출입구", "휠체어", "불편 이유", "계단", "계단 단수", "문턱", "문턱 cm", "경사로",
                    "문", "운영 시간", "메모", "위도", "경도", "GPS 정확도 m", "등록 시각", "등록한 사람", "사진"])
        for ft in fc["features"]:
            p = ft["properties"]; wc = p["wheelchair"]
            w.writerow([p["id"], "장소" if p["kind"] == "place" else "출입구", p["building_name"], p["entrance_name"],
                        "" if wc is None else ("접근 가능" if wc["recommended"] else "접근 불편"),
                        "" if wc is None else ", ".join(wc["reasons"]),
                        YN[p["stairs"]["state"]], p["stairs"]["amount"] or "", YN[p["threshold_cm"]["state"]],
                        p["threshold_cm"]["amount"] if p["threshold_cm"]["state"] == "yes" and p["threshold_cm"]["amount"] else "",
                        YN.get(p["ramp"], p["ramp"]), DOOR_LABEL.get(p["door_type"], p["door_type"]), p["opening_hours"] or "",
                        p["note"] or "", ft["geometry"]["coordinates"][1], ft["geometry"]["coordinates"][0],
                        p["gps_accuracy_m"] or "", p["recorded_at"], p["recorder"] or "", p["photo_file"] or ""])
    got = 0
    if not a.no_photos:
        (OUT / "photos").mkdir(exist_ok=True)
        for ft in fc["features"]:
            p = ft["properties"]
            target = ROOT / p["photo_file"] if p["photo_file"] else None
            if target and p["photo_url"] and not target.exists():
                target.write_bytes(get(p["photo_url"]))
                got += 1
    pr = fc["properties"]
    print(f"출입구 {pr['entrances']}곳, 장소 {pr['places']}곳, 접근 불편 {pr['wheelchair_inconvenient']}곳, 새로 받은 사진 {got}장")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
