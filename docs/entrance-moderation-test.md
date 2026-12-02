# 기존 Mobility Supabase에서 출입구 검수 시험

운영 출입구·관측·길찾기 데이터와 분리해서 시험한다. 운영용 `/entrance/` 화면은 그대로 둔다.

| 항목 | 시험용 |
| --- | --- |
| 화면 | `/entrance-test/` |
| 출입구 표 | `public.entrances_test` |
| 검수자 명단 | `public.entrance_reviewers_test` |
| 사진 버킷 | `entrance-photos-test` (비공개) |
| 승인 함수 | `public.review_entrance_test` |

## 기존 프로젝트에 적용

1. 기존 Mobility 프로젝트의 SQL Editor에서 `sql/testing/entrances-test-setup.sql` 전체를 실행한다. 운영 테이블을 변경하는 SQL은 포함하지 않았다.
2. `/entrance-test/`에 기존 프로젝트 URL과 공개 키를 입력한다. 비밀 키는 넣지 않는다.
3. 제보 한 건을 등록한다. `entrances_test.status`가 `pending`이고 지도에는 보이지 않는지 확인한다.
4. 시험 중에는 관리자가 SQL Editor나 Table Editor에서 해당 시험 기록만 승인할 수 있다. 공개 브라우저는 승인·수정·삭제할 수 없다.
5. 화면을 새로 열어 승인된 출입구와 사진이 보이는지 확인한다. 시험 기록은 실제 길찾기에 반영되지 않는다.

검수 로그인 연결 시 Authentication에 생성한 팀 계정의 UUID를 `entrance_reviewers_test.user_id`에 관리자가 등록한다. 해당 사용자 JWT로 `review_entrance_test(p_id, p_status, p_note)`를 호출한다. 일반 로그인 사용자는 검수할 수 없다. 운영 전환 및 검수 화면은 별도 작업이다.

사진은 등록 직후 공개되지 않는다. 승인된 기록과 연결된 사진만 공개 키로 인증 조회할 수 있다. 작성자·원 GPS·기기 정보·검수 메모는 공개 조회 열에서 제외한다. 사람 이름이나 개인정보를 공개 메모에 적지 않도록 안내해야 한다.

## 로컬 재현

Docker와 Supabase CLI를 설치하고 저장소에서 아래를 실행한다. CLI가 표시하는 로컬 키를 공개 저장소에 커밋하지 않는다.

```sh
supabase start -x realtime,imgproxy,mailpit,postgres-meta,studio,edge-runtime,logflare,vector,supavisor
docker exec -i supabase_db_nav-entrance-pages psql -U postgres -d postgres -v ON_ERROR_STOP=1 < sql/testing/entrances-test-setup.sql
docker exec -i supabase_db_nav-entrance-pages psql -U postgres -d postgres -v ON_ERROR_STOP=1 < sql/testing/test-entrances-rls.sql
```

로컬 웹 서버에서 `/entrance-test/`를 열고 로컬 API URL과 anon 키를 사용한다. 운영 화면과 시험 화면은 브라우저 설정·전송 대기 저장소도 분리한다.

실제 로컬 REST·Storage 검증은 `python tests/test_entrance_local_api.py`로 실행한다(Pillow 필요). CLI 경로가 PATH에 없으면 `SUPABASE_CLI=/경로/supabase`를 지정한다. 이 스크립트는 localhost 주소만 허용하고 시험 기록과 사진을 끝나면 삭제한다.

모의 브라우저 검증: `tests/browser/entrance-moderation.mjs` (Playwright 필요). 이는 실제 서버 권한 검증을 대신하지 않는다.

시험용 SQL은 재실행해도 기존 시험 기록 상태를 유지한다. 공개 대량 배포 전에 서버 측 요청 제한, 검수 화면, 운영 전환 검증을 추가한다. 현재는 팀 내부 시험 범위다.

## 확인 결과

로컬 Supabase의 실제 PostgreSQL에서 SQL 적용·재적용과 역할별 권한 시험을 통과했다. 실제 REST/Storage에서도 대기 제보·사진 숨김, 승인 후 사진 조회, 반려 후 접근 차단을 확인했다. 모의 브라우저 시험에서 통신 실패 후 재전송 및 같은 UUID 중복 응답 처리를 확인했다. 기존 길찾기 테스트 7건도 통과했다.

대기 기록은 작성자에게도 읽기 권한이 없어 `ON CONFLICT` 재전송이 RLS에 막힌다. 따라서 일반 INSERT 후 같은 기본키의 23505/409 응답만 이미 저장된 기록으로 처리한다. 다른 오류는 전송 대기에 남긴다.

원격 Mobility 프로젝트에는 이 검증만으로 자동 적용되지 않는다. SQL Editor에서 시험용 SQL을 실행해야 한다.
