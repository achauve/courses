-- Ticket #253: how many calls a session makes in a minute, and how many
-- sign-ins fail from one origin.
--
-- Only adding and loosening: the previous version of the application names
-- none of these columns, and writes only the kinds it knew.

-- The minute being counted, and the calls counted in it, for each of the two
-- sync routes. Empty until the first call.
alter table auth_sessions
  add column push_minute_at timestamptz,
  add column push_count integer not null default 0,
  add column pull_minute_at timestamptz,
  add column pull_count integer not null default 0;

-- `pair`: an address asked for from one origin. `failure`: a code or a link
-- that did not open a session, by origin. Hashes, like the others.
alter table auth_requests
  drop constraint auth_requests_kind_check,
  add constraint auth_requests_kind_check
    check (kind in ('address', 'origin', 'pair', 'failure'));
