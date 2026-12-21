-- Ticket #95: a vegetable pictogram for the categories, « carrot » (Lucide).
-- Only widens the closed list: every value allowed before still is. The
-- devices of version 4 on hold an unknown pictogram as it is; the server
-- keeps to this list.
alter table categories
  drop constraint categories_icon_check,
  add constraint categories_icon_check
    check (icon in (
      'zap', 'clock', 'hourglass', 'snowflake', 'leaf', 'flame', 'star',
      'users', 'soup', 'carrot'
    ));
