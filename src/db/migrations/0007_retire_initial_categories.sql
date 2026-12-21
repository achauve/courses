-- Ticket #81: the household starts with Rapide and Froid only.
--
-- Normal and Long (inserted by 0002, styled by 0004; RETIRED_INITIAL_CATEGORIES
-- in src/lib/model/initial-data.ts, a unit test checks that both lists stay
-- identical) are deleted logically, the way a deletion made in the
-- application is:
--   * the trigger gives each one a new server version: every device loses
--     it at its next pull;
--   * the journal records the deletion: a device still on the previous
--     version of the application that changes one of them before its next
--     pull keeps it alive, flagged, as after any deletion it had not seen
--     (ADR 0001, § 6.2, condition 2), instead of writing into a deleted row.
--
-- Nothing the household made its own is deleted. A category stays, untouched,
-- when it is already deleted, has another label, hue or pictogram than at
-- the start, carries a conflict mention or has a live copy in conflict, or
-- is the category of a live dish.

-- Versions are given in the order of commit, like for a push (docs/sync.md):
-- same lock as SYNC_LOCK in src/server/sync/push.ts. The previous version of
-- the application keeps serving while the migrations run.
select pg_advisory_xact_lock(4930918);

with retired as (
  select
    category.id,
    category.server_version as base_version,
    (select last_value from sync_version_seq) as known_version
  from categories as category
  join (values
    ('05646bcd-1220-5951-84eb-739e380ad586'::uuid, 'Normal', 'sand', 'clock'),
    ('6b62d9e7-2179-5ae0-8bec-f51736bfac18'::uuid, 'Long', 'clay', 'hourglass')
  ) as initial (id, label, color, icon)
    on initial.id = category.id
    and initial.label = category.label
    and initial.color = category.color
    and initial.icon is not distinct from category.icon
  where category.deleted_at is null
    and category.conflict_kind is null
    and not exists (
      select 1 from categories as copy
      where copy.conflict_of = category.id and copy.deleted_at is null
    )
    and not exists (
      select 1
      from dish_categories as link
      join dishes as dish on dish.id = link.dish_id
      where link.category_id = category.id
        and link.deleted_at is null
        and dish.deleted_at is null
    )
  for update of category
),
deleted as (
  update categories as category
  set deleted_at = now()
  from retired
  where category.id = retired.id
  returning
    category.id,
    category.server_version,
    retired.base_version,
    retired.known_version
)
-- Recorded under the nil identifier, as user and device: no member has it
-- (a conflict then names nobody) and no device sends it.
insert into sync_journal (
  mutation_id, user_id, device_id, table_name, row_id, parent_id, type,
  fields, base_version, known_version, outcome, written_row_id,
  server_version, acted_at
)
select
  md5('retire-initial-category:' || id::text)::uuid,
  '00000000-0000-0000-0000-000000000000',
  '00000000-0000-0000-0000-000000000000',
  'categories',
  id,
  null,
  'delete',
  '{}'::jsonb,
  base_version,
  known_version,
  'applied',
  id,
  server_version,
  now()
from deleted;
