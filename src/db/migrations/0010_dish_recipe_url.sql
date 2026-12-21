-- Ticket #92: a dish may carry the link of a recipe, an http or https
-- address (src/lib/model/recipe-url.ts). Nullable, without default: the rows
-- of the previous version have none, and the application of the previous
-- version, which knows nothing of the column, never writes it.
alter table dishes
  add column recipe_url text
  check (
    recipe_url is null
    or (
      char_length(recipe_url) <= 2048
      and recipe_url ~* '^https?://[^/?#\\]'
      and recipe_url !~ '[[:space:][:cntrl:]]'
    )
  );
