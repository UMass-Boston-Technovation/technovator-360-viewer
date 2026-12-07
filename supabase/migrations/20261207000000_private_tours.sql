-- Technovator 360 Viewer: private, per-account tours.
--
-- Run this once in the Supabase dashboard (SQL Editor → New query → paste → Run),
-- or with `supabase db push` if you use the Supabase CLI.
--
-- Every row and every photo belongs to the signed-in user who created it. Row-level
-- security lets a user read and change only their own tours, scenes, links and
-- hotspots, and only the files under their own folder in the `tour-photos` bucket.
-- Signed-out visitors (the `anon` role) get nothing.

-- ── Tables ──────────────────────────────────────────────────────────────────

create table public.tours (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title       text not null check (char_length(btrim(title)) between 1 and 255),
  description text not null default '' check (char_length(description) <= 5000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  -- Lets child rows point at (tour, owner) so a scene can never sit in someone else's tour.
  unique (id, owner_id)
);

create table public.scenes (
  id          uuid primary key default gen_random_uuid(),
  tour_id     uuid not null,
  owner_id    uuid not null default auth.uid(),
  title       text not null check (char_length(btrim(title)) between 1 and 255),
  photo_path  text not null,              -- object name in the tour-photos bucket
  thumb_path  text,                       -- small preview made by the editor, same bucket
  sort_order  integer not null default 0,
  description text not null default '' check (char_length(description) <= 5000),
  latitude    double precision check (latitude between -90 and 90),
  longitude   double precision check (longitude between -180 and 180),
  audio_url   text,
  created_at  timestamptz not null default now(),
  foreign key (tour_id, owner_id) references public.tours (id, owner_id) on delete cascade,
  unique (id, tour_id, owner_id)
);

-- Arrows that move from one scene to another (shown by the viewer).
create table public.scene_links (
  id            uuid primary key default gen_random_uuid(),
  tour_id       uuid not null,
  owner_id      uuid not null default auth.uid(),
  from_scene_id uuid not null,
  to_scene_id   uuid not null,
  label         text not null default '' check (char_length(label) <= 255),
  pitch         real not null default 0 check (pitch between -90 and 90),
  yaw           real not null default 0 check (yaw between -180 and 180),
  created_at    timestamptz not null default now(),
  check (from_scene_id <> to_scene_id),
  foreign key (from_scene_id, tour_id, owner_id) references public.scenes (id, tour_id, owner_id) on delete cascade,
  foreign key (to_scene_id, tour_id, owner_id) references public.scenes (id, tour_id, owner_id) on delete cascade
);

-- Info hotspots: a titled note pinned to a spot in a scene's photo.
create table public.hotspots (
  id         uuid primary key default gen_random_uuid(),
  tour_id    uuid not null,
  scene_id   uuid not null,
  owner_id   uuid not null default auth.uid(),
  title      text not null check (char_length(btrim(title)) between 1 and 255),
  info_text  text not null default '' check (char_length(info_text) <= 5000),
  pitch      real not null check (pitch between -90 and 90),
  yaw        real not null check (yaw between -180 and 180),
  created_at timestamptz not null default now(),
  foreign key (scene_id, tour_id, owner_id) references public.scenes (id, tour_id, owner_id) on delete cascade
);

create index tours_owner_idx on public.tours (owner_id, updated_at desc);
create index scenes_tour_idx on public.scenes (tour_id, sort_order);
create index scene_links_tour_idx on public.scene_links (tour_id);
create index scene_links_from_idx on public.scene_links (from_scene_id, tour_id, owner_id);
create index scene_links_to_idx on public.scene_links (to_scene_id, tour_id, owner_id);
create index hotspots_tour_idx on public.hotspots (tour_id);
create index hotspots_scene_idx on public.hotspots (scene_id, tour_id, owner_id);

create function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger tours_touch_updated_at
  before update on public.tours
  for each row execute function public.touch_updated_at();

-- ── Row-level security: owner only ──────────────────────────────────────────

alter table public.tours       enable row level security;
alter table public.scenes      enable row level security;
alter table public.scene_links enable row level security;
alter table public.hotspots    enable row level security;

-- Signed-out visitors get no access at all, even before policies are checked.
revoke all on public.tours, public.scenes, public.scene_links, public.hotspots from anon;
grant select, insert, update, delete on public.tours, public.scenes, public.scene_links, public.hotspots to authenticated;

create policy "Owners manage their tours" on public.tours
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create policy "Owners manage their scenes" on public.scenes
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create policy "Owners manage their scene links" on public.scene_links
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create policy "Owners manage their hotspots" on public.hotspots
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

-- ── Storage: a private bucket, one folder per user ──────────────────────────
-- Files are stored as <user id>/<tour id>/<file name>. The bucket is private, so
-- photos are only reachable through short-lived signed URLs issued to their owner.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('tour-photos', 'tour-photos', false, 52428800, array['image/jpeg', 'image/png'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy "Owners read their tour photos" on storage.objects
  for select to authenticated
  using (bucket_id = 'tour-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "Owners upload tour photos" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'tour-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "Owners update their tour photos" on storage.objects
  for update to authenticated
  using (bucket_id = 'tour-photos' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'tour-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "Owners delete their tour photos" on storage.objects
  for delete to authenticated
  using (bucket_id = 'tour-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
