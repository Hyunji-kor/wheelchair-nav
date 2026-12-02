# 기존 Mobility Supabase에서 출입구 검수 시험

운영 출입구·관측·길찾기 데이터와 분리해서 시험한다. `/entrance/`는 공개 제보 화면으로 전환했다. 기존 등록 출입구는 유지하고 새 제보만 `entrances_test`에 대기로 저장한다. 기존 휴대폰의 전송 대기 기록도 보존한다.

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

시험용 SQL은 재실행해도 기존 시험 기록 상태를 유지한다. 운영 표로 옮기기 전 검증은 따로 한다.

## 요청 제한과 동의

- 공개 키 제보에는 휴대폰마다 무작위 ID(`client_id`, 막힘·주의 화면과 같은 값)가 반드시 들어가야 한다(정책). 이 열은 공개 조회 열에 없다. 이전 기록은 비어 있다.
- 서버 트리거가 같은 휴대폰 하루(한국 시간) 30건, 전체 1분 30건, 검수 대기 300건으로 막는다. 관리자가 SQL로 넣는 기록(`client_id` 없음)은 세지 않는다.
- 제한에 걸리면 서버 문구를 보여 주고 휴대폰 전송 대기에 남긴다. 새 SQL을 적용하기 전 서버가 `client_id` 열을 모르면(PGRST204) 그 열만 빼고 다시 보낸다.
- 마지막 '저장' 단계에서 제보 안내에 동의해야 '검수 요청'이 켜진다. 안내 내용은 `docs/hazard-crowdsourcing.md`의 '안내와 동의'.
- 화면 위 탭(막힘·주의 | 출입구 | 팀 검수)으로 제보 화면과 검수 화면을 오간다.
- **적용: `entrances-test-setup.sql`을 다시 실행한 뒤 `hazards-test-setup.sql`을 다시 실행한다.** 기존 기록과 상태는 그대로다.

## 확인 결과

로컬 Supabase의 실제 PostgreSQL에서 SQL 적용·재적용과 역할별 권한 시험을 통과했다. 실제 REST/Storage에서도 대기 제보·사진 숨김, 승인 후 사진 조회, 반려 후 접근 차단을 확인했다. 모의 브라우저 시험에서 통신 실패 후 재전송 및 같은 UUID 중복 응답 처리를 확인했다. 기존 길찾기 테스트 7건도 통과했다.

대기 기록은 작성자에게도 읽기 권한이 없어 `ON CONFLICT` 재전송이 RLS에 막힌다. 따라서 일반 INSERT 후 같은 기본키의 23505/409 응답만 이미 저장된 기록으로 처리한다. 다른 오류는 전송 대기에 남긴다.

기존 Mobility 프로젝트에 SQL 적용을 완료했고 원격 테이블·비공개 버킷 존재를 확인했다.


## 팀 검수 화면

`/review-test/`에서 이메일·비밀번호로 로그인한다. 로그인만으로 권한이 생기지 않으며 `entrance_reviewers_test`에 등록된 계정만 대기 제보와 사진을 보고 승인·반려할 수 있다. 반려 시 이유를 입력한다. 승인·반려된 출입구는 상태 필터로 조회할 수 있고 이 화면에서는 재수정하지 않는다. 제보 종류를 '위험·막힘'으로 바꾸면 주의 구역 승인·반려와, 승인된 구역(바로 공개된 막힘 포함)의 해소·반려, 해소·반려된 구역의 다시 승인도 할 수 있다. 다른 검수자가 먼저 처리하면 오류를 표시하고 새로고침하도록 안내한다.

로그인 세션은 브라우저 탭의 sessionStorage에 저장한다. 만료 시 refresh token으로 갱신하고 로그아웃하면 삭제한다. 최초 비밀번호 설정 링크는 일회용 토큰을 URL fragment로 전달하고 즉시 주소에서 제거한다. 설정 링크는 별도 비공개 파일로 전달하며 저장소나 이메일에 자동 게시하지 않는다.

실제 로컬 Supabase 계정으로 일반 계정 접근 차단, 검수자 사진 조회, 승인·반려 저장, 최초 비밀번호 설정, 세션 갱신 및 로그아웃을 `tests/browser/review-local.mjs`로 검증했다. 막힘·주의 구역의 해소·반려·다시 승인과 위 탭은 `tests/browser/review-pages.mjs`(모의 서버)로 확인한다.

승인된 제보는 출입구 제보 지도에 나타난다. 기존 길찾기의 정적 출입구 데이터에 자동으로 연결하는 기능은 아직 별도 작업이다.
