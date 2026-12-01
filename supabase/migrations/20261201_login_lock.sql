-- Kontosperre nach Fehlversuchen (Brute-Force-Schutz) für die Anmeldung über die Funktion „gate“.
-- Nur die Funktion „gate“ (service_role) darf diese Tabelle/Funktionen nutzen.
-- Nach 5 Fehlversuchen: Sperre 15 Min., jede weitere Sperre doppelt so lang (max. 24 Std.).
-- Nach 24 Std. ohne Fehlversuch beginnt die Zählung neu.

create table if not exists public.login_attempts (
  username     text primary key,
  fails        int not null default 0,
  lock_level   int not null default 0,
  locked_until timestamptz,
  updated_at   timestamptz not null default now()
);
alter table public.login_attempts enable row level security;
revoke all on table public.login_attempts from public, anon, authenticated;
grant all on table public.login_attempts to service_role;

-- Restsperre in Sekunden (0 = nicht gesperrt)
create or replace function public.login_lock_status(u text)
returns int language sql stable security definer set search_path = '' as $$
  select coalesce(greatest(0, ceil(extract(epoch from (a.locked_until - now()))))::int, 0)
  from (select 1) x left join public.login_attempts a on a.username = u;
$$;

-- Fehlversuch zählen; gibt die neue Sperrdauer in Sekunden zurück (0 = noch nicht gesperrt)
create or replace function public.login_register_fail(u text)
returns int language plpgsql security definer set search_path = '' as $$
declare r public.login_attempts;
begin
  insert into public.login_attempts as a (username) values (u)
    on conflict (username) do update set updated_at = a.updated_at
    returning * into r;
  select * into r from public.login_attempts where username = u for update;
  if r.updated_at < now() - interval '24 hours' then r.fails := 0; r.lock_level := 0; end if;
  r.fails := r.fails + 1;
  if r.fails >= 5 then
    r.lock_level := r.lock_level + 1;
    r.fails := 0;
    r.locked_until := now() + least(interval '15 minutes' * power(2, r.lock_level - 1), interval '24 hours');
  end if;
  update public.login_attempts set fails = r.fails, lock_level = r.lock_level,
    locked_until = r.locked_until, updated_at = now() where username = u;
  return coalesce(greatest(0, ceil(extract(epoch from (r.locked_until - now()))))::int, 0);
end $$;

-- Erfolgreich angemeldet: Zähler löschen
create or replace function public.login_reset(u text)
returns void language sql security definer set search_path = '' as $$
  delete from public.login_attempts where username = u;
$$;

-- Server-Geheimnis (Pepper): Supabase speichert intern nicht das Passwort, sondern HMAC(Pepper, Passwort).
-- So bringt Durchprobieren direkt an /auth/v1/token nichts – nur „gate“ kennt den Pepper.
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'login_pepper') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'base64'), 'login_pepper', 'StreamTV: Pepper für Konto-Passwörter (gate)');
  end if;
end $$;

create or replace function public.login_pepper()
returns text language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'login_pepper' limit 1;
$$;

revoke all on function public.login_lock_status(text), public.login_register_fail(text),
  public.login_reset(text), public.login_pepper() from public, anon, authenticated;
grant execute on function public.login_lock_status(text), public.login_register_fail(text),
  public.login_reset(text), public.login_pepper() to service_role;
