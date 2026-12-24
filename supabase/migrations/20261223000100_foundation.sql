-- Brag foundation: tenancy, projects, evidence, storyboards, jobs, artifacts.
-- Every tenant-owned table carries workspace_id and uses composite foreign keys, so a row
-- can never point at another workspace's parent, even when written with elevated credentials.

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

create type public.workspace_role as enum ('owner', 'editor', 'viewer');
create type public.evidence_status as enum ('observed', 'tested', 'inferred', 'unverified');
create type public.storyboard_status as enum ('draft', 'approved', 'superseded');
create type public.job_status as enum
  ('queued', 'running', 'awaiting_approval', 'blocked', 'failed', 'canceled', 'completed');
create type public.job_kind as enum
  ('explore', 'plan_concepts', 'draft_storyboard', 'regenerate_scene',
   'rehearse_scene', 'capture_scene', 'process_recording', 'synthesize_voice', 'preview_voice', 'render_video');

-- Tenancy ------------------------------------------------------------------

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  created_by uuid not null references auth.users (id) on delete restrict,
  created_at timestamptz not null default now()
);

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.workspace_role not null default 'viewer',
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index workspace_members_user_idx on public.workspace_members (user_id);

-- Security definer avoids recursive RLS on workspace_members.
create function private.my_workspaces(p_roles public.workspace_role[] default null)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select workspace_id from public.workspace_members
  where user_id = (select auth.uid()) and (p_roles is null or role = any (p_roles))
$$;

create function private.can_edit(p_workspace uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.workspace_members
    where workspace_id = p_workspace and user_id = (select auth.uid()) and role in ('owner', 'editor'))
$$;

create function private.is_reviewer() returns boolean language plpgsql stable security definer set search_path = '' as $$
begin return exists (select 1 from public.reviewers where user_id = (select auth.uid())); end $$;

create function private.touch_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

-- Projects -----------------------------------------------------------------

create table public.brand_kits (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  logo_path text,
  primary_color text not null default '#4C7DFF' check (primary_color ~ '^#[0-9A-Fa-f]{6}$'),
  background_color text not null default '#0F1216' check (background_color ~ '^#[0-9A-Fa-f]{6}$'),
  text_color text not null default '#F4F6FA' check (text_color ~ '^#[0-9A-Fa-f]{6}$'),
  opening_line text not null default '' check (char_length(opening_line) <= 120),
  closing_line text not null default '' check (char_length(closing_line) <= 120),
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, workspace_id),
  check (logo_path is null or logo_path like workspace_id::text || '/%')
);
create index brand_kits_workspace_idx on public.brand_kits (workspace_id);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  brand_kit_id uuid,
  archived_at timestamptz,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, workspace_id),
  foreign key (brand_kit_id, workspace_id) references public.brand_kits (id, workspace_id)
    on delete set null (brand_kit_id)
);
create index projects_workspace_idx on public.projects (workspace_id, updated_at desc);
create index projects_brand_kit_idx on public.projects (brand_kit_id);

create table public.project_briefs (
  project_id uuid primary key,
  workspace_id uuid not null,
  application_url text not null default '' check (char_length(application_url) <= 2048),
  audience text not null default '' check (char_length(audience) <= 500),
  objective text not null default '' check (char_length(objective) <= 1000),
  primary_workflow text not null default '' check (char_length(primary_workflow) <= 1000),
  features_emphasize text[] not null default '{}',
  features_exclude text[] not null default '{}',
  -- Wide on purpose. The supported range is DURATION_LIMITS in @brag/contracts.
  duration_seconds integer not null default 90 check (duration_seconds between 15 and 3600),
  aspect_ratio text not null default '16:9' check (aspect_ratio in ('16:9')),
  tone text not null default 'clear',
  voice_id text not null default '',
  call_to_action text not null default '' check (char_length(call_to_action) <= 120),
  authorized_origins text[] not null default '{}',
  -- Array of { label, origin, reset } the user explicitly allows. Empty means read-only.
  allowed_mutations jsonb not null default '[]' check (jsonb_typeof(allowed_mutations) = 'array'),
  -- Array of { from, to } spoken substitutions.
  pronunciations jsonb not null default '[]' check (jsonb_typeof(pronunciations) = 'array'),
  updated_at timestamptz not null default now(),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade
);
create index project_briefs_workspace_idx on public.project_briefs (workspace_id);

-- Application evidence ------------------------------------------------------

create table public.application_connections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  base_url text not null check (char_length(base_url) <= 2048),
  allowed_origins text[] not null check (cardinality(allowed_origins) between 1 and 10),
  -- Auth/CDN hosts the page may load from but the browser may never navigate to.
  dependency_origins text[] not null default '{}' check (cardinality(dependency_origins) <= 20),
  access_mode text not null default 'public' check (access_mode in ('public', 'demo_account')),
  limits jsonb not null default '{}',
  status text not null default 'pending' check (status in ('pending', 'verified', 'blocked', 'revoked')),
  blocked_code text,
  status_detail text,
  authorized_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  authorized_at timestamptz not null default now(),
  verified_at timestamptz,
  unique (id, workspace_id),
  unique (project_id),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade
);
create index application_connections_workspace_idx on public.application_connections (workspace_id);

create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  kind public.job_kind not null,
  status public.job_status not null default 'queued',
  payload jsonb not null default '{}',
  storyboard_version_id uuid,
  scene_key uuid,
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 200),
  attempt integer not null default 0,
  max_attempts integer not null default 2 check (max_attempts between 1 and 5),
  timeout_seconds integer not null default 300 check (timeout_seconds between 10 and 3600),
  lease_owner text,
  lease_expires_at timestamptz,
  heartbeat_at timestamptz,
  cancel_requested_at timestamptz,
  blocked_code text,
  error jsonb,
  result jsonb,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  unique (id, workspace_id),
  unique (workspace_id, idempotency_key),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade,
  check (status <> 'completed' or result is not null),
  check (status <> 'blocked' or blocked_code is not null),
  check (status <> 'failed' or error is not null)
);
create index jobs_claim_idx on public.jobs (kind, created_at) where status in ('queued', 'running');
create index jobs_project_idx on public.jobs (project_id, created_at desc);
create index jobs_version_idx on public.jobs (storyboard_version_id);

create table public.job_events (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  job_id uuid not null,
  attempt integer not null default 0,
  level text not null default 'info' check (level in ('info', 'warn', 'error')),
  type text not null check (char_length(type) <= 80),
  message text not null check (char_length(message) <= 1000),
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  foreign key (job_id, workspace_id) references public.jobs (id, workspace_id) on delete cascade
);
create index job_events_job_idx on public.job_events (job_id, id);
create index job_events_workspace_idx on public.job_events (workspace_id);

create table public.artifacts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  job_id uuid,
  kind text not null check (kind in
    ('page_screenshot', 'failure_screenshot', 'scene_video', 'scene_screenshot', 'voice_audio',
     'voice_preview', 'render_video', 'render_poster', 'captions_srt', 'captions_vtt',
     'script_text', 'storyboard_json')),
  bucket text not null default 'artifacts',
  path text not null,
  mime_type text not null,
  bytes bigint not null check (bytes > 0),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  width integer, height integer, duration_ms integer,
  storyboard_version_id uuid,
  scene_key uuid,
  metadata jsonb not null default '{}',
  -- Set only after the worker has re-read and probed the stored object.
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, workspace_id),
  unique (bucket, path),
  check (path like workspace_id::text || '/%'),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade,
  foreign key (job_id, workspace_id) references public.jobs (id, workspace_id) on delete set null (job_id)
);
create index artifacts_project_idx on public.artifacts (project_id, kind, created_at desc);
create index artifacts_job_idx on public.artifacts (job_id);

create table public.application_pages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  connection_id uuid not null,
  job_id uuid not null,
  url text not null,
  title text not null default '',
  observation jsonb not null,
  screenshot_artifact_id uuid,
  observed_at timestamptz not null,
  unique (id, workspace_id),
  unique (job_id, url),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade,
  foreign key (connection_id, workspace_id) references public.application_connections (id, workspace_id) on delete cascade,
  foreign key (job_id, workspace_id) references public.jobs (id, workspace_id) on delete cascade,
  foreign key (screenshot_artifact_id, workspace_id) references public.artifacts (id, workspace_id)
    on delete set null (screenshot_artifact_id)
);
create index application_pages_project_idx on public.application_pages (project_id, observed_at desc);
create index application_pages_connection_idx on public.application_pages (connection_id);

create table public.application_findings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  page_id uuid,
  job_id uuid not null,
  claim text not null check (char_length(claim) between 1 and 500),
  evidence_status public.evidence_status not null,
  -- JSON pointer into application_pages.observation, or scene run reference for tested claims.
  observation_ref text,
  confidence text not null check (confidence in ('low', 'medium', 'high')),
  limitations text not null default '',
  observed_at timestamptz not null,
  unique (id, workspace_id),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade,
  foreign key (page_id, workspace_id) references public.application_pages (id, workspace_id) on delete cascade,
  foreign key (job_id, workspace_id) references public.jobs (id, workspace_id) on delete cascade,
  check (evidence_status not in ('observed', 'tested') or observation_ref is not null)
);
create index application_findings_project_idx on public.application_findings (project_id, evidence_status);
create index application_findings_page_idx on public.application_findings (page_id);
create index application_findings_job_idx on public.application_findings (job_id);

create table public.workflows (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  job_id uuid not null,
  name text not null,
  steps jsonb not null default '[]',
  prerequisites text[] not null default '{}',
  evidence_status public.evidence_status not null default 'inferred',
  finding_ids uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  unique (id, workspace_id),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade,
  foreign key (job_id, workspace_id) references public.jobs (id, workspace_id) on delete cascade
);
create index workflows_project_idx on public.workflows (project_id);
create index workflows_job_idx on public.workflows (job_id);

create table public.video_concepts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  job_id uuid not null,
  concept jsonb not null,
  provider text not null,
  model text not null,
  selected_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, workspace_id),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade,
  foreign key (job_id, workspace_id) references public.jobs (id, workspace_id) on delete cascade
);
create index video_concepts_project_idx on public.video_concepts (project_id, created_at desc);
create index video_concepts_job_idx on public.video_concepts (job_id);

-- Storyboards: every saved version is immutable -----------------------------

create table public.storyboard_versions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  version integer not null,
  parent_version_id uuid references public.storyboard_versions (id) on delete set null,
  concept_id uuid,
  title text not null check (char_length(title) between 1 and 160),
  status public.storyboard_status not null default 'draft',
  content_hash text not null,
  origin text not null default 'user' check (origin in ('user', 'ai')),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  approved_by uuid references auth.users (id) on delete set null,
  approved_at timestamptz,
  unique (id, workspace_id),
  unique (project_id, version),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade,
  foreign key (concept_id, workspace_id) references public.video_concepts (id, workspace_id)
    on delete set null (concept_id),
  check (status = 'draft' or status = 'superseded' or approved_at is not null)
);
create unique index storyboard_one_approved on public.storyboard_versions (project_id) where status = 'approved';
create index storyboard_versions_workspace_idx on public.storyboard_versions (workspace_id);

alter table public.jobs add foreign key (storyboard_version_id, workspace_id)
  references public.storyboard_versions (id, workspace_id) on delete cascade;
alter table public.artifacts add foreign key (storyboard_version_id, workspace_id)
  references public.storyboard_versions (id, workspace_id) on delete cascade;

create table public.scenes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  storyboard_version_id uuid not null,
  scene_key uuid not null,             -- stable across versions
  position integer not null check (position >= 0),
  title text not null,
  narration text not null default '',
  spec jsonb not null,                 -- full SceneSpec
  capture_hash text not null,          -- changes when footage must be re-recorded
  narration_hash text not null,        -- changes when voice must be re-generated
  estimated_seconds numeric(6, 2) not null check (estimated_seconds > 0),
  unique (id, workspace_id),
  unique (storyboard_version_id, position),
  unique (storyboard_version_id, scene_key),
  foreign key (storyboard_version_id, workspace_id)
    references public.storyboard_versions (id, workspace_id) on delete cascade
);
create index scenes_workspace_idx on public.scenes (workspace_id);

create table public.scene_actions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  scene_id uuid not null,
  position integer not null check (position >= 0),
  kind text not null check (kind in
    ('navigate', 'click', 'fill', 'select', 'scroll', 'waitFor', 'assertVisible', 'assertText', 'screenshot')),
  action jsonb not null,
  unique (scene_id, position),
  foreign key (scene_id, workspace_id) references public.scenes (id, workspace_id) on delete cascade
);
create index scene_actions_workspace_idx on public.scene_actions (workspace_id);

-- Production outputs --------------------------------------------------------

create table public.scene_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  job_id uuid not null,
  storyboard_version_id uuid not null,
  scene_key uuid not null,
  capture_hash text not null,
  -- 'guided' footage was recorded by the user; Brag checks the file, not what the app did.
  mode text not null check (mode in ('guided', 'rehearsal', 'capture')),
  outcome text not null check (outcome in ('passed', 'failed')),
  timeline jsonb not null default '[]',
  failure jsonb,
  video_artifact_id uuid,
  failure_artifact_id uuid,
  started_at timestamptz not null,
  finished_at timestamptz not null default now(),
  unique (id, workspace_id),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade,
  foreign key (job_id, workspace_id) references public.jobs (id, workspace_id) on delete cascade,
  foreign key (storyboard_version_id, workspace_id) references public.storyboard_versions (id, workspace_id) on delete cascade,
  foreign key (video_artifact_id, workspace_id) references public.artifacts (id, workspace_id) on delete set null (video_artifact_id),
  foreign key (failure_artifact_id, workspace_id) references public.artifacts (id, workspace_id) on delete set null (failure_artifact_id),
  check (outcome = 'passed' or failure is not null)
);
create index scene_runs_lookup_idx on public.scene_runs (project_id, scene_key, capture_hash, finished_at desc);
create index scene_runs_job_idx on public.scene_runs (job_id);
create index scene_runs_version_idx on public.scene_runs (storyboard_version_id);

-- Editable framing for one recording. Changing it affects renders, never the footage.
create table public.scene_framing (
  scene_run_id uuid primary key,
  workspace_id uuid not null,
  trim_start_ms integer not null default 0 check (trim_start_ms >= 0),
  trim_end_ms integer check (trim_end_ms > trim_start_ms),
  focus jsonb not null default '[]' check (jsonb_typeof(focus) = 'array'),
  updated_at timestamptz not null default now(),
  foreign key (scene_run_id, workspace_id) references public.scene_runs (id, workspace_id) on delete cascade
);
create index scene_framing_workspace_idx on public.scene_framing (workspace_id);

create table public.voiceover_segments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  job_id uuid not null,
  storyboard_version_id uuid not null,
  scene_key uuid not null,
  narration_hash text not null,
  input_text text not null,            -- exact text sent to the provider
  provider text not null,
  voice_id text not null,
  provider_config jsonb not null,
  artifact_id uuid not null,
  duration_ms integer not null check (duration_ms > 0),
  -- Word/character timings supplied by the provider or derived by a real aligner; null otherwise.
  alignment jsonb,
  alignment_source text check (alignment_source in ('provider', 'aligner')),
  characters integer not null,
  estimated_cost_usd numeric(10, 5),
  created_at timestamptz not null default now(),
  unique (id, workspace_id),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade,
  foreign key (job_id, workspace_id) references public.jobs (id, workspace_id) on delete cascade,
  foreign key (storyboard_version_id, workspace_id) references public.storyboard_versions (id, workspace_id) on delete cascade,
  foreign key (artifact_id, workspace_id) references public.artifacts (id, workspace_id) on delete cascade,
  check ((alignment is null) = (alignment_source is null))
);
create index voiceover_lookup_idx on public.voiceover_segments (project_id, scene_key, narration_hash, created_at desc);
create index voiceover_job_idx on public.voiceover_segments (job_id);
create index voiceover_version_idx on public.voiceover_segments (storyboard_version_id);
create index voiceover_artifact_idx on public.voiceover_segments (artifact_id);

create table public.renders (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  job_id uuid not null unique,
  storyboard_version_id uuid not null,
  version integer not null,
  manifest jsonb not null,             -- exact inputs: scene run, voice segment, brand revision
  inputs_hash text not null,
  video_artifact_id uuid not null,
  poster_artifact_id uuid,
  srt_artifact_id uuid,
  vtt_artifact_id uuid,
  script_artifact_id uuid,
  storyboard_artifact_id uuid,
  qa jsonb not null,
  created_at timestamptz not null default now(),
  unique (id, workspace_id),
  unique (project_id, version),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade,
  foreign key (job_id, workspace_id) references public.jobs (id, workspace_id) on delete cascade,
  foreign key (storyboard_version_id, workspace_id) references public.storyboard_versions (id, workspace_id) on delete cascade,
  foreign key (video_artifact_id, workspace_id) references public.artifacts (id, workspace_id) on delete cascade,
  foreign key (poster_artifact_id, workspace_id) references public.artifacts (id, workspace_id) on delete set null (poster_artifact_id),
  foreign key (srt_artifact_id, workspace_id) references public.artifacts (id, workspace_id) on delete set null (srt_artifact_id),
  foreign key (vtt_artifact_id, workspace_id) references public.artifacts (id, workspace_id) on delete set null (vtt_artifact_id),
  foreign key (script_artifact_id, workspace_id) references public.artifacts (id, workspace_id) on delete set null (script_artifact_id),
  foreign key (storyboard_artifact_id, workspace_id) references public.artifacts (id, workspace_id) on delete set null (storyboard_artifact_id)
);
create index renders_version_idx on public.renders (storyboard_version_id);

-- Videos a founder has chosen to send to AI Venture Holdings. Nothing is shared before this row exists.
create table public.funding_submissions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  render_id uuid not null,
  company_name text not null check (char_length(company_name) between 1 and 160),
  website text not null check (char_length(website) between 1 and 2048),
  contact_name text not null check (char_length(contact_name) between 1 and 120),
  contact_email text not null check (char_length(contact_email) between 3 and 320),
  stage text not null check (stage in ('idea', 'pre_revenue', 'revenue', 'scaling')),
  note text not null default '' check (char_length(note) <= 2000),
  status text not null default 'submitted' check (status in ('submitted', 'in_review', 'closed', 'withdrawn')),
  submitted_by uuid references auth.users (id) on delete set null,
  consented_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (id, workspace_id),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade,
  foreign key (render_id, workspace_id) references public.renders (id, workspace_id) on delete cascade
);
create unique index funding_one_open on public.funding_submissions (project_id) where status in ('submitted', 'in_review');
create index funding_status_idx on public.funding_submissions (status, created_at);
create index funding_workspace_idx on public.funding_submissions (workspace_id);
create index funding_render_idx on public.funding_submissions (render_id);

-- AI Venture Holdings staff who may see submitted videos. Rows are added by an administrator.
create table public.reviewers (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.audit_events (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  actor_id uuid,
  action text not null,
  target_type text not null,
  target_id text not null,
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index audit_events_workspace_idx on public.audit_events (workspace_id, created_at desc);

-- Operational, not tenant-owned. No client access; see worker_status().
create table public.workers (
  id text primary key,
  kinds public.job_kind[] not null,
  -- Kinds this worker cannot run right now, e.g. {"synthesize_voice":"missing_tts_credentials"}
  unavailable jsonb not null default '{}',
  last_seen_at timestamptz not null default now()
);

-- Kept apart from jobs so deleting a project doesn't refund the daily allowance. No client access.
create table public.job_usage (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  kind public.job_kind not null,
  created_at timestamptz not null default now()
);
create index job_usage_idx on public.job_usage (workspace_id, kind, created_at);

-- Triggers -------------------------------------------------------------------

create trigger touch before update on public.projects for each row execute function private.touch_updated_at();
create trigger touch before update on public.project_briefs for each row execute function private.touch_updated_at();
create trigger touch before update on public.scene_framing for each row execute function private.touch_updated_at();

create function private.bump_brand_revision() returns trigger language plpgsql set search_path = '' as $$
begin new.revision := old.revision + 1; new.updated_at := now(); return new; end $$;
create trigger bump before update on public.brand_kits for each row execute function private.bump_brand_revision();

-- A tenant row may never be moved to another workspace.
create function private.lock_workspace() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.workspace_id is distinct from old.workspace_id then raise exception 'workspace_id is immutable'; end if;
  return new;
end $$;
create trigger lock_ws before update on public.projects for each row execute function private.lock_workspace();
create trigger lock_ws before update on public.brand_kits for each row execute function private.lock_workspace();

create function private.storyboard_guard() returns trigger language plpgsql set search_path = '' as $$
declare mutable text[] := array['status', 'approved_by', 'approved_at', 'created_by', 'parent_version_id', 'concept_id'];
begin
  if tg_op = 'DELETE' then
    -- Cascades from a project delete arrive nested; a direct delete does not.
    if pg_trigger_depth() > 1 then return old; end if;
    raise exception 'storyboard content is immutable';
  end if;
  if tg_table_name = 'storyboard_versions' then
    -- Only approval state may change, and only forwards. (Reads via jsonb: the other tables have no status.)
    if (to_jsonb(new) - mutable) = (to_jsonb(old) - mutable)
       and not (to_jsonb(old)->>'status' = 'superseded' and to_jsonb(new)->>'status' <> 'superseded')
       and not (to_jsonb(old)->>'status' = 'approved' and to_jsonb(new)->>'status' = 'draft') then
      return new;
    end if;
  end if;
  raise exception 'storyboard content is immutable';
end $$;
create trigger immutable before update or delete on public.storyboard_versions for each row execute function private.storyboard_guard();
create trigger immutable before update or delete on public.scenes for each row execute function private.storyboard_guard();
create trigger immutable before update or delete on public.scene_actions for each row execute function private.storyboard_guard();

create function private.audit(p_ws uuid, p_action text, p_type text, p_id text, p_meta jsonb default '{}')
returns void language sql security definer set search_path = '' as $$
  insert into public.audit_events (workspace_id, actor_id, action, target_type, target_id, metadata)
  values (p_ws, (select auth.uid()), p_action, p_type, p_id, p_meta)
$$;
revoke all on function private.audit from public, authenticated;

create function private.audit_row() returns trigger language plpgsql security definer set search_path = '' as $$
declare r jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
begin
  -- Skip when the workspace itself is being deleted.
  if exists (select 1 from public.workspaces where id = (r->>'workspace_id')::uuid) then
    perform private.audit((r->>'workspace_id')::uuid, tg_table_name || '.' || lower(tg_op), tg_table_name, r->>'id');
  end if;
  return null;
end $$;
create trigger audit after insert or update or delete on public.projects for each row execute function private.audit_row();
create trigger audit after insert or update or delete on public.brand_kits for each row execute function private.audit_row();
create trigger audit after insert or update or delete on public.application_connections for each row execute function private.audit_row();

-- Row-level security ----------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array['workspaces','workspace_members','brand_kits','projects','project_briefs',
    'application_connections','jobs','job_events','artifacts','application_pages','application_findings',
    'workflows','video_concepts','storyboard_versions','scenes','scene_actions','scene_runs',
    'scene_framing','voiceover_segments','renders','funding_submissions','audit_events','reviewers','workers','job_usage'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
    if t in ('workers', 'reviewers', 'job_usage') then continue; end if;
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy member_read on public.%I for select to authenticated using (%s in (select private.my_workspaces()))',
      t, case when t = 'workspaces' then 'id' else 'workspace_id' end);
  end loop;
  foreach t in array array['brand_kits','projects','project_briefs','application_connections','scene_framing'] loop
    execute format('create policy editor_insert on public.%I for insert to authenticated with check (workspace_id in (select private.my_workspaces(array[''owner'',''editor'']::public.workspace_role[])))', t);
    execute format('create policy editor_update on public.%I for update to authenticated using (workspace_id in (select private.my_workspaces(array[''owner'',''editor'']::public.workspace_role[]))) with check (workspace_id in (select private.my_workspaces(array[''owner'',''editor'']::public.workspace_role[])))', t);
    execute format('create policy editor_delete on public.%I for delete to authenticated using (workspace_id in (select private.my_workspaces(array[''owner'',''editor'']::public.workspace_role[])))', t);
  end loop;
end $$;

grant usage, select on all sequences in schema public to service_role;
grant insert, delete on public.brand_kits, public.projects, public.project_briefs to authenticated;
grant update (name, logo_path, primary_color, background_color, text_color, opening_line, closing_line) on public.brand_kits to authenticated;
grant update (name, brand_kit_id, archived_at) on public.projects to authenticated;
grant update (application_url, audience, objective, primary_workflow, features_emphasize, features_exclude,
  duration_seconds, aspect_ratio, tone, voice_id, call_to_action, authorized_origins, allowed_mutations, pronunciations)
  on public.project_briefs to authenticated;
grant insert on public.scene_framing to authenticated;
grant update (trim_start_ms, trim_end_ms, focus) on public.scene_framing to authenticated;

-- Reviewers see submissions, and only the one video each submission names.
create policy reviewer_read on public.funding_submissions for select to authenticated using ((select private.is_reviewer()));
-- Verification status is written by workers only.
grant insert (workspace_id, project_id, base_url, allowed_origins, dependency_origins, access_mode, limits),
  delete on public.application_connections to authenticated;
-- Allowing another file host must not discard earlier findings.
grant update (dependency_origins) on public.application_connections to authenticated;

-- RPC: workspaces ---------------------------------------------------------------

create function public.ensure_workspace() returns uuid
language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); ws uuid;
begin
  if uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 0));
  select workspace_id into ws from public.workspace_members where user_id = uid order by created_at limit 1;
  if ws is null then
    insert into public.workspaces (name, created_by) values ('My workspace', uid) returning id into ws;
    insert into public.workspace_members (workspace_id, user_id, role) values (ws, uid, 'owner');
    perform private.audit(ws, 'workspaces.insert', 'workspaces', ws::text);
  end if;
  return ws;
end $$;

-- RPC: storyboards ----------------------------------------------------------------

create function private.sha(p jsonb) returns text language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(p::text, 'UTF8')), 'hex')
$$;

create function private.insert_storyboard(
  p_project uuid, p_parent uuid, p_storyboard jsonb, p_origin text, p_user uuid
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  ws uuid; latest public.storyboard_versions; vid uuid; h text; s jsonb; sid uuid; i int := 0; n int;
begin
  select workspace_id into ws from public.projects where id = p_project for update;
  if ws is null then raise exception 'project_not_found' using errcode = 'P0002'; end if;
  n := coalesce(jsonb_array_length(p_storyboard->'scenes'), 0);
  if n < 1 or n > 100 then raise exception 'invalid_scene_count' using errcode = '22023'; end if;

  select * into latest from public.storyboard_versions where project_id = p_project order by version desc limit 1;
  if latest.id is distinct from p_parent then raise exception 'stale_parent' using errcode = '40001'; end if;

  h := private.sha(p_storyboard);
  if latest.content_hash = h then return latest.id; end if;

  -- Evidence must belong to this project.
  if exists (
    select 1 from jsonb_array_elements(p_storyboard->'scenes') sc,
      jsonb_array_elements_text(coalesce(sc->'evidenceIds', '[]')) e
    where not exists (select 1 from public.application_findings f where f.id = e::uuid and f.project_id = p_project)
  ) then raise exception 'unknown_evidence' using errcode = '22023'; end if;

  update public.storyboard_versions set status = 'superseded' where project_id = p_project and status <> 'superseded';
  -- Work queued against the old version must not run.
  update public.jobs set cancel_requested_at = now(),
      status = case when status = 'running' then status else 'canceled' end,
      finished_at = case when status = 'running' then finished_at else now() end
    where project_id = p_project and storyboard_version_id is not null
      and kind not in ('draft_storyboard', 'regenerate_scene')
      and status in ('queued', 'running', 'awaiting_approval');

  insert into public.storyboard_versions
    (workspace_id, project_id, version, parent_version_id, concept_id, title, content_hash, origin, created_by)
  values (ws, p_project, coalesce(latest.version, 0) + 1, p_parent, (p_storyboard->>'conceptId')::uuid,
    p_storyboard->>'title', h, p_origin, p_user) returning id into vid;

  for s in select value from jsonb_array_elements(p_storyboard->'scenes') loop
    insert into public.scenes (workspace_id, storyboard_version_id, scene_key, position, title, narration, spec,
      capture_hash, narration_hash, estimated_seconds)
    values (ws, vid, (s->>'sceneKey')::uuid, i, s->>'title', coalesce(s->>'narration', ''), s,
      private.sha(jsonb_build_array(s->'mode', s->'steps', s->'start', s->'preconditions', s->'actions', s->'completion', s->'highlights', s->'maskSelectors')),
      private.sha(to_jsonb(coalesce(s->>'narration', ''))),
      (s->>'estimatedSeconds')::numeric) returning id into sid;
    insert into public.scene_actions (workspace_id, scene_id, position, kind, action)
      select ws, sid, (ord - 1)::int, a->>'kind', a
      from jsonb_array_elements(s->'actions') with ordinality x(a, ord);
    i := i + 1;
  end loop;
  insert into public.audit_events (workspace_id, actor_id, action, target_type, target_id, metadata)
    values (ws, p_user, 'storyboard.version_created', 'storyboard_versions', vid::text,
      jsonb_build_object('origin', p_origin, 'supersedes', latest.id));
  return vid;
end $$;
revoke all on function private.insert_storyboard from public, authenticated;

create function public.save_storyboard_version(p_project_id uuid, p_parent_id uuid, p_storyboard jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.projects where id = p_project_id and private.can_edit(workspace_id)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return private.insert_storyboard(p_project_id, p_parent_id, p_storyboard, 'user', (select auth.uid()));
end $$;

create function public.approve_storyboard_version(p_version_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.storyboard_versions;
begin
  select * into v from public.storyboard_versions where id = p_version_id;
  if v.id is null or not private.can_edit(v.workspace_id) then raise exception 'forbidden' using errcode = '42501'; end if;
  perform 1 from public.projects where id = v.project_id for update;
  if exists (select 1 from public.storyboard_versions where project_id = v.project_id and version > v.version) then
    raise exception 'not_latest_version' using errcode = '40001';
  end if;
  update public.storyboard_versions set status = 'approved', approved_by = (select auth.uid()), approved_at = now()
    where id = v.id and status = 'draft';
  perform private.audit(v.workspace_id, 'storyboard.approved', 'storyboard_versions', v.id::text);
end $$;

create function public.select_concept(p_concept_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.video_concepts;
begin
  select * into c from public.video_concepts where id = p_concept_id;
  if c.id is null or not private.can_edit(c.workspace_id) then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.video_concepts set selected_at = case when id = c.id then now() end where project_id = c.project_id;
end $$;

-- RPC: jobs (user side) -------------------------------------------------------------

create function public.enqueue_job(
  p_project_id uuid, p_kind public.job_kind, p_idempotency_key text, p_payload jsonb default '{}',
  p_storyboard_version_id uuid default null, p_scene_key uuid default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare ws uuid; jid uuid; v public.storyboard_versions; attempts int; secs int; daily int;
begin
  select workspace_id into ws from public.projects where id = p_project_id;
  if ws is null or not private.can_edit(ws) then raise exception 'forbidden' using errcode = '42501'; end if;

  select id into jid from public.jobs where workspace_id = ws and idempotency_key = p_idempotency_key;
  if jid is not null then return jid; end if;

  if p_kind in ('process_recording', 'rehearse_scene', 'capture_scene', 'synthesize_voice', 'render_video') then
    select * into v from public.storyboard_versions where id = p_storyboard_version_id and project_id = p_project_id;
    if v.id is null or v.status <> 'approved' then raise exception 'storyboard_not_approved' using errcode = '22023'; end if;
  end if;
  if p_kind = 'process_recording' and not coalesce(p_payload->>'uploadPath', '') like ws || '/' || p_project_id || '/%' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_kind in ('process_recording', 'rehearse_scene', 'capture_scene', 'synthesize_voice') and not exists (
    select 1 from public.scenes where storyboard_version_id = v.id and scene_key = p_scene_key
  ) then raise exception 'scene_not_found' using errcode = '22023'; end if;
  if (select count(*) from public.jobs where workspace_id = ws and status in ('queued', 'running')) >= 50 then
    raise exception 'too_many_active_jobs' using errcode = '53400';
  end if;

  -- Brag is free, so each workspace has a daily allowance per kind of work. DAILY_LIMITS in @brag/contracts mirrors this.
  daily := case p_kind when 'explore' then 5 when 'plan_concepts' then 10 when 'draft_storyboard' then 10 when 'regenerate_scene' then 40
          when 'process_recording' then 100 when 'synthesize_voice' then 60 when 'preview_voice' then 20 when 'render_video' then 10 else 40 end;
  if (select count(*) from public.job_usage where workspace_id = ws and kind = p_kind and created_at > now() - interval '24 hours') >= daily then
    raise exception 'daily_limit_reached' using errcode = '53400';
  end if;

  -- Browser runs are never replayed automatically: a repeat could repeat a mutation.
  attempts := case when p_kind in ('rehearse_scene', 'capture_scene') then 1 else 2 end;
  secs := case p_kind when 'render_video' then 1800 when 'explore' then 600 else 300 end;
  insert into public.jobs (workspace_id, project_id, kind, payload, storyboard_version_id, scene_key,
    idempotency_key, max_attempts, timeout_seconds, created_by)
  values (ws, p_project_id, p_kind, p_payload, p_storyboard_version_id, p_scene_key,
    p_idempotency_key, attempts, secs, (select auth.uid()))
  on conflict (workspace_id, idempotency_key) do nothing returning id into jid;
  if jid is not null then
    insert into public.job_usage (workspace_id, kind) values (ws, p_kind);
  else
    select id into jid from public.jobs where workspace_id = ws and idempotency_key = p_idempotency_key;
  end if;
  return jid;
end $$;

create function public.cancel_job(p_job_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare j public.jobs;
begin
  select * into j from public.jobs where id = p_job_id for update;
  if j.id is null or not private.can_edit(j.workspace_id) then raise exception 'forbidden' using errcode = '42501'; end if;
  if j.status in ('queued', 'awaiting_approval', 'blocked') then
    update public.jobs set status = 'canceled', cancel_requested_at = now(), finished_at = now() where id = j.id;
  elsif j.status = 'running' then
    update public.jobs set cancel_requested_at = coalesce(cancel_requested_at, now()) where id = j.id;
  end if;
  perform private.audit(j.workspace_id, 'job.cancel_requested', 'jobs', j.id::text);
end $$;

create function public.worker_status()
returns table (kind public.job_kind, online integer, unavailable_reason text)
language sql stable security definer set search_path = '' as $$
  select k, count(*) filter (where not w.unavailable ? k::text)::int, max(w.unavailable->>k::text)
  from public.workers w, unnest(w.kinds) k
  where w.last_seen_at > now() - interval '45 seconds' group by k
$$;

-- RPC: jobs (worker side, service_role only) --------------------------------------------

create function public.worker_hello(p_worker text, p_kinds public.job_kind[], p_unavailable jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.workers (id, kinds, unavailable) values (p_worker, p_kinds, p_unavailable)
  on conflict (id) do update set kinds = excluded.kinds, unavailable = excluded.unavailable, last_seen_at = now()
$$;

create function public.claim_job(p_worker text, p_kinds public.job_kind[], p_lease_seconds integer default 30)
returns setof public.jobs language plpgsql security definer set search_path = '' as $$
declare j public.jobs;
begin
  -- Expired leases: finish canceled or exhausted work truthfully instead of leaving it "running".
  update public.jobs set status = 'canceled', finished_at = now(), lease_owner = null
    where status = 'running' and lease_expires_at < now() and cancel_requested_at is not null;
  update public.jobs set status = 'failed', finished_at = now(), lease_owner = null,
      error = jsonb_build_object('code', 'worker_lost', 'message', 'The worker stopped responding before this job finished.')
    where status = 'running' and lease_expires_at < now() and attempt >= max_attempts;

  select * into j from public.jobs
    where kind = any (p_kinds) and cancel_requested_at is null
      and (status = 'queued' or (status = 'running' and lease_expires_at < now()))
    order by created_at for update skip locked limit 1;
  if j.id is null then return; end if;
  return query update public.jobs set status = 'running', attempt = attempt + 1, lease_owner = p_worker,
      lease_expires_at = now() + make_interval(secs => p_lease_seconds), heartbeat_at = now(),
      started_at = coalesce(started_at, now())
    where id = j.id returning *;
end $$;

-- Returns 'ok', 'cancel' or 'lost'. A worker that sees anything but 'ok' must stop.
create function public.heartbeat_job(p_job_id uuid, p_worker text, p_attempt integer, p_lease_seconds integer default 30)
returns text language plpgsql security definer set search_path = '' as $$
declare c timestamptz;
begin
  update public.jobs set heartbeat_at = now(), lease_expires_at = now() + make_interval(secs => p_lease_seconds)
    where id = p_job_id and lease_owner = p_worker and attempt = p_attempt and status = 'running'
    returning cancel_requested_at into c;
  if not found then return 'lost'; end if;
  return case when c is null then 'ok' else 'cancel' end;
end $$;

create function public.finish_job(p_job_id uuid, p_worker text, p_attempt integer, p_status public.job_status,
  p_result jsonb default null, p_error jsonb default null, p_blocked_code text default null, p_retryable boolean default false)
returns public.job_status language plpgsql security definer set search_path = '' as $$
declare j public.jobs; need text; final public.job_status := p_status;
begin
  select * into j from public.jobs where id = p_job_id for update;
  if j.id is null or j.lease_owner is distinct from p_worker or j.attempt <> p_attempt or j.status <> 'running' then
    raise exception 'lease_lost' using errcode = '40001';
  end if;
  if p_status not in ('completed', 'failed', 'canceled', 'blocked', 'awaiting_approval') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;
  if j.cancel_requested_at is not null then final := 'canceled'; end if;
  if final = 'completed' then
    if p_result is null then raise exception 'completed_requires_result' using errcode = '22023'; end if;
    need := case j.kind when 'capture_scene' then 'scene_video' when 'process_recording' then 'scene_video' when 'synthesize_voice' then 'voice_audio'
      when 'preview_voice' then 'voice_preview' when 'render_video' then 'render_video' end;
    if need is not null and not exists (
      select 1 from public.artifacts where job_id = j.id and kind = need and verified_at is not null
    ) then raise exception 'completed_requires_verified_artifact' using errcode = '22023'; end if;
  elsif final = 'failed' and p_retryable and j.attempt < j.max_attempts then
    final := 'queued';
  end if;
  update public.jobs set status = final, lease_owner = null, lease_expires_at = null,
      result = case when final = 'completed' then p_result end,
      error = case when final in ('failed', 'queued', 'blocked') then p_error end,
      blocked_code = case when final = 'blocked' then p_blocked_code end,
      finished_at = case when final in ('queued', 'awaiting_approval') then null else now() end
    where id = j.id;
  return final;
end $$;

create function public.worker_save_storyboard(p_job_id uuid, p_worker text, p_parent_id uuid, p_storyboard jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare j public.jobs;
begin
  select * into j from public.jobs where id = p_job_id and lease_owner = p_worker and status = 'running'
    and kind in ('draft_storyboard', 'regenerate_scene');
  if j.id is null then raise exception 'lease_lost' using errcode = '40001'; end if;
  return private.insert_storyboard(j.project_id, p_parent_id, p_storyboard, 'ai', j.created_by);
end $$;

-- RPC: funding review ---------------------------------------------------------------------

create function public.submit_for_funding(p_render_id uuid, p_company text, p_website text, p_contact_name text,
  p_contact_email text, p_stage text, p_note text, p_consent boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare r public.renders; sid uuid;
begin
  select * into r from public.renders where id = p_render_id;
  if r.id is null or not private.can_edit(r.workspace_id) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_consent is not true then raise exception 'consent_required' using errcode = '22023'; end if;
  if not exists (select 1 from public.artifacts where id = r.video_artifact_id and verified_at is not null) then
    raise exception 'render_not_ready' using errcode = '22023';
  end if;
  -- The founder must be sending what they currently stand behind.
  if not exists (select 1 from public.storyboard_versions where id = r.storyboard_version_id and status = 'approved') then
    raise exception 'render_not_current' using errcode = '22023';
  end if;
  if exists (select 1 from public.funding_submissions where project_id = r.project_id and status in ('submitted', 'in_review')) then
    raise exception 'already_submitted' using errcode = '23505';
  end if;
  insert into public.funding_submissions (workspace_id, project_id, render_id, company_name, website, contact_name, contact_email, stage, note, submitted_by)
  values (r.workspace_id, r.project_id, r.id, trim(p_company), trim(p_website), trim(p_contact_name), trim(p_contact_email), p_stage, trim(p_note), (select auth.uid()))
  returning id into sid;
  perform private.audit(r.workspace_id, 'funding.submitted', 'funding_submissions', sid::text, jsonb_build_object('render_id', r.id));
  return sid;
end $$;

create function public.withdraw_funding(p_submission_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare f public.funding_submissions;
begin
  select * into f from public.funding_submissions where id = p_submission_id;
  if f.id is null or not private.can_edit(f.workspace_id) then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.funding_submissions set status = 'withdrawn' where id = f.id and status in ('submitted', 'in_review');
  perform private.audit(f.workspace_id, 'funding.withdrawn', 'funding_submissions', f.id::text);
end $$;

create function public.review_funding(p_submission_id uuid, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
declare f public.funding_submissions;
begin
  if not private.is_reviewer() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_status not in ('in_review', 'closed') then raise exception 'invalid_status' using errcode = '22023'; end if;
  update public.funding_submissions set status = p_status where id = p_submission_id and status in ('submitted', 'in_review') returning * into f;
  if f.id is null then raise exception 'forbidden' using errcode = '42501'; end if;
  perform private.audit(f.workspace_id, 'funding.' || p_status, 'funding_submissions', f.id::text);
end $$;

-- True only while the founder's submission is open; withdrawing it ends access.
create function private.reviewer_artifact_paths() returns setof text
language sql stable security definer set search_path = '' as $$
  select a.path from public.funding_submissions f
    join public.renders r on r.id = f.render_id join public.artifacts a on a.id = r.video_artifact_id
  where f.status in ('submitted', 'in_review') and private.is_reviewer()
$$;
create policy reviewer_read on public.artifacts for select to authenticated using (path in (select private.reviewer_artifact_paths()));
create policy reviewer_read on public.renders for select to authenticated using (
  (select private.is_reviewer()) and exists (select 1 from public.funding_submissions f where f.render_id = renders.id and f.status in ('submitted', 'in_review')));

create function public.am_reviewer() returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_reviewer()
$$;

-- Function privileges ------------------------------------------------------------------

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.ensure_workspace, public.save_storyboard_version, public.approve_storyboard_version,
  public.select_concept, public.enqueue_job, public.cancel_job, public.worker_status,
  public.submit_for_funding, public.withdraw_funding, public.review_funding, public.am_reviewer to authenticated;
grant execute on all functions in schema public to service_role;
revoke execute on all functions in schema private from public;
grant execute on function private.my_workspaces, private.can_edit, private.is_reviewer, private.reviewer_artifact_paths to authenticated;

-- Private storage ------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit) values
  ('artifacts', 'artifacts', false, 524288000)
  on conflict (id) do update set public = false;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('brand', 'brand', false, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
  on conflict (id) do update set public = false;

-- Raw screen recordings. Deleted by the worker once the checked copy is saved.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('recordings', 'recordings', false, 524288000, array['video/webm', 'video/mp4', 'video/quicktime'])
  on conflict (id) do update set public = false;
create policy brag_recording_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'recordings' and (storage.foldername(name))[1] in
    (select private.my_workspaces(array['owner', 'editor']::public.workspace_role[])::text));
create policy brag_reviewer_read on storage.objects for select to authenticated
  using (bucket_id = 'artifacts' and name in (select private.reviewer_artifact_paths()));

create policy brag_member_read on storage.objects for select to authenticated
  using (bucket_id in ('artifacts', 'brand', 'recordings')
    and (storage.foldername(name))[1] in (select private.my_workspaces()::text));
create policy brag_brand_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'brand' and (storage.foldername(name))[1] in
    (select private.my_workspaces(array['owner', 'editor']::public.workspace_role[])::text));
create policy brag_brand_delete on storage.objects for delete to authenticated
  using (bucket_id = 'brand' and (storage.foldername(name))[1] in
    (select private.my_workspaces(array['owner', 'editor']::public.workspace_role[])::text));
