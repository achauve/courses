-- Ticket #180: a dish moved to another meal is deleted from the first one and
-- created in the other. `moved_to`: with that deletion, the row of the dish in
-- the meal it went to. The server reads it to make follow what another device,
-- which had not received the move, does on the articles of the dish.
--
-- Only adding: empty for every write of before and for any other write. The
-- server of the previous version, after a rollback, does not name the column.
-- No foreign key, like the other identifiers of the journal.
alter table sync_journal add column moved_to uuid;

create index sync_journal_moved_to_idx on sync_journal (moved_to)
  where moved_to is not null;
