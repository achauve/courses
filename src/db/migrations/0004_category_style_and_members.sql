-- Ticket #48: the hue and pictogram of a category, and the names of the
-- people who sync.

-- Hue of the tag, one of the six of the palette, and an optional pictogram
-- (CATEGORY_COLORS and CATEGORY_ICONS in src/lib/model/schema.ts).
alter table categories
  add column color text,
  add column icon text;

-- The initial categories get the hue and pictogram of the mockups
-- (INITIAL_CATEGORIES in src/lib/model/initial-data.ts; a unit test checks
-- that both lists stay identical).
update categories as category
set color = style.color, icon = style.icon
from (values
  ('d55b12ae-9fa2-5eaf-a8ce-46d00bd05c8d'::uuid, 'honey', 'zap'),
  ('05646bcd-1220-5951-84eb-739e380ad586'::uuid, 'sand', 'clock'),
  ('6b62d9e7-2179-5ae0-8bec-f51736bfac18'::uuid, 'clay', 'hourglass'),
  ('13dc479f-b873-56c0-8ef4-d0e9bc2d5613'::uuid, 'sky', 'snowflake')
) as style (id, color, icon)
where category.id = style.id;

-- Categories created by the household so far: the hues in turn, without
-- pictogram.
update categories as category
set color = (array['sage', 'sand', 'clay', 'sky', 'plum', 'honey'])[
  1 + (ranked.position - 1) % 6
]
from (
  select id, row_number() over (order by created_at, id) as position
  from categories
  where color is null
) as ranked
where category.id = ranked.id;

alter table categories
  alter column color set not null,
  add constraint categories_color_check
    check (color in ('sage', 'sand', 'clay', 'sky', 'plum', 'honey')),
  add constraint categories_icon_check
    check (icon in (
      'zap', 'clock', 'hourglass', 'snowflake', 'leaf', 'flame', 'star',
      'users', 'soup'
    ));

-- People seen by the sync routes, with the name their session gives. Read by
-- the devices to name the author of a conflict ("Conflit · Camille").
-- Not synchronised as a table: the pull answers it whole. The accounts of
-- ticket #10 will be the source of these names.
create table members (
  id uuid primary key,
  display_name text not null
    check (char_length(btrim(display_name)) between 1 and 120),
  updated_at timestamptz not null default now()
);
