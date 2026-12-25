-- The demo login Brag uses to record an app that needs a sign-in.
-- The password is encrypted in Vault. A signed-in user can save or remove it, never read it back.
create table private.demo_logins (
  connection_id uuid primary key,
  workspace_id uuid not null,
  login_url text not null check (char_length(login_url) <= 2048),
  username text not null check (char_length(username) between 1 and 320),
  secret_id uuid not null,
  updated_at timestamptz not null default now(),
  foreign key (connection_id, workspace_id) references public.application_connections (id, workspace_id) on delete cascade
);
revoke all on private.demo_logins from public, anon, authenticated;

create function private.drop_demo_secret() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from vault.secrets where id = old.secret_id;
  return old;
end $$;
create trigger drop_secret after delete on private.demo_logins for each row execute function private.drop_demo_secret();

-- While automatic recording is new it drives a browser only for invited accounts, not for open sign-ups.
create function private.invited(p_user uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.users u join private.invites i on i.email = lower(u.email) where u.id = p_user)
$$;
revoke all on function private.invited from public, anon, authenticated;

create function private.automation_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not private.invited(new.created_by) then raise exception 'automation_invite_only' using errcode = '42501'; end if;
  return new;
end $$;
create trigger automation_invite_only before insert on public.jobs for each row
  when (new.kind in ('rehearse_scene', 'capture_scene')) execute function private.automation_guard();

create function public.set_demo_login(p_project_id uuid, p_login_url text, p_username text, p_password text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  c public.application_connections;
  v_secret uuid;
  v_origin text := lower(substring(p_login_url from '^https?://[^/?#]+'));
begin
  select * into c from public.application_connections where project_id = p_project_id for update;
  if c.id is null or not private.can_edit(c.workspace_id) then raise exception 'forbidden' using errcode = '42501'; end if;
  if not private.invited((select auth.uid())) then raise exception 'automation_invite_only' using errcode = '42501'; end if;
  if coalesce(char_length(p_username), 0) not between 1 and 320 or coalesce(char_length(p_password), 0) not between 1 and 500
    then raise exception 'invalid_login' using errcode = '22023'; end if;
  if v_origin is null or position('@' in v_origin) > 0 or not exists (
    select 1 from public.project_briefs b, unnest(b.authorized_origins) o where b.project_id = p_project_id and lower(o) = v_origin)
    then raise exception 'origin_not_authorized' using errcode = '22023'; end if;
  select secret_id into v_secret from private.demo_logins where connection_id = c.id;
  if v_secret is null then
    v_secret := vault.create_secret(p_password, 'demo-login-' || c.id::text || '-' || gen_random_uuid()::text);
  else
    perform vault.update_secret(v_secret, p_password);
  end if;
  insert into private.demo_logins (connection_id, workspace_id, login_url, username, secret_id)
    values (c.id, c.workspace_id, p_login_url, p_username, v_secret)
    on conflict (connection_id) do update set login_url = excluded.login_url, username = excluded.username, updated_at = now();
  update public.application_connections set access_mode = 'demo_account' where id = c.id;
end $$;

create function public.remove_demo_login(p_project_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.application_connections;
begin
  select * into c from public.application_connections where project_id = p_project_id for update;
  if c.id is null or not private.can_edit(c.workspace_id) then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from private.demo_logins where connection_id = c.id;
  update public.application_connections set access_mode = 'public' where id = c.id;
end $$;

-- What the app may show: where Brag signs in and as whom. Never the password.
create function public.demo_login_info(p_project_id uuid) returns table (login_url text, username text, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select d.login_url, d.username, d.updated_at from private.demo_logins d
  join public.application_connections c on c.id = d.connection_id
  where c.project_id = p_project_id and c.workspace_id in (select private.my_workspaces())
$$;

-- Workers only.
create function public.read_demo_login(p_project_id uuid) returns table (login_url text, username text, password text)
language sql stable security definer set search_path = '' as $$
  select d.login_url, d.username, s.decrypted_secret from private.demo_logins d
  join public.application_connections c on c.id = d.connection_id
  join vault.decrypted_secrets s on s.id = d.secret_id
  where c.project_id = p_project_id
$$;

revoke all on function public.set_demo_login, public.remove_demo_login, public.demo_login_info, public.read_demo_login from public, anon, authenticated;
grant execute on function public.set_demo_login, public.remove_demo_login, public.demo_login_info to authenticated;
grant execute on function public.read_demo_login to service_role;
