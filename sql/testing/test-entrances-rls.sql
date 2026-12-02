-- 로컬 전용. 모든 시험 데이터는 마지막에 rollback합니다.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
insert into public.entrance_reviewers_test(user_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
set local role anon;
insert into public.entrances_test(id,recorded_at,building_name,pin_lat,pin_lon,status)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',now(),'RLS 시험',37.38,126.67,'pending');
do $$ begin
 begin
 insert into public.entrances_test(id,recorded_at,building_name,pin_lat,pin_lon,status)
 values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',now(),'retry',37.38,126.67,'pending');
 raise exception 'Duplicate was accepted';
 exception when unique_violation then null; end;
end $$;
do $$ begin
 if exists(select id from public.entrances_test where id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') then raise exception 'Pending row leaked'; end if;
 begin
 insert into public.entrances_test(id,recorded_at,building_name,pin_lat,pin_lon,status)
 values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc',now(),'forged',37.38,126.67,'approved');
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
rollback;
\echo PASS: pending hidden, approval forgery blocked, direct update blocked, private columns hidden, reviewer escalation blocked, authorized approval visible
