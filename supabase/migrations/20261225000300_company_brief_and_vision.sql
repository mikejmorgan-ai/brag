-- What the founder wants from this video (spoken or typed, beta), and the answer their own AI wrote for Brag.
alter table public.project_briefs
  add column vision text not null default '' check (char_length(vision) <= 5000),
  add column surprise_me boolean not null default false,
  add column source_brief text not null default '' check (char_length(source_brief) <= 40000);
grant update (vision, surprise_me, source_brief) on public.project_briefs to authenticated;
