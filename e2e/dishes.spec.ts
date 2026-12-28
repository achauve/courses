import { expect, test, type Locator, type Page } from "./fixtures";

import { onlyOn } from "./one-browser";
import { press } from "./press";
import { visitAndWaitForServiceWorker } from "./service-worker";

// The list of dishes shows below 1024 px; from 1024 px, the table
// (`dishes-table.spec.ts`). On the computer project, a narrower window.
test.beforeEach(async ({ page }) => {
  const { width, height } = page.viewportSize()!;
  if (width >= 1024) await page.setViewportSize({ width: 1000, height });
});

const dishRows = (page: Page) =>
  page.getByRole("list", { name: "Plats" }).getByRole("button");

const dishRow = (page: Page, name: string) =>
  dishRows(page).filter({ hasText: name });

/** The ingredients of a form, with their store, in order. */
const ingredientStores = (form: Locator) =>
  form
    .getByRole("button", { name: /^Magasin de / })
    .evaluateAll((buttons) =>
      buttons.map((button) => button.getAttribute("aria-label")),
    );

const ingredientLabels = (form: Locator) =>
  form
    .getByRole("textbox", { name: /^Ingrédient \d+$/ })
    .evaluateAll((inputs) =>
      inputs.map((input) => (input as HTMLInputElement).value),
    );

async function openNewDishForm(page: Page, button: string) {
  await press(page.getByRole("button", { name: button }));
  const form = page.getByRole("dialog", { name: "Nouveau plat" });
  await expect(form.getByRole("textbox", { name: "Nom" })).toBeFocused();
  return form;
}

async function addIngredient(form: Locator, label: string) {
  const draft = form.getByRole("textbox", { name: "Nouvel ingrédient" });
  await draft.fill(label);
  await draft.press("Enter");
  await expect(draft).toHaveValue("");
  await expect(draft).toBeFocused();
}

/** Opens the store picker of a line and creates a store from it. */
async function createStore(
  page: Page,
  form: Locator,
  line: string,
  store: string,
) {
  await press(form.getByRole("button", { name: `Magasin de ${line} :` }));
  await page.getByRole("textbox", { name: "Nouveau magasin" }).fill(store);
  await press(page.getByRole("button", { name: "Ajouter", exact: true }));
  await expect(
    form.getByRole("button", { name: `Magasin de ${line} : ${store}` }),
  ).toBeVisible();
}

/**
 * Takes a line with the keyboard. The line follows the keyboard one timer
 * tick after the key, and the form waits as long before it listens to Escape
 * again: a person cannot be that fast, a test can.
 */
async function takeLine(page: Page, handle: Locator) {
  await handle.focus();
  await page.keyboard.press("Space");
  await expect(handle).toHaveAttribute("aria-pressed", "true");
  await nextTick(page);
}

const nextTick = (page: Page) =>
  page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));

async function saveForm(page: Page, form: Locator) {
  await press(form.getByRole("button", { name: "Enregistrer", exact: true }));
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

/** A dish of the list opens straight in its form. */
async function openEditForm(page: Page, name: string) {
  await press(
    page.getByRole("button", { name: `Modifier ${name}`, exact: true }),
  );
  const form = page.getByRole("dialog", { name: "Modifier le plat" });
  await expect(form).toBeVisible();
  return form;
}

/**
 * The life of a dish, from an empty notebook: create it with ingredients and
 * stores, find it by search and by filter, change it, delete it.
 */
// Until accounts exist (#10), the server refuses every sync on a production
// build: changes stay on the device, and the list marks them as waiting.
async function dishJourney(page: Page) {
  const pageErrors: Error[] = [];
  page.on("pageerror", (error) => pageErrors.push(error));

  await page.goto("/plats");
  await expect(
    page.getByRole("heading", { name: "Votre carnet de plats est vide" }),
  ).toBeVisible();

  // Create a dish; the stores are created on the way.
  let form = await openNewDishForm(page, "Ajouter un premier plat");
  await form.getByRole("textbox", { name: "Nom" }).fill("Gratin dauphinois");
  await form.getByRole("textbox", { name: "Nom" }).press("Enter");
  await addIngredient(form, "Pommes de terre");
  await expect(
    form.getByRole("button", { name: "Magasin de Pommes de terre : aucun" }),
  ).toBeVisible();
  await createStore(page, form, "Pommes de terre", "Marché");
  // Each new line takes the store of the previous one.
  await addIngredient(form, "Ail");
  await expect(
    form.getByRole("button", { name: "Magasin de Ail : Marché" }),
  ).toBeVisible();
  await addIngredient(form, "Crème fraîche");
  await createStore(page, form, "Crème fraîche", "Supermarché");
  await addIngredient(form, "Lait");
  await expect(
    form.getByRole("button", { name: "Magasin de Lait : Supermarché" }),
  ).toBeVisible();
  // The starting set has Rapide and Froid only: the household adds its own.
  const categories = form.getByRole("group", { name: "Catégories" });
  await press(categories.getByRole("button", { name: "Nouvelle catégorie" }));
  const category = categories.getByRole("textbox", {
    name: "Nom de la nouvelle catégorie",
  });
  await category.fill("Au four");
  await category.press("Enter");
  await expect(
    categories.getByRole("button", { name: "Au four", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await saveForm(page, form);

  await expect(dishRows(page)).toHaveText([
    /^Gratin dauphinois(?:Modification en attente d’envoi)?Au four4 ingrédients$/,
  ]);

  // A second dish, with a store chosen among the existing ones.
  form = await openNewDishForm(page, "Nouveau plat");
  await form.getByRole("textbox", { name: "Nom" }).fill("Salade verte");
  await addIngredient(form, "Batavia");
  await press(form.getByRole("button", { name: "Magasin de Batavia : aucun" }));
  await press(page.getByRole("radio", { name: "Marché", exact: true }));
  await expect(
    form.getByRole("button", { name: "Magasin de Batavia : Marché" }),
  ).toBeVisible();
  await press(form.getByRole("button", { name: "Froid", exact: true }));
  await press(form.getByRole("button", { name: "Rapide", exact: true }));
  // A main by default; this one is a starter.
  const course = form.getByRole("group", { name: "Type" });
  await expect(course.getByRole("radio", { name: "Plat" })).toBeChecked();
  await press(course.getByText("Entrée", { exact: true }));
  await expect(course.getByRole("radio", { name: "Entrée" })).toBeChecked();
  // The link of its recipe: only a web address.
  const recipe = form.getByRole("textbox", { name: "Lien de la recette" });
  await recipe.fill("javascript:alert(1)");
  await press(form.getByRole("button", { name: "Enregistrer", exact: true }));
  await expect(form.getByRole("alert")).toHaveText(
    "Seules les adresses web en http:// ou https:// sont acceptées.",
  );
  await expect(recipe).toBeFocused();
  await recipe.fill("www.example.test/salade");
  await saveForm(page, form);

  await expect(dishRows(page)).toHaveText([
    /^Gratin dauphinois/,
    /^Salade verte/,
  ]);
  await expect(page.getByText("2 plats", { exact: true })).toBeVisible();

  // Find it by search, without accents nor capitals.
  const search = page.getByRole("searchbox", { name: "Rechercher un plat" });
  await search.fill("GRAT");
  await expect(dishRows(page)).toHaveText([/^Gratin dauphinois/]);
  await expect(page.getByText("1 plat sur 2")).toBeVisible();
  await search.fill("tajine");
  await expect(
    page.getByRole("heading", { name: "Aucun plat nommé « tajine »" }),
  ).toBeVisible();
  await press(page.getByRole("button", { name: "Effacer la recherche" }));
  await expect(dishRows(page)).toHaveCount(2);

  // Find it by filter: several categories, a dish needs them all (#154).
  const filter = page.getByRole("group", { name: "Filtrer par catégorie" });
  const categoryChip = (name: string) =>
    filter.getByRole("button", { name, exact: true });
  await press(categoryChip("Au four"));
  await expect(dishRows(page)).toHaveText([/^Gratin dauphinois/]);
  await press(categoryChip("Froid"));
  await expect(
    page.getByRole("heading", {
      // In the order of the chips, not of the touches.
      name: "Aucun plat dans « Froid » et « Au four »",
    }),
  ).toBeVisible();
  await press(categoryChip("Au four"));
  await expect(dishRows(page)).toHaveText([/^Salade verte/]);
  await press(categoryChip("Rapide"));
  await expect(dishRows(page)).toHaveText([/^Salade verte/]);
  await expect(categoryChip("Rapide")).toHaveAttribute("aria-pressed", "true");
  await expect(categoryChip("Froid")).toHaveAttribute("aria-pressed", "true");
  await expect(categoryChip("Au four")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await press(categoryChip("Tous"));
  await expect(dishRows(page)).toHaveCount(2);
  await expect(categoryChip("Froid")).toHaveAttribute("aria-pressed", "false");

  // And by course: the starter says so, the main does not.
  await expect(dishRows(page)).toHaveText([
    /^Gratin dauphinois(?:Modification en attente d’envoi)?Au four/,
    /^Salade verte(?:Modification en attente d’envoi)?EntréeRapideFroid/,
  ]);
  const courses = page.getByRole("group", { name: "Filtrer par type" });
  await press(courses.getByRole("button", { name: "Entrées", exact: true }));
  await expect(dishRows(page)).toHaveText([/^Salade verte/]);
  await press(courses.getByRole("button", { name: "Desserts", exact: true }));
  await expect(
    page.getByRole("heading", { name: "Aucun plat parmi les desserts" }),
  ).toBeVisible();
  await press(page.getByRole("button", { name: "Tout afficher" }));
  await expect(dishRows(page)).toHaveCount(2);

  // Open it, in its form at once: ingredients and their store.
  form = await openEditForm(page, "Gratin dauphinois");
  expect(await ingredientStores(form)).toEqual([
    "Magasin de Pommes de terre : Marché",
    "Magasin de Ail : Marché",
    "Magasin de Crème fraîche : Supermarché",
    "Magasin de Lait : Supermarché",
  ]);

  // Change it: name, a label, a deletion, the order of the lines.
  await form.getByRole("textbox", { name: "Nom" }).fill("Gratin de mamie");
  await form
    .getByRole("textbox", { name: "Ingrédient 3" })
    .fill("Crème entière");
  await press(form.getByRole("button", { name: "Supprimer Lait" }));
  // With the menu of the handle…
  await press(form.getByRole("button", { name: "Déplacer Ail" }));
  await press(page.getByRole("menuitem", { name: "Monter" }));
  expect(await ingredientLabels(form)).toEqual([
    "Ail",
    "Pommes de terre",
    "Crème entière",
  ]);
  // …and with the keyboard: Space takes the line, the arrows move it.
  const handle = form.getByRole("button", { name: "Déplacer Ail" });
  await takeLine(page, handle);
  await page.keyboard.press("ArrowDown");
  await expect(page.getByText("Ail, position 2 sur 3")).toHaveCount(1);
  await page.keyboard.press("ArrowDown");
  await expect(page.getByText("Ail, position 3 sur 3")).toHaveCount(1);
  await page.keyboard.press("Space");
  await expect
    .poll(() => ingredientLabels(form))
    .toEqual(["Pommes de terre", "Crème entière", "Ail"]);
  await saveForm(page, form);

  await expect(dishRows(page)).toHaveText([
    /^Gratin de mamie(?:Modification en attente d’envoi)?Au four3 ingrédients$/,
    /^Salade verte/,
  ]);
  // From the keyboard too: Enter on the line opens its form.
  await page
    .getByRole("button", { name: "Modifier Gratin de mamie", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  form = page.getByRole("dialog", { name: "Modifier le plat" });
  await expect(form.getByRole("textbox", { name: "Nom" })).toHaveValue(
    "Gratin de mamie",
  );
  expect(await ingredientStores(form)).toEqual([
    "Magasin de Pommes de terre : Marché",
    "Magasin de Crème entière : Supermarché",
    "Magasin de Ail : Marché",
  ]);
  await press(form.getByRole("button", { name: "Fermer sans enregistrer" }));
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Leaving with changes asks first.
  form = await openEditForm(page, "Salade verte");
  await form.getByRole("textbox", { name: "Nom" }).fill("Salade composée");
  await press(form.getByRole("button", { name: "Annuler" }));
  await press(
    page
      .getByRole("alertdialog", { name: "Quitter sans enregistrer ?" })
      .getByRole("button", { name: "Quitter" }),
  );
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(dishRow(page, "Salade verte")).toBeVisible();

  // Everything is on the device: it survives a reload.
  await page.reload();
  await expect(dishRows(page)).toHaveText([
    /^Gratin de mamie/,
    /^Salade verte/,
  ]);
  // The link too, completed with https, and ready to open.
  form = await openEditForm(page, "Salade verte");
  await expect(
    form.getByRole("textbox", { name: "Lien de la recette" }),
  ).toHaveValue("https://www.example.test/salade");
  const open = form.getByRole("link", {
    name: "Ouvrir la recette, dans un nouvel onglet",
  });
  await expect(open).toHaveAttribute("href", "https://www.example.test/salade");
  await expect(open).toHaveAttribute("target", "_blank");
  await expect(open).toHaveAttribute("rel", "noopener noreferrer");
  await press(form.getByRole("button", { name: "Fermer sans enregistrer" }));
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Delete it, after a confirmation.
  form = await openEditForm(page, "Gratin de mamie");
  await press(form.getByRole("button", { name: "Supprimer ce plat" }));
  const question = page.getByRole("alertdialog", {
    name: "Supprimer « Gratin de mamie » ?",
  });
  await expect(question).toContainText(
    "Ce plat n’est prévu dans aucun repas à venir.",
  );
  await press(question.getByRole("button", { name: "Supprimer" }));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(dishRows(page)).toHaveText([/^Salade verte/]);
  await expect(page.getByText("1 plat", { exact: true })).toBeVisible();

  expect(pageErrors).toEqual([]);
}

test("a dish is created, found, changed and deleted, without network", async ({
  page,
  context,
}) => {
  await visitAndWaitForServiceWorker(page);
  await context.setOffline(true);

  await dishJourney(page);

  // Nothing has been sent: the changes wait on the device.
  await expect(
    page.locator("[data-pending-changes]").first(),
  ).not.toHaveAttribute("data-pending-changes", "0");
});

test("the link of a recipe opens in a new tab, out of the application", async ({
  page,
  context,
}) => {
  // No real address: the page of the recipe is played by the test.
  await context.route("https://recettes.example.test/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<title>Tajine</title>" }),
  );
  await page.goto("/plats");
  const form = await openNewDishForm(page, "Ajouter un premier plat");
  await form.getByRole("textbox", { name: "Nom" }).fill("Tajine");
  await form
    .getByRole("textbox", { name: "Lien de la recette" })
    .fill("https://recettes.example.test/tajine");
  await saveForm(page, form);

  const edit = await openEditForm(page, "Tajine");
  const popup = page.waitForEvent("popup");
  await press(
    edit.getByRole("link", {
      name: "Ouvrir la recette, dans un nouvel onglet",
    }),
  );
  const recipe = await popup;
  await recipe.waitForLoadState();
  expect(recipe.url()).toBe("https://recettes.example.test/tajine");
  // noopener: the recipe cannot reach the application.
  expect(await recipe.evaluate(() => window.opener)).toBeNull();
  // The application stays where it was.
  await expect(edit).toBeVisible();
});

test(
  "the form requires a name and keeps what was typed",
  onlyOn("chromium", "a matter of keyboard: the computer"),
  async ({ page }) => {
    await page.goto("/plats");
    const form = await openNewDishForm(page, "Ajouter un premier plat");
    await addIngredient(form, "Potiron");

    await press(form.getByRole("button", { name: "Enregistrer", exact: true }));

    await expect(form.getByRole("alert")).toHaveText("Donnez un nom au plat.");
    await expect(form.getByRole("textbox", { name: "Nom" })).toBeFocused();
    expect(await ingredientLabels(form)).toEqual(["Potiron"]);

    // Escape closes what is on top, one thing at a time: the store picker…
    await press(form.getByRole("button", { name: "Magasin de Potiron :" }));
    // The picker is ready once the focus is on the store of the line.
    await expect(
      page.getByRole("radio", { name: "Sans magasin" }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("radio", { name: "Sans magasin" })).toHaveCount(
      0,
    );
    await expect(form).toBeVisible();
    // …or the move of a line started with the keyboard.
    const handle = form.getByRole("button", { name: "Déplacer Potiron" });
    await takeLine(page, handle);
    await page.keyboard.press("Escape");
    await expect(handle).not.toHaveAttribute("aria-pressed", "true");
    await expect(form).toBeVisible();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await nextTick(page);

    // On the form itself, Escape asks before losing the ingredient.
    await page.keyboard.press("Escape");
    await press(
      page
        .getByRole("alertdialog", { name: "Quitter sans enregistrer ?" })
        .getByRole("button", { name: "Continuer la saisie" }),
    );
    await expect(form).toBeVisible();
    expect(await ingredientLabels(form)).toEqual(["Potiron"]);
  },
);

test("ingredients are chained with the « + », which stays under the finger", async ({
  page,
}) => {
  await page.goto("/plats");
  const form = await openNewDishForm(page, "Ajouter un premier plat");
  await form.getByRole("textbox", { name: "Nom" }).fill("Tarte aux pommes");
  const add = form.getByRole("button", { name: "Ajouter l’ingrédient" });
  const draft = form.getByRole("textbox", { name: "Nouvel ingrédient" });
  // Empty, the line takes the cursor and nothing else.
  await press(add);
  await expect(draft).toBeFocused();
  expect(await ingredientLabels(form)).toEqual([]);

  const labels = ["Pâte brisée", "Pommes", "Cannelle", "Beurre", "Sucre"];
  await draft.evaluate((field) => {
    field.addEventListener("blur", () => (field.dataset.left = "true"));
  });
  for (const [index, label] of labels.entries()) {
    await page.keyboard.type(label);
    const before = await add.boundingBox();
    await press(add);
    await expect(draft).toHaveValue("");
    await expect(draft).toBeFocused();
    const after = await add.boundingBox();
    // The first lines may fit without scrolling the form. After them, the
    // list scrolls and the button does not move.
    if (index >= 2) {
      expect(Math.abs(after!.y - before!.y)).toBeLessThanOrEqual(1);
    }
  }
  await expect(form.getByText("Sucre ajouté, 5 ingrédients")).toBeAttached();
  // The keyboard of the phone would have closed.
  await expect(draft).not.toHaveAttribute("data-left");
  await saveForm(page, form);

  const saved = await openEditForm(page, "Tarte aux pommes");
  expect(await ingredientLabels(saved)).toEqual(labels);
});

test("a line of the form is moved by dragging its handle", async ({ page }) => {
  await page.goto("/plats");
  const form = await openNewDishForm(page, "Ajouter un premier plat");
  await addIngredient(form, "Un");
  await addIngredient(form, "Deux");
  await addIngredient(form, "Trois");

  // The mouse only reaches what is on screen: on a short screen the lines
  // sit below the fold of the form, under the name, course and link.
  const first = form.getByRole("button", { name: "Déplacer Un" });
  const last = form.getByRole("button", { name: "Déplacer Trois" });
  await last.scrollIntoViewIfNeeded();
  await expect(first).toBeInViewport();
  await expect(last).toBeInViewport();
  const from = await first.boundingBox();
  const to = await last.boundingBox();
  await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2);
  await page.mouse.down();
  await page.mouse.move(to!.x + to!.width / 2, to!.y + to!.height / 2 + 4, {
    steps: 12,
  });
  // Release once the line shows at its new place, as a finger would. dnd-kit
  // drops on the target of the last rendered move: released before React has
  // rendered the last moves (a slow run), the line would land one row short.
  await expect(
    page.getByRole("status").filter({ hasText: /^Un, position 3 sur 3$/ }),
  ).toBeAttached();
  await page.mouse.up();

  await expect
    .poll(() => ingredientLabels(form))
    .toEqual(["Deux", "Trois", "Un"]);
  // The drag did not open the menu of the handle.
  await expect(page.getByRole("menu")).toHaveCount(0);
});
