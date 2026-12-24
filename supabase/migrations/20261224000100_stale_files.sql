-- Deleting a project removes its rows, but Postgres can't remove the files themselves. The media worker asks
-- this function which stored files belong to nothing and deletes them through the storage API.
-- Rollback: drop function public.stale_files(integer);
create function public.stale_files(p_limit integer default 500)
returns table (bucket text, path text)
language sql stable security definer set search_path = '' as $$
  select o.bucket_id, o.name from storage.objects o
  where o.bucket_id in ('artifacts', 'recordings')
    and (
      -- Paths are <workspace>/<project>/... Anything shaped differently is left alone.
      (split_part(o.name, '/', 2) ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        and not exists (select 1 from public.projects p where p.id::text = split_part(o.name, '/', 2) and p.workspace_id::text = split_part(o.name, '/', 1)))
      -- Raw uploads are erased after checking. One that is still here a week later was abandoned.
      or (o.bucket_id = 'recordings' and o.created_at < now() - interval '7 days'
        and not exists (select 1 from public.jobs j where j.status in ('queued', 'running') and j.payload->>'uploadPath' = o.name))
    )
  order by o.created_at limit least(greatest(p_limit, 1), 1000)
$$;
revoke execute on function public.stale_files(integer) from public, anon, authenticated;
grant execute on function public.stale_files(integer) to service_role;
