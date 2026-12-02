-- 시험용 전용: 운영 entrances / entrance-photos / 관측 / 경로 데이터는 변경하지 않습니다.
-- Supabase SQL Editor에서 실행. 시험 테이블·검수자 명단·사진 버킷은 모두 별도 이름입니다.
-- 반복 실행 가능. 기존 시험 기록의 status는 보존합니다.
-- 요청 제한: 같은 휴대폰(client_id) 하루(한국 시간) 30건, 전체 1분 30건, 검수 대기 300건.
-- 이전 버전을 실행한 DB도 다시 실행하면 client_id 열과 요청 제한이 추가됩니다.
begin;

create table if not exists public.entrances_test (
    id               uuid primary key,             -- 웹앱이 만든 ID. 재전송해도 한 번만 저장된다
    created_at       timestamptz not null default now(),
    recorded_at      timestamptz not null,         -- 휴대폰에서 저장 버튼을 누른 시각
    recorder         text,

    building_id      text,                         -- web/entrance/buildings.json의 id (목록 밖이면 null)
    building_name    text not null,
    entrance_name    text,

    -- 사용자가 조정한 실제 문 위치
    pin_lat          double precision not null check (pin_lat between -90 and 90),
    pin_lon          double precision not null check (pin_lon between -180 and 180),
    -- 조정 전 GPS 원래 위치 (없을 수 있음)
    gps_lat          double precision,
    gps_lon          double precision,
    gps_accuracy_m   double precision check (gps_accuracy_m is null or gps_accuracy_m >= 0),
    gps_time         timestamptz,
    pin_moved_m      double precision,             -- GPS 위치에서 핀을 옮긴 거리

    -- 상태: yes / no / unknown
    stairs           text not null default 'unknown' check (stairs in ('yes', 'no', 'unknown')),
    stairs_count     integer check (stairs_count is null or stairs_count >= 0),
    ramp             text not null default 'unknown' check (ramp in ('yes', 'no', 'unknown')),
    threshold        text not null default 'unknown' check (threshold in ('yes', 'no', 'unknown')),
    threshold_cm     double precision check (threshold_cm is null or threshold_cm >= 0),
    door_type        text not null default 'unknown'
                     check (door_type in ('automatic', 'button', 'push', 'pull', 'revolving', 'open', 'unknown')),

    opening_hours    text,                         -- 자유 메모. 확정 일정은 data/campus/schedule.json
    note             text,
    photo_path       text,                         -- Storage 버킷 entrance-photos 안 경로
    client           text                          -- 브라우저 정보 (문제 추적용)
);

alter table public.entrances_test enable row level security;

grant select, insert on public.entrances_test to anon, authenticated;
grant select, insert, update, delete on public.entrances_test to service_role;

drop policy if exists "entrances read test" on public.entrances_test;
create policy "entrances read test" on public.entrances_test
    for select to anon, authenticated using (true);

drop policy if exists "entrances insert test" on public.entrances_test;
create policy "entrances insert test" on public.entrances_test
    for insert to anon, authenticated with check (true);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('entrance-photos-test', 'entrance-photos-test', true, 5242880, array['image/jpeg'])
on conflict (id) do nothing;

drop policy if exists "entrance photos insert test" on storage.objects;
create policy "entrance photos insert test" on storage.objects
    for insert to anon, authenticated with check (bucket_id = 'entrance-photos-test');

drop policy if exists "entrance photos read test" on storage.objects;
create policy "entrance photos read test" on storage.objects
    for select to anon, authenticated using (bucket_id = 'entrance-photos-test');

alter table public.entrances_test
  add column if not exists status text not null default 'pending',
  add column if not exists reviewed_at timestamptz,
  add column if not exists reviewed_by uuid references auth.users(id),
  add column if not exists review_note text;

-- 휴대폰마다 무작위 ID. 요청 제한에만 쓰고 공개 조회 열에는 넣지 않는다 (이전 기록은 비어 있음)
alter table public.entrances_test add column if not exists client_id uuid;
create index if not exists entrances_test_client_created_idx
  on public.entrances_test(client_id, created_at desc);

alter table public.entrances_test drop constraint if exists entrances_status_check;
alter table public.entrances_test add constraint entrances_status_check
  check (status in ('pending', 'approved', 'rejected'));
create index if not exists entrances_test_status_created_idx
  on public.entrances_test(status, created_at desc);

create table if not exists public.entrance_reviewers_test (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.entrance_reviewers_test enable row level security;
revoke all on public.entrance_reviewers_test from anon, authenticated;

create or replace function public.is_entrance_reviewer_test()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.entrance_reviewers_test where user_id = auth.uid());
$$;
revoke all on function public.is_entrance_reviewer_test() from public;
grant execute on function public.is_entrance_reviewer_test() to anon, authenticated;

alter table public.entrances_test enable row level security;
drop policy if exists "entrances read test" on public.entrances_test;
drop policy if exists "entrances insert test" on public.entrances_test;
drop policy if exists "entrances moderated read test" on public.entrances_test;
drop policy if exists "entrances pending insert test" on public.entrances_test;
do $$ begin
  if exists (select 1 from pg_policies where schemaname='public' and tablename='entrances_test') then
    raise exception 'entrances에 알려지지 않은 정책이 있습니다. 검토 후 다시 실행하세요.';
  end if;
end $$;

revoke all on public.entrances_test from anon, authenticated;
grant select (id, created_at, recorded_at, building_id, building_name, entrance_name,
  pin_lat, pin_lon, stairs, stairs_count, ramp, threshold, threshold_cm,
  door_type, opening_hours, note, photo_path, status)
  on public.entrances_test to anon, authenticated;
grant insert (id, recorded_at, recorder, building_id, building_name, entrance_name,
  pin_lat, pin_lon, gps_lat, gps_lon, gps_accuracy_m, gps_time, pin_moved_m,
  stairs, stairs_count, ramp, threshold, threshold_cm, door_type, opening_hours,
  note, photo_path, client, client_id, status)
  on public.entrances_test to anon, authenticated;

create policy "entrances moderated read test" on public.entrances_test
  for select to anon, authenticated
  using (status = 'approved' or public.is_entrance_reviewer_test());
create policy "entrances pending insert test" on public.entrances_test
  for insert to anon, authenticated
  with check (status = 'pending' and reviewed_at is null and reviewed_by is null and review_note is null
              and client_id is not null);

create or replace function public.review_entrance_test(p_id uuid, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path = ''
as $$ begin
  if not public.is_entrance_reviewer_test() then raise exception 'Reviewer required' using errcode='42501'; end if;
  if p_status is null or p_status not in ('approved','rejected') then raise exception 'Invalid review status'; end if;
  update public.entrances_test set status=p_status, reviewed_at=now(), reviewed_by=auth.uid(), review_note=p_note
    where id=p_id and status='pending';
  if not found then raise exception 'Pending entrance not found'; end if;
end $$;
revoke all on function public.review_entrance_test(uuid,text,text) from public;
grant execute on function public.review_entrance_test(uuid,text,text) to authenticated;

-- ───────── 요청 제한: 같은 휴대폰 하루(한국 시간) 30건, 전체 1분 30건, 검수 대기 300건
-- 공개 키 제보는 정책상 client_id가 반드시 있다. 관리자가 SQL로 넣는 기록(client_id 없음)은 세지 않는다.
create or replace function public.entrances_test_rate_limit()
returns trigger language plpgsql security definer set search_path = ''
as $$ begin
  if new.client_id is null then return new; end if;
  if (select count(*) from public.entrances_test e
      where e.client_id = new.client_id
        and e.created_at >= (date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul')) >= 30 then
    raise exception '이 휴대폰으로는 하루 30건까지 제보할 수 있습니다. 내일 다시 보내 주세요'
      using errcode = 'P0001', hint = 'daily_limit_client';
  end if;
  if (select count(*) from public.entrances_test e where e.created_at > now() - interval '1 minute') >= 30 then
    raise exception '제보가 많습니다. 잠시 뒤 다시 시도하세요' using errcode = 'P0001', hint = 'rate_limited_global';
  end if;
  if (select count(*) from public.entrances_test e where e.status = 'pending') >= 300 then
    raise exception '검수 대기 제보가 많아 잠시 받지 않습니다' using errcode = 'P0001', hint = 'queue_full';
  end if;
  return new;
end $$;
revoke all on function public.entrances_test_rate_limit() from public;
drop trigger if exists entrances_test_rate_limit on public.entrances_test;
create trigger entrances_test_rate_limit before insert on public.entrances_test
  for each row execute function public.entrances_test_rate_limit();

update storage.buckets set public=false, file_size_limit=5242880, allowed_mime_types=array['image/jpeg']
  where id='entrance-photos-test';
drop policy if exists "entrance photos insert test" on storage.objects;
drop policy if exists "entrance photos read test" on storage.objects;
drop policy if exists "entrance photos moderated read test" on storage.objects;
create policy "entrance photos insert test" on storage.objects
  for insert to anon, authenticated with check (
    bucket_id='entrance-photos-test' and lower(storage.extension(name))='jpg'
  );
create policy "entrance photos moderated read test" on storage.objects
  for select to anon, authenticated using (
    bucket_id='entrance-photos-test' and (
      public.is_entrance_reviewer_test() or exists (
        select 1 from public.entrances_test e where e.status='approved' and e.photo_path=name
      )
    )
  );
-- 다른 버킷의 광범위한 허용 정책이 있어도 시험 사진은 보호합니다.
drop policy if exists "entrance test read guard" on storage.objects;
create policy "entrance test read guard" on storage.objects as restrictive
for select to anon, authenticated using (
 bucket_id <> 'entrance-photos-test' or public.is_entrance_reviewer_test() or exists (
 select 1 from public.entrances_test e where e.status='approved' and e.photo_path=name));
drop policy if exists "entrance test update guard" on storage.objects;
create policy "entrance test update guard" on storage.objects as restrictive
for update to anon, authenticated using (bucket_id <> 'entrance-photos-test')
with check (bucket_id <> 'entrance-photos-test');
drop policy if exists "entrance test delete guard" on storage.objects;
create policy "entrance test delete guard" on storage.objects as restrictive
for delete to anon, authenticated using (bucket_id <> 'entrance-photos-test');
drop policy if exists "entrance test insert guard" on storage.objects;
create policy "entrance test insert guard" on storage.objects as restrictive
for insert to anon, authenticated with check (
 bucket_id <> 'entrance-photos-test' or name ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}/[0-9a-f-]{36}\.jpg$');
-- 다른 출입구의 사진 경로를 자신의 기록으로 제출하지 못하게 제한합니다.
alter table public.entrances_test drop constraint if exists entrance_test_photo_matches_id;
alter table public.entrances_test add constraint entrance_test_photo_matches_id
check (photo_path is null or photo_path ~ ('^[0-9]{4}-[0-9]{2}-[0-9]{2}/' || id::text || '\.jpg$'));
notify pgrst, 'reload schema';
commit;
