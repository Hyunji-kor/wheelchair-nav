-- 로컬 전용. 모든 시험 데이터는 마지막에 rollback합니다.
-- entrances-test-setup.sql, hazards-test-setup.sql을 적용한 DB에서 실행합니다.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
insert into public.entrance_reviewers_test(user_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

-- 1) 공개 키: 대기 제보는 들어가고, 보이지 않는다
set local role anon;
insert into public.hazards_test(id, recorded_at, client_id, kind, severity, title, lat, lon, radius_m, status)
values ('11111111-1111-4111-8111-111111111111', now(), 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        'construction', 'blocked', '도서관 앞 공사', 37.3823, 126.6710, 20, 'pending');
do $$ begin
  begin
    insert into public.hazards_test(id, recorded_at, client_id, kind, severity, title, lat, lon, status)
    values ('11111111-1111-4111-8111-111111111111', now(), 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'other', 'caution', '재전송', 37.3823, 126.6710, 'pending');
    raise exception 'Duplicate was accepted';
  exception when unique_violation then null; end;
  if exists (select id from public.hazards_test where id = '11111111-1111-4111-8111-111111111111') then raise exception 'Pending row leaked'; end if;
  if exists (select 1 from public.active_hazards_test()) then raise exception 'Pending hazard listed'; end if;
  begin
    insert into public.hazards_test(id, recorded_at, client_id, kind, severity, title, lat, lon, status)
    values ('22222222-2222-4222-8222-222222222222', now(), 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'other', 'caution', '위조 승인', 37.3823, 126.6710, 'approved');
    raise exception 'Forged approval accepted';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.hazards_test(id, recorded_at, client_id, kind, severity, title, lat, lon, status)
    values ('33333333-3333-4333-8333-333333333333', now(), 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'other', 'caution', '캠퍼스 밖', 37.5665, 126.9780, 'pending');
    raise exception 'Outside campus accepted';
  exception when check_violation then null; end;
  begin
    update public.hazards_test set status = 'approved';
    raise exception 'Direct update accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform client_id from public.hazards_test;
    raise exception 'client_id exposed';
  exception when insufficient_privilege then null; end;
  begin
    perform 1 from public.hazard_votes_test;
    raise exception 'Votes table exposed';
  exception when insufficient_privilege then null; end;
  begin
    perform public.vote_hazard_test('11111111-1111-4111-8111-111111111111', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'gone');
    raise exception 'Vote on pending hazard accepted';
  exception when no_data_found then null; end;
end $$;

-- 2) 같은 휴대폰은 1시간에 5건까지
do $$ declare i int; begin
  for i in 1..4 loop
    insert into public.hazards_test(id, recorded_at, client_id, kind, severity, title, lat, lon, status)
    values (gen_random_uuid(), now(), 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'damage', 'caution', '파손 ' || i, 37.3823, 126.6710, 'pending');
  end loop;
  begin
    insert into public.hazards_test(id, recorded_at, client_id, kind, severity, title, lat, lon, status)
    values (gen_random_uuid(), now(), 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'damage', 'caution', '여섯 번째', 37.3823, 126.6710, 'pending');
    raise exception 'Rate limit not applied';
  exception when raise_exception then null; end;
end $$;
reset role;

-- 3) 검수자가 아닌 로그인 사용자는 승인할 수 없고, 검수자는 승인할 수 있다
set local role authenticated;
select set_config('request.jwt.claim.sub', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', true);
do $$ begin
  begin
    perform public.review_hazard_test('11111111-1111-4111-8111-111111111111', 'approved');
    raise exception 'Unauthorized review accepted';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select public.review_hazard_test('11111111-1111-4111-8111-111111111111', 'approved');
reset role;

-- 4) 승인되면 목록에 나오고, 이용자 확인으로 해소된다
set local role anon;
do $$ declare r record; begin
  if not exists (select 1 from public.active_hazards_test() where id = '11111111-1111-4111-8111-111111111111') then
    raise exception 'Approved hazard not listed'; end if;
  select * into r from public.vote_hazard_test('11111111-1111-4111-8111-111111111111', 'e0000000-0000-4000-8000-000000000001', 'still');
  if r.still <> 1 or r.status <> 'approved' then raise exception 'Still vote wrong: %', r; end if;
  -- 같은 휴대폰이 다시 누르면 한 표로 바뀐다
  select * into r from public.vote_hazard_test('11111111-1111-4111-8111-111111111111', 'e0000000-0000-4000-8000-000000000001', 'gone');
  if r.still <> 0 or r.gone <> 1 then raise exception 'Vote change wrong: %', r; end if;
  select * into r from public.vote_hazard_test('11111111-1111-4111-8111-111111111111', 'e0000000-0000-4000-8000-000000000002', 'gone');
  if r.status <> 'approved' then raise exception 'Resolved too early: %', r; end if;
  select * into r from public.vote_hazard_test('11111111-1111-4111-8111-111111111111', 'e0000000-0000-4000-8000-000000000003', 'gone');
  if r.gone <> 3 or r.status <> 'resolved' then raise exception 'Not resolved after 3 gone votes: %', r; end if;
  if exists (select 1 from public.active_hazards_test() where id = '11111111-1111-4111-8111-111111111111') then
    raise exception 'Resolved hazard still listed'; end if;
end $$;
reset role;

-- 5) 검수자는 해소된 구역을 다시 승인할 수 있다
set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select public.review_hazard_test('11111111-1111-4111-8111-111111111111', 'approved', '현장 확인: 아직 공사 중');
reset role;
select set_config('request.jwt.claim.sub', '', true);
set local role anon;
do $$ begin
  if not exists (select 1 from public.active_hazards_test() where id = '11111111-1111-4111-8111-111111111111') then
    raise exception 'Restored hazard not listed'; end if;
end $$;
reset role;
-- 6) 사진: 정해진 경로만 올릴 수 있고, 승인 전에는 읽을 수 없다
select set_config('request.jwt.claim.sub', '', true);
set local role anon;
insert into public.hazards_test(id, recorded_at, client_id, kind, severity, title, lat, lon, photo_path, status)
values ('44444444-4444-4444-8444-444444444444', now(), 'ffffffff-ffff-4fff-8fff-ffffffffffff', 'damage', 'caution', '보도블록 들뜸',
        37.3830, 126.6700, to_char(now(), 'YYYY-MM-DD') || '/44444444-4444-4444-8444-444444444444.jpg', 'pending');
insert into storage.objects(bucket_id, name)
values ('hazard-photos-test', to_char(now(), 'YYYY-MM-DD') || '/44444444-4444-4444-8444-444444444444.jpg');
do $$ begin
  begin
    insert into storage.objects(bucket_id, name) values ('hazard-photos-test', 'any/where.jpg');
    raise exception 'Bad photo path accepted';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.hazards_test(id, recorded_at, client_id, kind, severity, title, lat, lon, photo_path, status)
    values ('55555555-5555-4555-8555-555555555555', now(), 'ffffffff-ffff-4fff-8fff-ffffffffffff', 'other', 'caution', '남의 사진',
            37.3830, 126.6700, to_char(now(), 'YYYY-MM-DD') || '/44444444-4444-4444-8444-444444444444.jpg', 'pending');
    raise exception 'Foreign photo path accepted';
  exception when check_violation then null; end;
  if exists (select 1 from storage.objects where bucket_id = 'hazard-photos-test') then raise exception 'Pending photo readable'; end if;
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select public.review_hazard_test('44444444-4444-4444-8444-444444444444', 'approved');
reset role;
select set_config('request.jwt.claim.sub', '', true);
set local role anon;
do $$ begin
  if not exists (select 1 from storage.objects where bucket_id = 'hazard-photos-test') then raise exception 'Approved photo hidden'; end if;
  begin
    delete from storage.objects where bucket_id = 'hazard-photos-test';
    if exists (select 1 from storage.objects where bucket_id = 'hazard-photos-test') then null; else raise exception 'Photo deleted'; end if;
  exception when insufficient_privilege then null; end;
end $$;
reset role;
-- 7) 막힘: 검수 없이 바로 표시(사진 포함). 60분 안쪽, 반경 5·10m만. '없어졌어요'가 더 많으면 바로 내림
select set_config('request.jwt.claim.sub', '', true);
set local role anon;
insert into public.hazards_test(id, recorded_at, client_id, kind, severity, title, lat, lon, radius_m, starts_at, ends_at, photo_path, status)
values ('66666666-6666-4666-8666-666666666666', now(), 'b0000000-0000-4000-8000-000000000001', 'block', 'blocked', '차량·물건',
        37.3826, 126.6705, 10, now(), now() + interval '60 minutes',
        to_char(now(), 'YYYY-MM-DD') || '/66666666-6666-4666-8666-666666666666.jpg', 'approved');
insert into storage.objects(bucket_id, name)
values ('hazard-photos-test', to_char(now(), 'YYYY-MM-DD') || '/66666666-6666-4666-8666-666666666666.jpg');
do $$ declare r record; begin
  if not exists (select 1 from public.active_hazards_test() where id = '66666666-6666-4666-8666-666666666666') then
    raise exception 'Block not listed immediately'; end if;
  if not exists (select 1 from storage.objects where name like '%/66666666-6666-4666-8666-666666666666.jpg') then
    raise exception 'Block photo hidden'; end if;
  begin  -- 오래 가는 막힘은 안 됨
    insert into public.hazards_test(id, recorded_at, client_id, kind, severity, title, lat, lon, radius_m, ends_at, status)
    values (gen_random_uuid(), now(), 'b0000000-0000-4000-8000-000000000001', 'block', 'blocked', '세 시간', 37.3826, 126.6705, 10, now() + interval '3 hours', 'approved');
    raise exception 'Long block accepted';
  exception when insufficient_privilege then null; end;
  begin  -- 끝나는 시각 없는 막힘은 안 됨
    insert into public.hazards_test(id, recorded_at, client_id, kind, severity, title, lat, lon, radius_m, status)
    values (gen_random_uuid(), now(), 'b0000000-0000-4000-8000-000000000001', 'block', 'blocked', '끝없음', 37.3826, 126.6705, 10, 'approved');
    raise exception 'Open-ended block accepted';
  exception when insufficient_privilege then null; end;
  begin  -- 넓은 막힘은 안 됨
    insert into public.hazards_test(id, recorded_at, client_id, kind, severity, title, lat, lon, radius_m, ends_at, status)
    values (gen_random_uuid(), now(), 'b0000000-0000-4000-8000-000000000001', 'block', 'blocked', '넓음', 37.3826, 126.6705, 30, now() + interval '60 minutes', 'approved');
    raise exception 'Wide block accepted';
  exception when insufficient_privilege then null; end;
  begin  -- 주의 구역 종류로 바로 승인은 여전히 안 됨
    insert into public.hazards_test(id, recorded_at, client_id, kind, severity, title, lat, lon, radius_m, ends_at, status)
    values (gen_random_uuid(), now(), 'b0000000-0000-4000-8000-000000000001', 'construction', 'blocked', '공사 위장', 37.3826, 126.6705, 10, now() + interval '60 minutes', 'approved');
    raise exception 'Non-block instant approval accepted';
  exception when insufficient_privilege then null; end;
  select * into r from public.vote_hazard_test('66666666-6666-4666-8666-666666666666', 'b0000000-0000-4000-8000-000000000002', 'still');
  if r.status <> 'approved' then raise exception 'Block resolved by still vote: %', r; end if;
  select * into r from public.vote_hazard_test('66666666-6666-4666-8666-666666666666', 'b0000000-0000-4000-8000-000000000003', 'gone');
  if r.status <> 'approved' then raise exception 'Block resolved on tie: %', r; end if;
  select * into r from public.vote_hazard_test('66666666-6666-4666-8666-666666666666', 'b0000000-0000-4000-8000-000000000004', 'gone');
  if r.status <> 'resolved' then raise exception 'Block not resolved when gone > still: %', r; end if;
  if exists (select 1 from public.active_hazards_test() where id = '66666666-6666-4666-8666-666666666666') then
    raise exception 'Resolved block still listed'; end if;
end $$;
-- 아무도 반박하지 않으면 '없어졌어요' 한 표로 바로 내린다
insert into public.hazards_test(id, recorded_at, client_id, kind, severity, title, lat, lon, radius_m, ends_at, status)
values ('77777777-7777-4777-8777-777777777777', now(), 'b0000000-0000-4000-8000-000000000005', 'block', 'blocked', '행사·통제',
        37.3826, 126.6705, 5, now() + interval '60 minutes', 'approved');
do $$ declare r record; begin
  select * into r from public.vote_hazard_test('77777777-7777-4777-8777-777777777777', 'b0000000-0000-4000-8000-000000000006', 'gone');
  if r.status <> 'resolved' then raise exception 'Single gone vote did not resolve block: %', r; end if;
end $$;
reset role;

-- 8) 같은 휴대폰은 하루(한국 시간) 20건까지. 어제 기록은 세지 않는다
insert into public.hazards_test(id, created_at, recorded_at, client_id, kind, severity, title, lat, lon, status)
select gen_random_uuid(), (date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul') + interval '1 second', now(), 'c0000000-0000-4000-8000-000000000001', 'damage', 'caution', '오늘 ' || i, 37.3823, 126.6710, 'pending'
from generate_series(1, 20) i;
insert into public.hazards_test(id, created_at, recorded_at, client_id, kind, severity, title, lat, lon, status)
select gen_random_uuid(), (date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul') - interval '2 hours', now(), 'c0000000-0000-4000-8000-000000000002', 'damage', 'caution', '어제 ' || i, 37.3823, 126.6710, 'pending'
from generate_series(1, 20) i;
set local role anon;
do $$ begin
  begin
    insert into public.hazards_test(id, recorded_at, client_id, kind, severity, title, lat, lon, status)
    values (gen_random_uuid(), now(), 'c0000000-0000-4000-8000-000000000001', 'damage', 'caution', '스물한 번째', 37.3823, 126.6710, 'pending');
    raise exception 'Daily limit not applied';
  exception when raise_exception then
    if sqlerrm not like '%하루 20건%' then raise exception 'Wrong limit: %', sqlerrm; end if;
  end;
  insert into public.hazards_test(id, recorded_at, client_id, kind, severity, title, lat, lon, status)
  values (gen_random_uuid(), now(), 'c0000000-0000-4000-8000-000000000002', 'damage', 'caution', '어제 20건 뒤 오늘 첫 건', 37.3823, 126.6710, 'pending');
end $$;
reset role;
rollback;
\echo PASS: pending hidden, forged approval/outside campus/direct update blocked, private columns and votes hidden, client rate limit, reviewer-only approval, crowd resolve after 3 gone votes, reviewer restore, photo path/visibility, instant 60-min block with photo, long/open/wide/non-block instant denied, block resolve when gone > still, 20/day per phone (yesterday not counted)
