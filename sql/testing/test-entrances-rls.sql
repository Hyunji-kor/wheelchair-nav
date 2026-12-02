-- 로컬 전용. 모든 시험 데이터는 마지막에 rollback합니다.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
insert into public.entrance_reviewers_test(user_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
set local role anon;
insert into public.entrances_test(id,recorded_at,building_name,pin_lat,pin_lon,status,client_id)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',now(),'RLS 시험',37.38,126.67,'pending','dddddddd-dddd-4ddd-8ddd-dddddddddddd');
do $$ begin
 begin
 insert into public.entrances_test(id,recorded_at,building_name,pin_lat,pin_lon,status,client_id)
 values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',now(),'retry',37.38,126.67,'pending','dddddddd-dddd-4ddd-8ddd-dddddddddddd');
 raise exception 'Duplicate was accepted';
 exception when unique_violation then null; end;
end $$;
do $$ begin
 if exists(select id from public.entrances_test where id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') then raise exception 'Pending row leaked'; end if;
 begin
 insert into public.entrances_test(id,recorded_at,building_name,pin_lat,pin_lon,status,client_id)
 values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc',now(),'forged',37.38,126.67,'approved','dddddddd-dddd-4ddd-8ddd-dddddddddddd');
 raise exception 'Forged approval accepted';
 exception when insufficient_privilege then null; end;
 begin
 update public.entrances_test set status='approved';
 raise exception 'Direct update accepted';
 exception when insufficient_privilege then null; end;
 begin
 perform recorder from public.entrances_test;
 raise exception 'Recorder exposed';
 exception when insufficient_privilege then null; end;
 begin
 insert into public.entrance_reviewers_test values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
 raise exception 'Reviewer self-appointment accepted';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','cccccccc-cccc-4ccc-8ccc-cccccccccccc',true);
do $$ begin
 begin
 perform public.review_entrance_test('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','approved');
 raise exception 'Unauthorized review accepted';
 exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
select public.review_entrance_test('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','approved');
reset role;
set local role anon;
do $$ begin
 if not exists(select id from public.entrances_test where id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' and status='approved') then raise exception 'Approved row hidden'; end if;
end $$;
reset role;
-- 요청 제한: 휴대폰 ID 없는 제보 거부, 휴대폰 ID 비공개, 같은 휴대폰 하루 30건, 어제 기록은 세지 않음, 전체 1분 30건, 대기 300건
set local role anon;
do $$ begin
 begin
 insert into public.entrances_test(id,recorded_at,building_name,pin_lat,pin_lon,status)
 values (gen_random_uuid(),now(),'no client',37.38,126.67,'pending');
 raise exception 'Missing client_id accepted';
 exception when insufficient_privilege then null; end;
 begin
 perform client_id from public.entrances_test;
 raise exception 'client_id exposed';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
insert into public.entrances_test(id,created_at,recorded_at,building_name,pin_lat,pin_lon,status,client_id)
select gen_random_uuid(),(date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul') + interval '1 second',now(),'오늘 '||i,37.38,126.67,'pending','eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
from generate_series(1,30) i;
insert into public.entrances_test(id,created_at,recorded_at,building_name,pin_lat,pin_lon,status,client_id)
select gen_random_uuid(),(date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul') - interval '2 hours',now(),'어제 '||i,37.38,126.67,'pending','ffffffff-ffff-4fff-8fff-ffffffffffff'
from generate_series(1,30) i;
set local role anon;
do $$ begin
 begin
 insert into public.entrances_test(id,recorded_at,building_name,pin_lat,pin_lon,status,client_id)
 values (gen_random_uuid(),now(),'31번째',37.38,126.67,'pending','eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee');
 raise exception 'Daily limit not applied';
 exception when raise_exception then
 if sqlerrm not like '%하루 30건%' then raise exception 'Wrong limit: %', sqlerrm; end if;
 end;
 insert into public.entrances_test(id,recorded_at,building_name,pin_lat,pin_lon,status,client_id)
 values (gen_random_uuid(),now(),'어제 30건 뒤 오늘 첫 건',37.38,126.67,'pending','ffffffff-ffff-4fff-8fff-ffffffffffff');
end $$;
reset role;
-- 관리자가 SQL로 넣은 기록(client_id 없음)은 제한 없이 들어간다
insert into public.entrances_test(id,recorded_at,building_name,pin_lat,pin_lon,status)
select gen_random_uuid(),now(),'관리자 '||i,37.38,126.67,'approved' from generate_series(1,40) i;
set local role anon;
do $$ begin
 begin
 insert into public.entrances_test(id,recorded_at,building_name,pin_lat,pin_lon,status,client_id)
 values (gen_random_uuid(),now(),'1분 한도',37.38,126.67,'pending','12121212-1212-4121-8121-121212121212');
 raise exception 'Global limit not applied';
 exception when raise_exception then
 if sqlerrm not like '%제보가 많습니다%' then raise exception 'Wrong limit: %', sqlerrm; end if;
 end;
end $$;
reset role;
delete from public.entrances_test where created_at > now() - interval '1 minute';
insert into public.entrances_test(id,created_at,recorded_at,building_name,pin_lat,pin_lon,status)
select gen_random_uuid(),now() - interval '10 minutes',now(),'대기 '||i,37.38,126.67,'pending' from generate_series(1,300) i;
set local role anon;
do $$ begin
 begin
 insert into public.entrances_test(id,recorded_at,building_name,pin_lat,pin_lon,status,client_id)
 values (gen_random_uuid(),now(),'대기 가득',37.38,126.67,'pending','13131313-1313-4131-8131-131313131313');
 raise exception 'Queue limit not applied';
 exception when raise_exception then
 if sqlerrm not like '%검수 대기%' then raise exception 'Wrong limit: %', sqlerrm; end if;
 end;
end $$;
reset role;
rollback;
\echo PASS: pending hidden, approval forgery blocked, direct update blocked, private columns hidden, reviewer escalation blocked, authorized approval visible, client ID required and hidden, 30/day per phone, yesterday not counted, 30/min overall, 300 pending cap
