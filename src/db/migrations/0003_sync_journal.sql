-- Journal of the writes received from the devices (ticket #18, ADR 0001
-- § 6.1 and § 6.2). One row per mutation processed, whatever its outcome.
--
-- It serves three purposes:
--   * idempotence: a mutation already in the journal is never applied twice;
--   * conflict detection, field by field: "has this field been written by
--     another device since the version this device knew?";
--   * audit trail.
create table sync_journal (
  seq bigint generated always as identity primary key,
  -- Identifier given by the device: the idempotence key.
  mutation_id uuid not null unique,
  user_id uuid not null,
  device_id uuid not null,
  -- Row the mutation was aimed at (name of the table in the catalogue).
  table_name text not null,
  row_id uuid not null,
  -- For a row owned by another one (an ingredient of a dish): its parent.
  -- A write in a child counts as a change of the parent when a deletion of
  -- the parent is checked for conflicts.
  parent_id uuid,
  type text not null check (type in ('create', 'update', 'delete')),
  -- Fields the mutation really changed, with the value written.
  fields jsonb not null,
  -- Version of the row the device knew when the gesture was made.
  base_version bigint not null check (base_version >= 0),
  -- Highest version the device had received, all rows together.
  known_version bigint not null check (known_version >= 0),
  outcome text not null check (outcome in ('applied', 'conflict', 'rejected')),
  conflict_kind text check (conflict_kind in ('edit', 'delete')),
  -- Row that carries the conflict mention, when there is one: the copy, the
  -- row kept against a deletion, or its parent.
  conflict_table text,
  conflict_row_id uuid,
  -- Row that was written: the row aimed at, or the copy that keeps a
  -- set-aside version. Empty when nothing was written.
  written_row_id uuid,
  -- Version the written row received. Empty when nothing was written.
  server_version bigint,
  -- Why a rejected mutation was refused.
  reason text,
  -- When the gesture was made, on the clock of the device.
  acted_at timestamptz not null,
  received_at timestamptz not null default now(),
  check ((outcome = 'conflict') = (conflict_kind is not null)),
  check ((written_row_id is null) = (server_version is null))
);

create index sync_journal_written_row_idx
  on sync_journal (written_row_id, server_version);
create index sync_journal_parent_idx
  on sync_journal (parent_id, server_version) where parent_id is not null;
