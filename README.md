# 캠퍼스 휠체어 길찾기 (3차 보완본)

연세대 국제캠퍼스 휠체어 길찾기. 휴대폰 브라우저로 연다.

**휴대폰 주소: https://hyunji-kor.github.io/wheelchair-nav/**

이 저장소에 길찾기 화면, 데이터, 만드는 스크립트, 출입구 등록 자료를 모두 모았다.
처음 만든 코드는 팀 저장소 [Fa1tumn/Mobility-Aware-Accessibility-Map](https://github.com/Fa1tumn/Mobility-Aware-Accessibility-Map)
(`web/nav`, `scripts/build_wheelchair_nav.py`, 커밋 `b5df421`)에 있다.

## 폴더

| 위치 | 내용 |
|---|---|
| `index.html`, `nav-data.js`, `nav-config.js`, `nav-turns.js` | 휴대폰 화면, 지도 데이터, 공유 설정, 회전 안내 (GitHub Pages로 그대로 열림) |
| `hazard-test/` | 제보 시험 화면: 막힘(사진 포함, 바로 공개, 60분)과 주의 구역(공사·파손·턱·사고, 검수 후 표시). 길찾기 '여기 막힘 신고'가 여기로 이어진다. 설명은 [hazard-crowdsourcing.md](docs/hazard-crowdsourcing.md) |
| `entrances/` | 현장 등록 출입구 49건(출입구 48, 장소 1, 11/30 기준): 원본(`entrances_raw.json`), 지도용(`entrances.geojson`), 표(`entrances.csv`), 사진 사본(`photos/`) |
| `data/` | 칸 데이터 입력: 경사 2초 창, 편안함, 재질 관측, 격자 설정, 건물 목록, OSM 길, 높이 기준 건물, 출입구 빈 구간 목록 |
| `scripts/` | `export_entrances.py`(출입구 내려받기) → `build_slope_cells.py`(경사·오르막 방향) → `build_nav_data.py`(화면 데이터) |
| `navtools/` | 격자·거리 계산. `gird.py`, `campus_grid.py`는 팀 저장소 코드 사본(작성 Fa1tumn) |
| `sql/nav_reports.sql` | 막힘 신고 공유 표 (Supabase) |
| `docs/` | 길찾기 설명([navigation.md](docs/navigation.md)), [3차 보완 내용](docs/3차-보완본.md), 2차 보완 내용 |
| `tests/` | 데이터 검사와 실시간 회전 안내 검사 |

## 다시 만들기

```bash
pip install -r requirements.txt
python -m scripts.export_entrances --env ~/dev/Mobility-Aware-Accessibility-Map/.env   # 출입구 새로 받기 (비밀 키는 조회에만 씀)
python -m scripts.build_slope_cells
python -m scripts.build_nav_data
python -m pytest tests -q
node --test tests/nav-turns.test.cjs
python -m http.server 8000      # 브라우저에서 http://localhost:8000/
git add -A && git commit -m "..." && git push    # 1~2분 뒤 휴대폰 주소에 반영
```

자세한 설명: [docs/navigation.md](docs/navigation.md) · 이번 변경: [docs/2차-보완본.md](docs/2차-보완본.md) · 할 일: [docs/내일-할-일.md](docs/내일-할-일.md)

## 출입구 등록 (팀용)

[출입구 등록 화면](https://hyunji-kor.github.io/wheelchair-nav/entrance/)은 기존 Map 저장소의 등록 웹을 이 사이트로 옮긴 것입니다. 지도와 등록 화면을 서로 오갈 수 있습니다. 처음 한 번 기존 Supabase 프로젝트 주소와 공개 키로 연결하세요.

검수·공개 제보는 준비 중입니다. [이전 방법과 검수 도입 계획](docs/entrance-rollout.md), [검수 SQL 초안](sql/drafts/entrances-moderation.sql)을 참고하세요. **SQL은 아직 운영 DB에 적용하지 않았습니다.** 기존 raw.githack 화면에 전송 대기가 있으면 먼저 전송을 완료하세요.
