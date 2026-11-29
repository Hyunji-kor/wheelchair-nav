-- 휠체어 길찾기 막힘 신고 공유 표. Supabase SQL Editor에서 한 번 실행한다.
-- 공개 키로는 '새 신고 넣기'와 '최근 신고 읽기'만 된다. 고치기·지우기는 안 된다.
-- 해제도 지우는 대신 kind = 'clear' 줄을 새로 넣는다. 화면은 칸마다 마지막 줄만 본다.

create table if not exists public.nav_reports (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  kind       text not null check (kind in ('block', 'clear')),
  cell       integer not null check (cell >= 0),          -- 10m 격자 칸 번호 (nav-data.js의 nodes.id)
  lat        double precision,                            -- 칸 중심 (확인용)
  lon        double precision,
  note       text check (note is null or char_length(note) <= 200),
  expires_at timestamptz not null
);

create index if not exists nav_reports_created_at on public.nav_reports (created_at desc);

alter table public.nav_reports enable row level security;

drop policy if exists "nav_reports insert" on public.nav_reports;
create policy "nav_reports insert" on public.nav_reports
  for insert to anon, authenticated
  with check (expires_at > now() and expires_at <= now() + interval '3 hours');

drop policy if exists "nav_reports read recent" on public.nav_reports;
create policy "nav_reports read recent" on public.nav_reports
  for select to anon, authenticated
  using (created_at > now() - interval '1 day');

grant insert, select on public.nav_reports to anon, authenticated;
