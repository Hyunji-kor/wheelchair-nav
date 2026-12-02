-- 검토용 초안. 운영 DB에는 아직 실행하지 않는다.
-- 전제: 기존 public.entrances / entrance-photos 존재.
-- 실행 전에 docs/entrance-rollout.md의 호환성 점검과 별도 시험 DB 검증 필요.
-- 기존 기록은 자동 승인하지 않는다. 검증된 기존 ID만 별도로 승인한다.
begin;

alter table public.entrances
  add column if not exists status text not null default 'pending',
  add column if not exists reviewed_at timestamptz,
  add column if not exists reviewed_by uuid references auth.users(id),
  add column if not exists review_note text;

alter table public.entrances drop constraint if exists entrances_status_check;
alter table public.entrances add constraint entrances_status_check
  check (status in ('pending', 'approved', 'rejected'));
create index if not exists entrances_status_created_idx
  on public.entrances(status, created_at desc);

-- 검수 권한은 관리자가 이 표에 직접 추가한다. 가입/로그인만으로는 검수자가 되지 않는다.
create table if not exists public.entrance_reviewers (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.entrance_reviewers enable row level security;
revoke all on public.entrance_reviewers from anon, authenticated;

create or replace function public.is_entrance_reviewer()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.entrance_reviewers where user_id = auth.uid());
$$;
revoke all on function public.is_entrance_reviewer() from public;
grant execute on function public.is_entrance_reviewer() to anon, authenticated;

alter table public.entrances enable row level security;
-- 기존 USING(true) 정책을 반드시 제거. 다른 permissive 정책이 있으면 사전 점검에서 중단한다.
drop policy if exists "entrances read" on public.entrances;
drop policy if exists "entrances insert" on public.entrances;
drop policy if exists "entrances moderated read" on public.entrances;
drop policy if exists "entrances pending insert" on public.entrances;
do $$ begin
  if exists (select 1 from pg_policies where schemaname='public' and tablename='entrances') then
    raise exception 'entrances에 알려지지 않은 정책이 있습니다. 검토 후 다시 실행하세요.';
  end if;
end $$;

revoke all on public.entrances from anon, authenticated;
-- 공개 조회에서 등록자/원본 GPS/기기 정보/검수 메모는 제외한다.
grant select (id, created_at, recorded_at, building_id, building_name, entrance_name,
  pin_lat, pin_lon, stairs, stairs_count, ramp, threshold, threshold_cm,
  door_type, opening_hours, note, photo_path, status)
  on public.entrances to anon, authenticated;
grant insert (id, recorded_at, recorder, building_id, building_name, entrance_name,
  pin_lat, pin_lon, gps_lat, gps_lon, gps_accuracy_m, gps_time, pin_moved_m,
  stairs, stairs_count, ramp, threshold, threshold_cm, door_type, opening_hours,
  note, photo_path, client, status)
  on public.entrances to anon, authenticated;

create policy "entrances moderated read" on public.entrances
  for select to anon, authenticated
  using (status = 'approved' or public.is_entrance_reviewer());
create policy "entrances pending insert" on public.entrances
  for insert to anon, authenticated
  with check (status = 'pending' and reviewed_at is null and reviewed_by is null and review_note is null);

-- 승인/반려는 검수 RPC만 허용. 공개 키나 일반 로그인 사용자는 변경할 수 없다.
create or replace function public.review_entrance(p_id uuid, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path = ''
as $$ begin
  if not public.is_entrance_reviewer() then raise exception 'Reviewer required' using errcode='42501'; end if;
  if p_status not in ('approved','rejected') then raise exception 'Invalid review status'; end if;
  update public.entrances set status=p_status, reviewed_at=now(), reviewed_by=auth.uid(), review_note=p_note
    where id=p_id and status='pending';
  if not found then raise exception 'Pending entrance not found'; end if;
end $$;
revoke all on function public.review_entrance(uuid,text,text) from public;
grant execute on function public.review_entrance(uuid,text,text) to authenticated;

-- public 버킷은 URL만 알면 검수 전 사진도 읽힌다. 비공개 버킷과 행별 조회 정책을 함께 적용한다.
-- 기존 /object/public/... URL은 더 이상 동작하지 않는다. 클라이언트 수정 후 적용한다.
update storage.buckets set public=false, file_size_limit=5242880, allowed_mime_types=array['image/jpeg']
  where id='entrance-photos';
drop policy if exists "entrance photos insert" on storage.objects;
drop policy if exists "entrance photos read" on storage.objects;
drop policy if exists "entrance photos moderated read" on storage.objects;
create policy "entrance photos insert" on storage.objects
  for insert to anon, authenticated with check (
    bucket_id='entrance-photos' and lower(storage.extension(name))='jpg'
  );
create policy "entrance photos moderated read" on storage.objects
  for select to anon, authenticated using (
    bucket_id='entrance-photos' and (
      public.is_entrance_reviewer() or exists (
        select 1 from public.entrances e where e.status='approved' and e.photo_path=name
      )
    )
  );
-- storage.objects는 다른 기능도 사용하는 공용 표이므로 다른 정책을 일괄 삭제하지 않는다.
-- 다른 정책이 entrance-photos를 허용하는지는 배포 전 별도 점검한다.
commit;
