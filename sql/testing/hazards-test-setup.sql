-- 제보(막힘 + 주의 구역: 공사·통제, 노면 파손, 턱·급경사, 사고 등) 크라우드소싱 시험용.
-- 운영 entrances / nav_reports / 관측 / 경로 데이터는 변경하지 않습니다.
-- Supabase SQL Editor에서 실행. 먼저 sql/testing/entrances-test-setup.sql을 실행해야 합니다
-- (검수자 명단 entrance_reviewers_test와 is_entrance_reviewer_test()를 같이 씁니다).
-- 반복 실행 가능. 기존 시험 기록과 상태는 보존합니다.
--
-- 흐름: 주의 구역 = 누구나 제보(대기) → 검수자가 승인 → 지도에 표시 → 이용자가 '아직 있어요/없어졌어요'로 확인
--       → 서로 다른 휴대폰 3대 이상이 '없어졌어요'이고 '아직 있어요'의 2배를 넘으면 자동으로 내림(해소).
--       막힘 = 검수 없이 바로 표시(사진 포함), 60분 뒤 저절로 끝남. '없어졌어요'가 '아직 있어요'보다 많아지면 바로 내림.
-- 이전 버전을 이미 실행했어도 이 파일을 다시 실행하면 막힘 종류와 정책이 추가됩니다.
begin;

do $$ begin
  if to_regprocedure('public.is_entrance_reviewer_test()') is null then
    raise exception '먼저 sql/testing/entrances-test-setup.sql을 실행하세요 (검수자 명단을 같이 씁니다).';
  end if;
end $$;

create table if not exists public.hazards_test (
    id              uuid primary key,                 -- 웹앱이 만든 ID. 재전송해도 한 번만 저장된다
    created_at      timestamptz not null default now(),
    recorded_at     timestamptz not null,             -- 휴대폰에서 제보를 누른 시각
    client_id       uuid not null,                    -- 휴대폰마다 무작위 ID. 요청 제한용, 공개하지 않음

    kind            text not null,
    severity        text not null check (severity in ('caution', 'blocked')),   -- 주의 / 휠체어 통행 불가
    title           text not null check (char_length(btrim(title)) between 2 and 60),
    note            text check (note is null or char_length(note) <= 300),

    -- 지도에서 맞춘 위치와 반경. 국제캠퍼스 주변만 받는다
    lat             double precision not null check (lat between 37.374 and 37.392),
    lon             double precision not null check (lon between 126.660 and 126.682),
    radius_m        integer not null default 10 check (radius_m in (5, 10, 20, 30)),
    gps_lat         double precision,
    gps_lon         double precision,
    gps_accuracy_m  double precision check (gps_accuracy_m is null or gps_accuracy_m >= 0),

    starts_at       timestamptz not null default now(),
    ends_at         timestamptz,                      -- 비우면 고칠 때까지
    photo_path      text,
    client          text check (client is null or char_length(client) <= 200),   -- 브라우저 정보, 공개하지 않음

    status          text not null default 'pending',
    reviewed_at     timestamptz,
    reviewed_by     uuid references auth.users(id),
    review_note     text
);

alter table public.hazards_test drop constraint if exists hazards_test_kind_check;
alter table public.hazards_test add constraint hazards_test_kind_check
  check (kind in ('block', 'construction', 'damage', 'step', 'slope', 'accident', 'other'));
alter table public.hazards_test drop constraint if exists hazards_test_status_check;
alter table public.hazards_test add constraint hazards_test_status_check
  check (status in ('pending', 'approved', 'rejected', 'resolved'));
alter table public.hazards_test drop constraint if exists hazards_test_period_check;
alter table public.hazards_test add constraint hazards_test_period_check
  check (ends_at is null or ends_at > starts_at);
-- 다른 제보의 사진 경로를 자신의 기록으로 제출하지 못하게 제한합니다.
alter table public.hazards_test drop constraint if exists hazards_test_photo_matches_id;
alter table public.hazards_test add constraint hazards_test_photo_matches_id
  check (photo_path is null or photo_path ~ ('^[0-9]{4}-[0-9]{2}-[0-9]{2}/' || id::text || '\.jpg$'));
create index if not exists hazards_test_status_created_idx on public.hazards_test(status, created_at desc);
create index if not exists hazards_test_client_created_idx on public.hazards_test(client_id, created_at desc);

-- ───────── 권한: 공개 키는 주의 구역을 '대기'로만, 막힘은 60분짜리로 바로 넣는다. '승인'된 공개 열만 읽는다
alter table public.hazards_test enable row level security;
drop policy if exists "hazards moderated read test" on public.hazards_test;
drop policy if exists "hazards pending insert test" on public.hazards_test;
do $$ begin
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'hazards_test') then
    raise exception 'hazards_test에 알려지지 않은 정책이 있습니다. 검토 후 다시 실행하세요.';
  end if;
end $$;

revoke all on public.hazards_test from anon, authenticated;
grant select (id, created_at, kind, severity, title, note, lat, lon, radius_m, starts_at, ends_at, photo_path, status)
  on public.hazards_test to anon, authenticated;
grant insert (id, recorded_at, client_id, kind, severity, title, note, lat, lon, radius_m,
  gps_lat, gps_lon, gps_accuracy_m, starts_at, ends_at, photo_path, client, status)
  on public.hazards_test to anon, authenticated;
grant select, insert, update, delete on public.hazards_test to service_role;

create policy "hazards moderated read test" on public.hazards_test
  for select to anon, authenticated
  using (status = 'approved' or public.is_entrance_reviewer_test());
create policy "hazards pending insert test" on public.hazards_test
  for insert to anon, authenticated
  with check (
    reviewed_at is null and reviewed_by is null and review_note is null
    and recorded_at between now() - interval '7 days' and now() + interval '10 minutes'
    and starts_at > now() - interval '30 days'
    and (
      -- 주의 구역: 검수 대기로만
      (kind <> 'block' and status = 'pending' and (ends_at is null or ends_at < now() + interval '180 days'))
      -- 막힘: 바로 표시. 반경 5·10m, 끝나는 시각은 지금부터 65분 안
      or (kind = 'block' and status = 'approved' and severity = 'blocked' and radius_m in (5, 10)
          and ends_at is not null and ends_at <= now() + interval '65 minutes')));

-- ───────── 요청 제한: 같은 휴대폰 하루(한국 시간) 20건·1시간 5건, 전체 1분 30건, 검수 대기 300건 (막힘 포함)
create or replace function public.hazards_test_rate_limit()
returns trigger language plpgsql security definer set search_path = ''
as $$ begin
  if (select count(*) from public.hazards_test h
      where h.client_id = new.client_id
        and h.created_at >= (date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul')) >= 20 then
    raise exception '이 휴대폰으로는 하루 20건까지 제보할 수 있습니다. 내일 다시 보내 주세요'
      using errcode = 'P0001', hint = 'daily_limit_client';
  end if;
  if (select count(*) from public.hazards_test h
      where h.client_id = new.client_id and h.created_at > now() - interval '1 hour') >= 5 then
    raise exception '한 시간에 5건까지 제보할 수 있습니다' using errcode = 'P0001', hint = 'rate_limited_client';
  end if;
  if (select count(*) from public.hazards_test h where h.created_at > now() - interval '1 minute') >= 30 then
    raise exception '제보가 많습니다. 잠시 뒤 다시 시도하세요' using errcode = 'P0001', hint = 'rate_limited_global';
  end if;
  if (select count(*) from public.hazards_test h where h.status = 'pending') >= 300 then
    raise exception '검수 대기 제보가 많아 잠시 받지 않습니다' using errcode = 'P0001', hint = 'queue_full';
  end if;
  return new;
end $$;
revoke all on function public.hazards_test_rate_limit() from public;
drop trigger if exists hazards_test_rate_limit on public.hazards_test;
create trigger hazards_test_rate_limit before insert on public.hazards_test
  for each row execute function public.hazards_test_rate_limit();

-- ───────── 지도에 보여 줄 목록: 승인되고 끝나지 않은 구역 + 이용자 확인 수
create table if not exists public.hazard_votes_test (
    hazard_id   uuid not null references public.hazards_test(id) on delete cascade,
    client_id   uuid not null,
    vote        text not null check (vote in ('still', 'gone')),
    created_at  timestamptz not null default now(),
    primary key (hazard_id, client_id)
);
create index if not exists hazard_votes_test_client_idx on public.hazard_votes_test(client_id, created_at desc);
alter table public.hazard_votes_test enable row level security;
revoke all on public.hazard_votes_test from anon, authenticated;   -- 직접 접근 없음. 아래 함수로만

create or replace function public.active_hazards_test()
returns table (id uuid, created_at timestamptz, kind text, severity text, title text, note text,
               lat double precision, lon double precision, radius_m integer,
               starts_at timestamptz, ends_at timestamptz, photo_path text, still integer, gone integer)
language sql stable security definer set search_path = ''
as $$
  select h.id, h.created_at, h.kind, h.severity, h.title, h.note, h.lat, h.lon, h.radius_m,
         h.starts_at, h.ends_at, h.photo_path,
         (select count(*) from public.hazard_votes_test v
           where v.hazard_id = h.id and v.vote = 'still' and v.created_at > now() - interval '30 days')::integer,
         (select count(*) from public.hazard_votes_test v
           where v.hazard_id = h.id and v.vote = 'gone' and v.created_at > now() - interval '30 days')::integer
  from public.hazards_test h
  where h.status = 'approved' and (h.ends_at is null or h.ends_at > now())
  order by h.created_at desc
  limit 500;
$$;
revoke all on function public.active_hazards_test() from public;
grant execute on function public.active_hazards_test() to anon, authenticated;

-- 이용자 확인. 한 휴대폰은 구역마다 한 표(바꿀 수 있음), 1시간 30표까지.
create or replace function public.vote_hazard_test(p_id uuid, p_client uuid, p_vote text)
returns table (still integer, gone integer, status text)
language plpgsql security definer set search_path = ''
as $$
declare s integer; g integer; st text; k text;
begin
  if p_client is null or p_vote is null or p_vote not in ('still', 'gone') then
    raise exception 'Invalid vote' using errcode = '22023';
  end if;
  select h.kind into k from public.hazards_test h
    where h.id = p_id and h.status = 'approved' and (h.ends_at is null or h.ends_at > now());
  if not found then raise exception 'Active hazard not found' using errcode = 'P0002'; end if;
  if (select count(*) from public.hazard_votes_test v
      where v.client_id = p_client and v.created_at > now() - interval '1 hour') >= 30 then
    raise exception '확인은 한 시간에 30번까지 할 수 있습니다' using errcode = 'P0001', hint = 'rate_limited_vote';
  end if;
  insert into public.hazard_votes_test (hazard_id, client_id, vote) values (p_id, p_client, p_vote)
    on conflict (hazard_id, client_id) do update set vote = excluded.vote, created_at = now();
  select count(*) filter (where v.vote = 'still'), count(*) filter (where v.vote = 'gone') into s, g
    from public.hazard_votes_test v where v.hazard_id = p_id and v.created_at > now() - interval '30 days';
  -- 주의 구역: 3표 이상이고 '아직 있어요'의 2배 초과. 막힘: '없어졌어요'가 더 많으면 바로
  if (g >= 3 and g > 2 * s) or (k = 'block' and g >= 1 and g > s) then
    update public.hazards_test h
      set status = 'resolved',
          review_note = concat_ws(' / ', h.review_note, '이용자 확인으로 해소 ' || to_char(now(), 'YYYY-MM-DD'))
      where h.id = p_id and h.status = 'approved';
  end if;
  select h.status into st from public.hazards_test h where h.id = p_id;
  return query select s, g, st;
end $$;
revoke all on function public.vote_hazard_test(uuid, uuid, text) from public;
grant execute on function public.vote_hazard_test(uuid, uuid, text) to anon, authenticated;

-- 검수: 승인 / 반려 / 해소. 해소된 구역을 다시 승인으로 되돌릴 수도 있다.
create or replace function public.review_hazard_test(p_id uuid, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path = ''
as $$ begin
  if not public.is_entrance_reviewer_test() then raise exception 'Reviewer required' using errcode = '42501'; end if;
  if p_status is null or p_status not in ('approved', 'rejected', 'resolved') then raise exception 'Invalid review status'; end if;
  update public.hazards_test
    set status = p_status, reviewed_at = now(), reviewed_by = auth.uid(), review_note = coalesce(p_note, review_note)
    where id = p_id;
  if not found then raise exception 'Hazard not found'; end if;
end $$;
revoke all on function public.review_hazard_test(uuid, text, text) from public;
grant execute on function public.review_hazard_test(uuid, text, text) to authenticated;

-- ───────── 사진: 비공개 버킷. 승인된 구역(막힘은 바로)의 사진만 공개 키로 인증 조회
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('hazard-photos-test', 'hazard-photos-test', false, 5242880, array['image/jpeg'])
on conflict (id) do nothing;
update storage.buckets set public = false, file_size_limit = 5242880, allowed_mime_types = array['image/jpeg']
  where id = 'hazard-photos-test';

drop policy if exists "hazard photos insert test" on storage.objects;
drop policy if exists "hazard photos moderated read test" on storage.objects;
create policy "hazard photos insert test" on storage.objects
  for insert to anon, authenticated with check (
    bucket_id = 'hazard-photos-test' and lower(storage.extension(name)) = 'jpg');
create policy "hazard photos moderated read test" on storage.objects
  for select to anon, authenticated using (
    bucket_id = 'hazard-photos-test' and (
      public.is_entrance_reviewer_test() or exists (
        select 1 from public.hazards_test h where h.status = 'approved' and h.photo_path = name)));
-- 다른 버킷의 넓은 허용 정책이 있어도 시험 사진은 보호합니다.
drop policy if exists "hazard test read guard" on storage.objects;
create policy "hazard test read guard" on storage.objects as restrictive
  for select to anon, authenticated using (
    bucket_id <> 'hazard-photos-test' or public.is_entrance_reviewer_test() or exists (
      select 1 from public.hazards_test h where h.status = 'approved' and h.photo_path = name));
drop policy if exists "hazard test update guard" on storage.objects;
create policy "hazard test update guard" on storage.objects as restrictive
  for update to anon, authenticated using (bucket_id <> 'hazard-photos-test')
  with check (bucket_id <> 'hazard-photos-test');
drop policy if exists "hazard test delete guard" on storage.objects;
create policy "hazard test delete guard" on storage.objects as restrictive
  for delete to anon, authenticated using (bucket_id <> 'hazard-photos-test');
drop policy if exists "hazard test insert guard" on storage.objects;
create policy "hazard test insert guard" on storage.objects as restrictive
  for insert to anon, authenticated with check (
    bucket_id <> 'hazard-photos-test' or name ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}/[0-9a-f-]{36}\.jpg$');

notify pgrst, 'reload schema';
commit;
