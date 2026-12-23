-- Ticket #158: the shopping list in the order things were added to it.
--
-- `created_version`: a number of the version sequence, drawn when the row is
-- inserted, and never changed after. It orders the creations of a push (one
-- transaction, so one `created_at` for all), in the order of the queue of the
-- device, and the pushes between them, which the advisory lock serialises.
-- Written by the server only, like `created_at`.
--
-- Only adding, in two steps so that no existing row is filled: the column
-- first, then its default, which only rows inserted from now on take. Rows of
-- before stay empty, on the server as on the devices, and come first, by
-- `created_at`. The server of the previous version, after a rollback, does
-- not name the column: its insertions still get the default.
alter table meal_dishes add column created_version bigint;
alter table meal_dishes
  alter column created_version set default nextval('sync_version_seq');

alter table shopping_items add column created_version bigint;
alter table shopping_items
  alter column created_version set default nextval('sync_version_seq');
