-- Ticket #220: a member disconnects one of their devices from another one.
-- That device empties itself when it next comes, and this mark is what tells
-- it to: the only thing that does. Any other session that ended (expired,
-- replaced, its member taken out) leaves the mark false, and its device locks
-- without losing anything.
--
-- Only adding: the previous version of the application does not name the
-- column, and refuses the session as revoked.
alter table auth_sessions
  add column wipe_requested boolean not null default false,
  add constraint auth_sessions_wipe_only_revoked
    check (not wipe_requested or revoked_at is not null);
