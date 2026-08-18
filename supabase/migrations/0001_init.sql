-- AI Tiger Finder — initial schema.
--
-- Mirrors the domain types in src/lib/types so the SupabaseDataStore can
-- map rows <-> domain objects 1:1. All columns are snake_case; the
-- mappers in src/lib/data/supabase/mappers.ts translate to/from the
-- camelCase domain types.

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- Tigers
-- ---------------------------------------------------------------------------
create table if not exists public.tigers (
  id            text primary key,            -- e.g. "T-001"
  name          text not null,
  stripe_embedding jsonb,                     -- number[]; stand-in for model output
  confidence    real not null default 0,
  first_seen    timestamptz not null,
  last_seen     timestamptz not null,
  sex           text not null default 'unknown'
                check (sex in ('male', 'female', 'unknown')),
  status        text not null default 'unknown'
                check (status in ('active', 'inactive', 'unknown')),
  notes         text
);

create index if not exists tigers_last_seen_idx on public.tigers (last_seen desc);

-- ---------------------------------------------------------------------------
-- Camera stations
-- ---------------------------------------------------------------------------
create table if not exists public.camera_stations (
  id            text primary key,            -- e.g. "CAM-01"
  name          text not null,
  latitude      double precision not null,
  longitude     double precision not null,
  zone          text not null,               -- "Core" | "Buffer" | "Village-adjacent"
  status        text not null default 'active'
                check (status in ('active', 'maintenance', 'offline')),
  habitat       text,
  near_village  boolean not null default false
);

create index if not exists camera_stations_zone_idx on public.camera_stations (zone);

-- ---------------------------------------------------------------------------
-- Observations (one row = one animal capture that survived filtering)
-- ---------------------------------------------------------------------------
create table if not exists public.observations (
  id                      text primary key,
  tiger_id                text references public.tigers (id) on delete set null,
  camera_id               text not null references public.camera_stations (id),
  image_url               text,
  image_hash              text,          -- sha-256 of the source image (P1)
  -- P0 multi-tiger traceability: which detection box inside the image
  -- this observation came from (one observation per detected tiger).
  detection_id            text,
  bbox                    jsonb,
  "timestamp"             timestamptz not null,
  latitude                double precision not null,  -- denormalized from station
  longitude               double precision not null,
  confidence              real not null,              -- detection confidence 0-1
  visual_similarity       real,                       -- DINOv2 visual similarity 0-1 (prototype matching score, not accuracy)
  ai_best_match           text,                       -- model's best visual match, preserved through human review
  ai_status               text,                       -- identification status at capture (confident|possible|unknown|unavailable)
  species                 text not null
                          check (species in ('tiger', 'leopard', 'deer', 'other', 'blank', 'unknown')),
  reviewed                boolean not null default false,
  review_required         boolean not null default false,
  human_reviewed          boolean not null default false  -- true only when a human decision was recorded
);

create index if not exists observations_tiger_idx
  on public.observations (tiger_id) where tiger_id is not null;
create index if not exists observations_camera_idx on public.observations (camera_id);
create index if not exists observations_timestamp_idx
  on public.observations ("timestamp" desc);
create index if not exists observations_review_required_idx
  on public.observations (review_required) where review_required = true;
create index if not exists observations_image_hash_idx
  on public.observations (image_hash) where image_hash is not null;

-- ---------------------------------------------------------------------------
-- Review records (P1 audit trail)
--
-- Append-only human-decision log: ONE row per review action. The AI's
-- original prediction is snapshotted into original_* columns and never
-- modified — a re-review inserts a new row instead of rewriting history.
-- ---------------------------------------------------------------------------
create table if not exists public.review_records (
  id                        text primary key,
  observation_id            text not null references public.observations (id) on delete cascade,
  detection_id              text,
  original_ai_tiger_id      text,
  original_ai_similarity    real,
  original_ai_status        text,
  human_action              text not null
                            check (human_action in (
                              'CONFIRM', 'ASSIGN_DIFFERENT_TIGER',
                              'MARK_NEW_INDIVIDUAL', 'NOT_A_TIGER', 'DISMISS'
                            )),
  human_selected_tiger_id   text references public.tigers (id) on delete set null,
  final_status              text not null
                            check (final_status in (
                              'confirmed', 'reassigned', 'new_individual',
                              'not_a_tiger', 'dismissed'
                            )),
  review_timestamp          timestamptz not null,
  reviewer_id               text not null,
  reason                    text,
  created_at                timestamptz not null default now()
);

create index if not exists review_records_observation_idx
  on public.review_records (observation_id);
create index if not exists review_records_timestamp_idx
  on public.review_records (review_timestamp desc);
create index if not exists review_records_action_idx
  on public.review_records (human_action);
create index if not exists review_records_original_ai_idx
  on public.review_records (original_ai_tiger_id) where original_ai_tiger_id is not null;

-- ---------------------------------------------------------------------------
-- Processed images (P1: content-hash dedup + cached pipeline results)
--
-- One row per processed IMAGE (not per detection). image_hash is the
-- sha-256 hex of the image bytes and is UNIQUE — re-uploading identical
-- bytes returns the cached result instead of re-running YOLO/ViT/DINOv2.
-- ---------------------------------------------------------------------------
create table if not exists public.processed_images (
  image_hash         text primary key,
  camera_station_id  text references public.camera_stations (id) on delete set null,
  capture_timestamp  timestamptz not null,
  processing_status  text not null default 'processed'
                     check (processing_status in ('processed')),
  result             jsonb not null default '{}'::jsonb  -- cached pipeline output
);

create index if not exists processed_images_station_idx
  on public.processed_images (camera_station_id) where camera_station_id is not null;
create index if not exists processed_images_timestamp_idx
  on public.processed_images (capture_timestamp desc);

-- ---------------------------------------------------------------------------
-- Alerts
-- ---------------------------------------------------------------------------
create table if not exists public.alerts (
  id                    text primary key,
  tiger_id              text references public.tigers (id) on delete set null,
  type                  text not null
                        check (type in (
                          'range_shift', 'new_station', 'prolonged_absence',
                          'village_proximity', 'unusual_movement',
                          'low_confidence_match'
                        )),
  severity              text not null
                        check (severity in ('low', 'medium', 'high', 'critical')),
  description           text not null,
  "timestamp"           timestamptz not null,
  confidence            real not null default 0,
  status                text not null default 'open'
                        check (status in (
                          'open', 'acknowledged', 'under_review',
                          'resolved', 'dismissed'
                        )),
  related_observation_id text,
  station_id            text,
  location_lat          double precision,
  location_lng          double precision,
  explanation           text,          -- explainable alerts: WHY
  score                 real,          -- anomaly / monitoring priority 0-100
  evidence              jsonb,         -- evidence bullets
  trigger               jsonb,         -- { observed, threshold, unit, label } numeric trigger detail (P2)
  history               jsonb          -- status-change trail
);

create index if not exists alerts_tiger_idx
  on public.alerts (tiger_id) where tiger_id is not null;
create index if not exists alerts_status_idx on public.alerts (status);
create index if not exists alerts_timestamp_idx on public.alerts ("timestamp" desc);

-- ---------------------------------------------------------------------------
-- Row level security
--
-- Read-only for anonymous clients; full CRUD for authenticated users.
-- The app's server code (server actions) can also use the service-role
-- key, which bypasses RLS entirely.
-- ---------------------------------------------------------------------------
alter table public.tigers           enable row level security;
alter table public.camera_stations  enable row level security;
alter table public.observations     enable row level security;
alter table public.alerts           enable row level security;
alter table public.processed_images enable row level security;
alter table public.review_records   enable row level security;

create policy "tigers_select" on public.tigers
  for select using (true);
create policy "tigers_all_authenticated" on public.tigers
  for all to authenticated using (true) with check (true);

create policy "camera_stations_select" on public.camera_stations
  for select using (true);
create policy "camera_stations_all_authenticated" on public.camera_stations
  for all to authenticated using (true) with check (true);

create policy "observations_select" on public.observations
  for select using (true);
create policy "observations_all_authenticated" on public.observations
  for all to authenticated using (true) with check (true);

create policy "alerts_select" on public.alerts
  for select using (true);
create policy "alerts_all_authenticated" on public.alerts
  for all to authenticated using (true) with check (true);

create policy "processed_images_select" on public.processed_images
  for select using (true);
create policy "processed_images_all_authenticated" on public.processed_images
  for all to authenticated using (true) with check (true);

create policy "review_records_select" on public.review_records
  for select using (true);
create policy "review_records_all_authenticated" on public.review_records
  for all to authenticated using (true) with check (true);
