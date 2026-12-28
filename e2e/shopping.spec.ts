import { expect, test, type Page } from "./fixtures";

import { mealLabel } from "../src/features/shopping/shopping-text";
import { addDishLabel } from "../src/features/week/week-text";
import { addDays, toCivilDate } from "../src/lib/model/dates";
import { buildDemoData } from "../src/lib/model/demo-data";

import { fillLocalDb, readLocalDb } from "./local-db";
import { readRows } from "./local-rows";
import { onlyOn } from "./one-browser";
import { press } from "./press";
import { visitAndWaitForServiceWorker } from "./service-worker";

const today = toCivilDate(new Date());

/**
 * Waits until exactly these stores are folded in the local database. A store
 * folds on the screen before the setting is written: a reload right after the
 * gesture can come first, and the fold is lost (ticket #293).
 */
async function expectFoldedStoresSaved(page: Page, names: string[]) {
  const labels = new Map([["none", "Sans magasin"]]);
  for (const { id, label } of buildDemoData(today).stores) {
    labels.set(id, label);
  }
  await expect
    .poll(async () => {
      const { meta } = await readLocalDb(page);
      const setting = meta.find(
        ({ key }) => key === "setting:shopping.folded-stores",
      );
      const keys = JSON.parse(String(setting?.value ?? "[]")) as string[];
      return keys.map((key) => labels.get(key) ?? key).sort();
    })
    .toEqual([...names].sort());
}

test("the list is checked, completed and sorted in the shop, without network", async ({
  page,
  context,
}) => {
  await visitAndWaitForServiceWorker(page);
  await fillLocalDb(page, buildDemoData(today));
  await context.setOffline(true);
  await page.goto("/courses");

  const navigation = page.getByRole("navigation", {
    name: "Navigation principale",
  });
  await expect(
    navigation.getByRole("link", { name: /^Courses\s+32 articles à acheter$/ }),
  ).toBeVisible();

  const section = (name: string) =>
    page.getByRole("region", { name: new RegExp(`^${name}`) });
  const toBuy = (store: string) =>
    page.getByRole("list", { name: `À acheter · ${store}` });
  const taken = (store: string) =>
    page.getByRole("list", { name: `Pris · ${store}` });

  // Check, then uncheck: the whole line is the target.
  await press(toBuy("Marché").getByRole("checkbox", { name: /^Citron/ }));
  await expect(
    taken("Marché").getByRole("checkbox", { name: /^Citron/ }),
  ).toBeChecked();
  await expect(
    navigation.getByRole("link", { name: /^Courses\s+31 articles à acheter$/ }),
  ).toBeVisible();
  await press(taken("Marché").getByRole("checkbox", { name: /^Citron/ }));
  await expect(
    toBuy("Marché").getByRole("checkbox", { name: /^Citron/ }),
  ).not.toBeChecked();

  // Added by hand, one after the other.
  const field = page.getByRole("combobox", { name: "Nouvel article" });
  await field.fill("Piles AAA");
  await field.press("Enter");
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();
  await expect(
    section("Sans magasin").getByRole("checkbox", { name: /^Piles AAA/ }),
  ).toContainText("Ajouté à la main");

  // Moved for this time, then put back.
  await press(
    section("Marché").getByRole("button", { name: "Options pour Ail" }),
  );
  await press(
    page
      .getByRole("dialog", { name: "Ail" })
      .getByRole("radio", { name: "Boulangerie" }),
  );
  await expect(
    toBuy("Boulangerie").getByRole("checkbox", { name: /^Ail/ }),
  ).toContainText("Déplacé depuis Marché");
  await press(page.getByRole("button", { name: "Annuler" }));
  await expect(
    toBuy("Marché").getByRole("checkbox", { name: /^Ail/ }),
  ).toBeVisible();

  // A store where everything is taken folds; the taken articles hide.
  await press(
    toBuy("Boulangerie").getByRole("checkbox", { name: /^Pain de campagne/ }),
  );
  await expect(
    section("Boulangerie").getByRole("button", { name: /Tout est pris · 2/ }),
  ).toHaveAttribute("aria-expanded", "false");
  await press(toBuy("Marché").getByRole("checkbox", { name: /^Carottes/ }));
  await expect(taken("Marché")).toBeVisible();
  await press(page.getByRole("button", { name: "Masquer les articles pris" }));
  await expect(taken("Marché")).toBeHidden();

  // Everything stays on the device.
  await page.reload();
  await expect(
    section("Sans magasin").getByRole("checkbox", { name: /^Piles AAA/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Masquer les articles pris" }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    section("Boulangerie").getByRole("button", { name: /Tout est pris · 2/ }),
  ).toBeVisible();
});

test(
  "an article typed by hand is deleted at once, and « Annuler » puts it back, without network",
  onlyOn("webkit", "its rule is tested lower down; the household uses iPhones"),
  async ({ page, context }) => {
    await visitAndWaitForServiceWorker(page);
    await fillLocalDb(page, buildDemoData(today));
    await context.setOffline(true);
    await page.goto("/courses");

    const toBuy = page.getByRole("list", { name: "À acheter · Supermarché" });
    const article = toBuy.getByRole("checkbox", { name: /^Papier toilette/ });
    await expect(article).toBeVisible();

    // No confirmation (#123).
    await press(
      page.getByRole("button", { name: "Options pour Papier toilette" }),
    );
    await press(page.getByRole("button", { name: "Supprimer l’article" }));
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(article).toHaveCount(0);
    await expect(
      page.getByText("« Papier toilette » supprimé de la liste."),
    ).toBeVisible();

    await press(page.getByRole("button", { name: "Annuler" }));
    await expect(article).toBeVisible();
    await expect(article).not.toBeChecked();
    await expect(article).toBeFocused();

    // Kept on the device: a reload shows it.
    await page.reload();
    await expect(article).toBeVisible();
  },
);

test(
  "an article of the menu is taken out of the list, the menu keeps its dish, without network (ticket #159)",
  onlyOn("webkit", "its rule is tested lower down; the household uses iPhones"),
  async ({ page, context }) => {
    // In the demo week, tomorrow has a dinner and no lunch.
    const tomorrow = addDays(today, 1);
    await visitAndWaitForServiceWorker(page);
    await fillLocalDb(page, buildDemoData(today));
    await context.setOffline(true);
    await page.reload();

    // A dish without ingredient, planned for tomorrow's lunch.
    await press(
      page.getByRole("button", { name: addDishLabel(tomorrow, "lunch") }),
    );
    const picker = page.getByRole("dialog", { name: "Ajouter au déjeuner" });
    await picker
      .getByRole("searchbox", { name: "Rechercher un plat" })
      .fill("velouté de saison");
    await press(
      picker.getByRole("button", {
        name: /^Créer le plat « Velouté de saison »/,
      }),
    );
    const form = page.getByRole("dialog", { name: "Nouveau plat" });
    await press(form.getByRole("button", { name: "Créer et ajouter" }));
    await expect(form).toBeHidden();
    await expect(
      picker.getByRole("checkbox", { name: /^Velouté de saison/ }),
    ).toContainText("Déjà au déjeuner");
    await press(picker.getByRole("button", { name: "Fermer" }));

    await page.goto("/courses");
    const navigation = page.getByRole("navigation", {
      name: "Navigation principale",
    });
    const badge = (count: number) =>
      navigation.getByRole("link", {
        name: new RegExp(`^Courses\\s+${count} articles à acheter$`),
      });
    // The 32 articles of the demo, and the dish just planned.
    await expect(badge(33)).toBeVisible();
    const thyme = page.getByRole("checkbox", { name: /^Thym/ });
    const velvet = page.getByRole("checkbox", { name: /^Velouté de saison/ });
    await expect(thyme).toBeVisible();
    await expect(velvet).toBeVisible();

    // An ingredient of a planned dish: the same command as an article typed
    // by hand, at once, with « Annuler ».
    await press(page.getByRole("button", { name: "Options pour Thym" }));
    const sheet = page.getByRole("dialog", { name: "Thym" });
    await expect(
      sheet.getByText("Le plat reste prévu dans le menu."),
    ).toBeVisible();
    await press(sheet.getByRole("button", { name: "Supprimer l’article" }));
    await expect(thyme).toHaveCount(0);
    await expect(
      page.getByText("« Thym » supprimé de la liste."),
    ).toBeVisible();
    await press(page.getByRole("button", { name: "Annuler" }));
    await expect(thyme).toBeVisible();
    await expect(thyme).toBeFocused();

    // For good this time, and the dish without ingredient too.
    await press(page.getByRole("button", { name: "Options pour Thym" }));
    await press(sheet.getByRole("button", { name: "Supprimer l’article" }));
    await expect(thyme).toHaveCount(0);
    await press(
      page.getByRole("button", { name: "Options pour Velouté de saison" }),
    );
    await press(
      page
        .getByRole("dialog", { name: "Velouté de saison" })
        .getByRole("button", { name: "Supprimer l’article" }),
    );
    await expect(velvet).toHaveCount(0);
    await expect(badge(31)).toBeVisible();

    // Kept on the device.
    await page.reload();
    await expect(
      page.getByRole("checkbox", { name: /^Papier toilette/ }),
    ).toBeVisible();
    await expect(thyme).toHaveCount(0);
    await expect(velvet).toHaveCount(0);

    // The menu keeps both dishes.
    await page.goto("/");
    await expect(
      page.getByRole("button", { name: /Velouté de saison/ }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Poulet rôti et légumes/ }).first(),
    ).toBeVisible();
  },
);

test(
  "the taken articles of one store are cleared, « Annuler » puts them back, the menu keeps its dish, without network (ticket #162)",
  onlyOn("webkit", "its rule is tested lower down; the household uses iPhones"),
  async ({ page, context }) => {
    await visitAndWaitForServiceWorker(page);
    await fillLocalDb(page, buildDemoData(today));
    await context.setOffline(true);
    await page.goto("/courses");

    const toBuy = page.getByRole("list", { name: "À acheter · Marché" });
    const taken = page.getByRole("list", { name: "Pris · Marché" });
    const bakery = page.getByRole("list", { name: "Pris · Boulangerie" });
    const clear = page.getByRole("button", {
      name: "Vider les articles pris de Marché",
    });
    await expect(toBuy).toBeVisible();
    // Nothing taken in this store: no command.
    await expect(clear).toHaveCount(0);

    for (const label of [/^Citron/, /^Carottes/]) {
      await press(toBuy.getByRole("checkbox", { name: label }));
      await expect(taken.getByRole("checkbox", { name: label })).toBeChecked();
    }

    await press(clear);
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(
      page.getByText("2 articles pris retirés de Marché."),
    ).toBeVisible();
    await expect(taken).toHaveCount(0);
    await expect(clear).toHaveCount(0);
    await expect(
      bakery.getByRole("checkbox", { name: /^Baguette/ }),
    ).toBeChecked();
    await expect(toBuy).toBeVisible();

    await press(page.getByRole("button", { name: "Annuler" }));
    await expect(taken.getByRole("checkbox")).toHaveCount(2);
    await expect(
      taken.getByRole("checkbox", { name: /^Citron/ }),
    ).toBeChecked();
    await expect(
      taken.getByRole("checkbox", { name: /^Carottes/ }),
    ).toBeChecked();

    // For good this time: kept on the device.
    await press(clear);
    await expect(taken).toHaveCount(0);
    await page.reload();
    await expect(bakery).toBeVisible();
    await expect(taken).toHaveCount(0);
    await expect(page.getByRole("checkbox", { name: /^Carottes/ })).toHaveCount(
      0,
    );

    // The menu keeps the dish of the carrots.
    await page.goto("/");
    await expect(
      page.getByRole("button", { name: /Poulet rôti et légumes/ }).first(),
    ).toBeVisible();
  },
);

test(
  "a dish without ingredient is on the list under its name while it is planned, without network",
  onlyOn("webkit", "its rule is tested lower down; the household uses iPhones"),
  async ({ page, context }) => {
    // In the demo week, tomorrow has a dinner and no lunch.
    const tomorrow = addDays(today, 1);
    await visitAndWaitForServiceWorker(page);
    await fillLocalDb(page, buildDemoData(today));
    await context.setOffline(true);
    await page.reload();

    // Created from the meal, without any ingredient.
    await press(
      page.getByRole("button", { name: addDishLabel(tomorrow, "lunch") }),
    );
    const picker = page.getByRole("dialog", { name: "Ajouter au déjeuner" });
    await picker
      .getByRole("searchbox", { name: "Rechercher un plat" })
      .fill("tajine de poulet");
    await press(
      picker.getByRole("button", {
        name: /^Créer le plat « Tajine de poulet »/,
      }),
    );
    const form = page.getByRole("dialog", { name: "Nouveau plat" });
    await press(form.getByRole("button", { name: "Créer et ajouter" }));
    // The form closes once the dish is saved, before it is added to the meal:
    // leaving the page then would cancel that write.
    await expect(form).toBeHidden();
    await expect(
      picker.getByRole("checkbox", { name: /^Tajine de poulet/ }),
    ).toContainText("Déjà au déjeuner");
    await press(picker.getByRole("button", { name: "Fermer" }));

    await page.goto("/courses");
    const toBuy = (store: string) =>
      page.getByRole("list", { name: `À acheter · ${store}` });
    const taken = (store: string) =>
      page.getByRole("list", { name: `Pris · ${store}` });
    const dish = toBuy("Sans magasin").getByRole("checkbox", {
      name: /^Tajine de poulet/,
    });
    await expect(dish).toContainText(
      `Plat à prévoir · ${mealLabel(tomorrow, "lunch")}`,
    );

    // Checked, then moved for this time, like any article.
    await press(dish);
    await expect(
      taken("Sans magasin").getByRole("checkbox", {
        name: /^Tajine de poulet/,
      }),
    ).toBeChecked();
    await press(
      page
        .getByRole("region", { name: /^Sans magasin/ })
        .getByRole("button", { name: "Options pour Tajine de poulet" }),
    );
    await press(
      page
        .getByRole("dialog", { name: "Tajine de poulet" })
        .getByRole("radio", { name: "Marché", exact: true }),
    );
    const moved = taken("Marché").getByRole("checkbox", {
      name: /^Tajine de poulet/,
    });
    await expect(moved).toContainText("Déplacé, d’habitude sans magasin");
    await page.reload();
    await expect(moved).toBeChecked();

    // Taken out of the meal, it leaves the list.
    await page.goto("/");
    await press(page.getByRole("button", { name: /Tajine de poulet/ }).first());
    await press(
      page
        .getByRole("dialog", { name: "Tajine de poulet" })
        .getByRole("button", { name: "Retirer du déjeuner" }),
    );
    await expect(
      page.getByText(/^Tajine de poulet retiré du déjeuner de/),
    ).toBeVisible();
    await page.goto("/courses");
    await expect(
      toBuy("Marché").getByRole("checkbox", { name: /^Citron/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("checkbox", { name: /^Tajine de poulet/ }),
    ).toHaveCount(0);
  },
);

test(
  "a dish without ingredient goes to the default store, unless put elsewhere by hand, without network",
  onlyOn("webkit", "its rule is tested lower down; the household uses iPhones"),
  async ({ page, context }) => {
    const tomorrow = addDays(today, 1);
    await visitAndWaitForServiceWorker(page);
    await fillLocalDb(page, buildDemoData(today));
    await context.setOffline(true);
    await page.reload();

    await press(
      page.getByRole("button", { name: addDishLabel(tomorrow, "lunch") }),
    );
    const picker = page.getByRole("dialog", { name: "Ajouter au déjeuner" });
    await picker
      .getByRole("searchbox", { name: "Rechercher un plat" })
      .fill("tajine de poulet");
    await press(
      picker.getByRole("button", {
        name: /^Créer le plat « Tajine de poulet »/,
      }),
    );
    await press(
      page
        .getByRole("dialog", { name: "Nouveau plat" })
        .getByRole("button", { name: "Créer et ajouter" }),
    );
    // Added to the meal once the picker says so (#98).
    await expect(
      picker.getByRole("checkbox", { name: /^Tajine de poulet/ }),
    ).toContainText("Déjà au déjeuner");
    await press(picker.getByRole("button", { name: "Fermer" }));

    // The default store, chosen once for the household.
    await page.goto("/courses/magasins");
    const choice = page.getByRole("radiogroup", { name: "Magasin par défaut" });
    await press(choice.getByRole("radio", { name: "Marché", exact: true }));
    await expect(
      choice.getByRole("radio", { name: "Marché", exact: true }),
    ).toBeChecked();

    await page.goto("/courses");
    const toBuy = (store: string) =>
      page.getByRole("list", { name: `À acheter · ${store}` });
    await expect(
      toBuy("Marché").getByRole("checkbox", { name: /^Tajine de poulet/ }),
    ).toBeVisible();

    // Put in « Sans magasin » by hand: it stays there, whatever the default.
    await press(
      page
        .getByRole("region", { name: /^Marché/ })
        .getByRole("button", { name: "Options pour Tajine de poulet" }),
    );
    await press(
      page
        .getByRole("dialog", { name: "Tajine de poulet" })
        .getByRole("radio", { name: "Sans magasin" }),
    );
    const aside = toBuy("Sans magasin").getByRole("checkbox", {
      name: /^Tajine de poulet/,
    });
    await expect(aside).toContainText("Déplacé depuis Marché");

    await page.goto("/courses/magasins");
    await press(choice.getByRole("radio", { name: "Supermarché" }));
    await expect(
      choice.getByRole("radio", { name: "Supermarché" }),
    ).toBeChecked();
    await page.goto("/courses");
    await expect(aside).toContainText("Déplacé depuis Supermarché");
  },
);

test("a dish without ingredient goes to its own store before the default one, without network (ticket #124)", async ({
  page,
  context,
}) => {
  const tomorrow = addDays(today, 1);
  await visitAndWaitForServiceWorker(page);
  await fillLocalDb(page, buildDemoData(today));
  await context.setOffline(true);
  await page.reload();

  await page.goto("/courses/magasins");
  const choice = page.getByRole("radiogroup", { name: "Magasin par défaut" });
  await press(choice.getByRole("radio", { name: "Marché", exact: true }));
  await expect(
    choice.getByRole("radio", { name: "Marché", exact: true }),
  ).toBeChecked();

  // Its store, chosen in the form while it has no ingredient.
  await page.goto("/");
  await press(
    page.getByRole("button", { name: addDishLabel(tomorrow, "lunch") }),
  );
  const picker = page.getByRole("dialog", { name: "Ajouter au déjeuner" });
  await picker
    .getByRole("searchbox", { name: "Rechercher un plat" })
    .fill("pizza");
  await press(picker.getByRole("button", { name: /^Créer le plat « Pizza »/ }));
  const form = page.getByRole("dialog", { name: "Nouveau plat" });
  await press(form.getByRole("button", { name: "Magasin du plat : aucun" }));
  await press(
    page
      .getByRole("radiogroup", { name: "Magasin de Pizza" })
      .getByRole("radio", { name: "Boulangerie", exact: true }),
  );
  await expect(
    form.getByRole("button", { name: "Magasin du plat : Boulangerie" }),
  ).toBeVisible();
  await press(form.getByRole("button", { name: "Créer et ajouter" }));
  await expect(picker.getByRole("checkbox", { name: /^Pizza/ })).toContainText(
    "Déjà au déjeuner",
  );
  await press(picker.getByRole("button", { name: "Fermer" }));

  await page.goto("/courses");
  await expect(
    page
      .getByRole("list", { name: "À acheter · Boulangerie" })
      .getByRole("checkbox", { name: /^Pizza/ }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("list", { name: "À acheter · Marché" })
      .getByRole("checkbox", { name: /^Pizza/ }),
  ).toHaveCount(0);
});

test("a list pasted as text goes to the store chosen, and « Annuler » takes it back, without network (ticket #136)", async ({
  page,
  context,
}) => {
  const data = buildDemoData(today);
  await visitAndWaitForServiceWorker(page);
  await fillLocalDb(page, data);
  await context.setOffline(true);
  await page.goto("/courses");

  const toBuy = page.getByRole("list", { name: "À acheter · Boulangerie" });
  const article = (label: string) =>
    toBuy.getByRole("checkbox", { name: new RegExp(`^${label}`) });

  await press(page.getByRole("button", { name: "Importer une liste" }));
  const dialog = page.getByRole("dialog", { name: "Importer une liste" });
  // What the household pastes: the field is filled as a paste would.
  const pasted = [
    "- [ ] Farine",
    "- [x] Sucre",
    "Œufs",
    "",
    "* [ ] Beurre doux",
    "✓ Lait",
    "1. Yaourts nature",
    "- [ ] farine",
    "2 brioches",
    "- [ ] Confiture d’abricots",
  ].join("\n");
  const imported = [
    "Farine",
    "Œufs",
    "Beurre doux",
    "Yaourts nature",
    "2 brioches",
    "Confiture d’abricots",
  ];
  await dialog.getByRole("textbox", { name: "Liste à importer" }).fill(pasted);
  await expect(dialog.getByRole("status")).toContainText(
    "6 articles à importer",
  );
  await expect(dialog.getByRole("status")).toContainText(
    "2 lignes cochées ignorées",
  );
  await press(
    dialog.getByRole("button", {
      name: "Magasin des articles importés : aucun",
    }),
  );
  await press(page.getByRole("radio", { name: "Boulangerie" }));
  await press(dialog.getByRole("button", { name: "Importer 6 articles" }));

  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByText("6 articles ajoutés à Boulangerie."),
  ).toBeVisible();
  // At once: the message goes after 5 seconds. The articles are looked at one
  // by one once they are imported again, below.
  await press(page.getByRole("button", { name: "Annuler" }));
  // Written by the import, then taken back, exactly: a list that has not
  // shown the articles yet would look the same.
  const bakery = data.stores.find((store) => store.label === "Boulangerie")!;
  await expect
    .poll(async () =>
      (await readRows(page, "shoppingItems"))
        .filter((row) => row.deletedAt !== null && row.storeId === bakery.id)
        .map((row) => row.label)
        .sort(),
    )
    .toEqual([...imported].sort());
  for (const label of imported) {
    await expect(article(label)).toHaveCount(0);
  }

  // Imported again: kept on the device, waiting for the network.
  await press(page.getByRole("button", { name: "Importer une liste" }));
  await dialog.getByRole("textbox", { name: "Liste à importer" }).fill(pasted);
  // The store chosen last time is offered.
  await expect(
    dialog.getByRole("button", {
      name: "Magasin des articles importés : Boulangerie",
    }),
  ).toBeVisible();
  await press(dialog.getByRole("button", { name: "Importer 6 articles" }));
  const expectImported = async () => {
    for (const label of imported) {
      await expect(article(label)).toHaveText(/Ajouté à la main/);
    }
    await expect(article("Sucre")).toHaveCount(0);
    await expect(article("Lait")).toHaveCount(0);
  };
  await expectImported();
  await page.reload();
  await expectImported();
});

test(
  "an article bought long ago is offered again while typing, and added to its store, without network (ticket #139)",
  onlyOn("webkit", "its rule is tested lower down; the household uses iPhones"),
  async ({ page, context }) => {
    const data = buildDemoData(today);
    const supermarket = data.stores.find(
      (store) => store.label === "Supermarché",
    )!;
    const long = addDays(today, -60);
    const bought = (label: string, deletedAt: string | null = null) => ({
      ...data.shoppingItems.find((item) => item.kind === "manual")!,
      id: crypto.randomUUID(),
      label,
      storeId: supermarket.id,
      checked: true,
      checkedAt: `${long}T18:00:00.000Z`,
      createdAt: `${long}T09:00:00.000Z`,
      updatedAt: `${long}T18:00:00.000Z`,
      deletedAt,
      serverVersion: 1,
    });
    await visitAndWaitForServiceWorker(page);
    await fillLocalDb(page, {
      ...data,
      shoppingItems: [
        ...data.shoppingItems,
        bought("Lessive"),
        {
          ...bought("Lesive", `${long}T09:01:00.000Z`),
          checked: false,
          checkedAt: null,
        },
      ],
    });
    await context.setOffline(true);
    await page.goto("/courses");

    const field = page.getByRole("combobox", { name: "Nouvel article" });
    const suggestions = page.getByRole("listbox", {
      name: "Articles déjà ajoutés",
    });
    // Bought two months ago: out of the list.
    await expect(page.getByRole("checkbox", { name: /^Lessive/ })).toHaveCount(
      0,
    );

    await press(field);
    await field.fill("les");
    // The article deleted by hand is not offered.
    await expect(suggestions.getByRole("option")).toHaveText([
      /^Lessive\s*Supermarché$/,
    ]);
    await press(
      suggestions.getByRole("option", { name: "Lessive, Supermarché" }),
    );

    await expect(field).toHaveValue("");
    await expect(field).toBeFocused();
    await expect(suggestions).toHaveCount(0);
    const toBuy = page.getByRole("list", { name: "À acheter · Supermarché" });
    await expect(toBuy.getByRole("checkbox", { name: /^Lessive/ })).toHaveText(
      /Ajouté à la main/,
    );

    // Now on the list: no longer offered.
    await field.fill("les");
    await expect(suggestions).toHaveCount(0);

    await page.reload();
    await expect(
      toBuy.getByRole("checkbox", { name: /^Lessive/ }),
    ).toBeVisible();
  },
);

test("an article is searched in the whole list, checked, then the search is cleared (ticket #274)", async ({
  page,
}) => {
  await page.goto("/courses");
  await fillLocalDb(page, buildDemoData(today));

  const field = page.getByRole("searchbox", { name: "Rechercher un article" });
  // The stores, not the card that offers to install the application.
  const stores = page.locator('h2[id^="magasin-"]');
  await expect(stores).toHaveCount(4);
  const names = await stores.allTextContents();

  // Neither the case nor the accents count.
  await field.fill("CREME");
  await expect(stores).toHaveText([/^Supermarché\s*1 résultat$/]);
  const cream = page.getByRole("checkbox", { name: /^Crème fraîche/ });
  await press(cream);
  await expect(
    page
      .getByRole("list", { name: "Pris · Supermarché" })
      .getByRole("checkbox", { name: /^Crème fraîche/ }),
  ).toBeChecked();

  // An article taken before the search, in a store that comes later.
  await field.fill("baguette");
  await expect(stores).toHaveText([/^Boulangerie\s*1 résultat$/]);
  await expect(page.getByRole("checkbox", { name: /^Baguette/ })).toBeChecked();

  await field.fill("introuvable");
  await expect(
    page.getByRole("heading", { name: /^Aucun article ne contient/ }),
  ).toBeVisible();

  // Cleared: the whole list, at the place of before. Only the article checked
  // has changed.
  await field.fill("");
  await expect(stores).toHaveCount(4);
  await page.evaluate(() => window.scrollTo(0, 60));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(60);
  await field.pressSequentially("introuvable");
  await expect(stores).toHaveCount(0);
  const clear = page.getByRole("button", { name: "Effacer la recherche" });
  const target = (await clear.boundingBox())!;
  expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(44);
  await press(clear);
  await expect(field).toHaveValue("");
  await expect(stores).toHaveText(
    names.map((name) => name.replace("13 à acheter", "12 à acheter")),
  );
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(60);
  await expect(cream).toBeChecked();
});

test("the stores fold, stay folded after a reload, and unfold to check, without network (ticket #276)", async ({
  page,
  context,
}) => {
  await visitAndWaitForServiceWorker(page);
  await fillLocalDb(page, buildDemoData(today));
  await context.setOffline(true);
  await page.goto("/courses");

  const header = (store: string) =>
    page.getByRole("button", { name: new RegExp(`^${store}.*à acheter$`) });
  const top = (store: string) =>
    header(store).evaluate((element) => element.getBoundingClientRect().top);
  const market = page.getByRole("list", { name: "À acheter · Marché" });
  const lemon = market.getByRole("checkbox", { name: /^Citron/ });
  await expect(lemon).toBeVisible();

  // Folded from the end of its articles, the store stays under the finger:
  // the page does not land in the middle of the next one.
  await page
    .getByRole("list", { name: "À acheter · Supermarché" })
    .getByRole("checkbox")
    .last()
    .evaluate((element) =>
      element.scrollIntoView({ block: "center", behavior: "instant" }),
    );
  const before = await top("Supermarché");
  await press(header("Supermarché"));
  await expect(header("Supermarché")).toHaveAttribute("aria-expanded", "false");
  await expect(header("Supermarché")).toBeInViewport({ ratio: 1 });
  if (test.info().project.use.isMobile) {
    expect(Math.abs((await top("Supermarché")) - before)).toBeLessThan(2);
  }
  await press(header("Supermarché"));
  await press(header("Marché"));
  await expect(market).toBeHidden();

  await expectFoldedStoresSaved(page, ["Marché"]);
  await page.reload();
  await expect(header("Marché")).toHaveAttribute("aria-expanded", "false");
  await expect(header("Supermarché")).toHaveAttribute("aria-expanded", "true");
  const target = (await header("Marché").boundingBox())!;
  expect(target.height).toBeGreaterThanOrEqual(44);

  await press(page.getByRole("button", { name: "Tout replier" }));
  await expect(header("Supermarché")).toHaveAttribute("aria-expanded", "false");
  await press(header("Marché"));
  await press(lemon);
  await expect(
    page
      .getByRole("list", { name: "Pris · Marché" })
      .getByRole("checkbox", { name: /^Citron/ }),
  ).toBeChecked();
  await expect(header("Marché")).toHaveText(/15 à acheter$/);

  await expectFoldedStoresSaved(page, [
    "Supermarché",
    "Boulangerie",
    "Sans magasin",
  ]);
  await page.reload();
  await expect(header("Marché")).toHaveAttribute("aria-expanded", "true");
  await expect(header("Supermarché")).toHaveAttribute("aria-expanded", "false");
  await press(page.getByRole("button", { name: "Tout replier" }));
  await press(page.getByRole("button", { name: "Tout déplier" }));
  await expect(header("Supermarché")).toHaveAttribute("aria-expanded", "true");
});

test("a store folded unfolds for what this phone puts in it, and the page stays in place (ticket #276)", async ({
  page,
}) => {
  await page.goto("/courses");
  await fillLocalDb(page, buildDemoData(today));

  const header = (store: string) =>
    page.getByRole("button", { name: new RegExp(`^${store}.*à acheter$`) });
  const row = (store: string, label: string) =>
    page
      .getByRole("list", { name: `À acheter · ${store}` })
      .getByRole("checkbox", { name: new RegExp(`^${label}`) });
  const field = page.getByRole("combobox", { name: "Nouvel article" });

  await press(page.getByRole("button", { name: "Tout replier" }));
  await field.fill("Piles AAA");
  await field.press("Enter");
  await expect(row("Sans magasin", "Piles AAA")).toBeVisible();
  await expect(header("Supermarché")).toHaveAttribute("aria-expanded", "false");

  // Moved to a store folded above the screen: what is on it does not jump.
  await press(header("Marché"));
  // By its line: the list is out of reach behind the sheet of an article.
  const olives = page.locator('[data-line$="|olives noires"]');
  await olives.evaluate((element) =>
    element.scrollIntoView({ block: "center", behavior: "instant" }),
  );
  const top = () =>
    olives.evaluate((element) => element.getBoundingClientRect().top);
  await press(
    page.getByRole("button", { name: "Options pour Haricots verts" }),
  );
  await expect(page.getByRole("dialog")).toBeVisible();
  const before = await top();
  await press(page.getByRole("radio", { name: "Supermarché" }));
  await expect(header("Supermarché")).toHaveAttribute("aria-expanded", "true");
  await expect(row("Supermarché", "Haricots verts")).toBeVisible();
  // One column on the phone: the store above is taller by all its articles.
  if (test.info().project.use.isMobile) {
    await expect
      .poll(async () => Math.abs((await top()) - before))
      .toBeLessThan(5);
  }

  await expectFoldedStoresSaved(page, ["Boulangerie"]);
  await page.reload();
  await expect(header("Supermarché")).toHaveAttribute("aria-expanded", "true");
});
