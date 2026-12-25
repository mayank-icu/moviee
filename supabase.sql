create table public.watch_rooms (
  code text primary key,
  revision integer not null default 0,
  state jsonb not null
);

alter table public.watch_rooms enable row level security;
revoke all on public.watch_rooms from anon, authenticated;
grant select, insert, update on public.watch_rooms to service_role;
