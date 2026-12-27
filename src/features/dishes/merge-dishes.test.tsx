import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LocalDb } from "@/lib/local-db/db";
import { LocalDbProvider } from "@/lib/local-db/hooks";
import { seedLocalDb } from "@/lib/local-db/seed";
import { createTestDb } from "@/lib/local-db/testing";
import { toCivilDate } from "@/lib/model/dates";
import { buildDemoData } from "@/lib/model/demo-data";
import { SyncEngineProvider } from "@/lib/sync/hooks";
import { idleSyncEngine } from "@/lib/sync/testing";
import { stubScreenWidth } from "@/test/browser";

import { DishesScreen } from "./dishes-screen";

const today = toCivilDate(new Date());

let db: LocalDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await db.delete();
});

async function renderScreen(width: number) {
  stubScreenWidth(width);
  await seedLocalDb(db, buildDemoData(today));
  const user = userEvent.setup();
  render(
    <SyncEngineProvider engine={idleSyncEngine({ status: "synced" })}>
      <LocalDbProvider db={db}>
        <DishesScreen />
      </LocalDbProvider>
    </SyncEngineProvider>,
  );
  await screen.findByRole(width < 1024 ? "list" : "grid", { name: "Plats" });
  return user;
}

const dish = async (name: string) =>
  (await db.dishes.filter((row) => row.name === name).first())!;
const button = (name: RegExp | string) => screen.getByRole("button", { name });
const check = (user: ReturnType<typeof userEvent.setup>, name: string) =>
  user.click(screen.getByRole("checkbox", { name: `Sélectionner ${name}` }));

describe("merging from the form of a dish, on a phone", () => {
  it("chooses the other dish, then the one kept, confirms, and undoes", async () => {
    const user = await renderScreen(390);
    await user.click(button("Modifier Gratin dauphinois"));
    await screen.findByRole("dialog", { name: "Modifier le plat" });
    await user.click(button("Fusionner avec un autre plat"));

    const picker = await screen.findByRole("dialog", {
      name: /^Fusionner .*Gratin dauphinois.* avec…$/,
    });
    const others = await within(picker).findByRole("list", { name: "Plats" });
    // Every dish but itself.
    expect(within(others).getAllByRole("button")).toHaveLength(10);
    expect(within(others).queryByText("Gratin dauphinois")).toBeNull();
    await user.type(within(picker).getByRole("searchbox"), "quiche");
    await waitFor(() =>
      expect(within(others).getAllByRole("button")).toHaveLength(1),
    );
    await user.click(within(picker).getByText("Quiche lorraine"));

    await screen.findByRole("dialog", { name: "Quel plat garder ?" });
    await user.click(button(/^Garder .*Quiche lorraine/));
    const question = await screen.findByRole("alertdialog", {
      name: /^Fusionner .*Gratin dauphinois.* dans .*Quiche lorraine/,
    });
    expect(question).toHaveTextContent(/Quiche lorraine.* est gardé tel quel/);
    expect(question).toHaveTextContent(/est supprimé avec ses \d ingrédients/);
    expect(question).toHaveTextContent(/\d repas .*à venir/);
    await user.click(
      within(question).getByRole("button", { name: "Fusionner" }),
    );

    expect(
      await screen.findByText(/Gratin dauphinois.* fusionné dans/),
    ).toBeVisible();
    const kept = await dish("Quiche lorraine");
    expect(await dish("Gratin dauphinois")).toMatchObject({
      mergedInto: kept.id,
      deletedAt: expect.any(String),
    });
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Modifier Gratin dauphinois" }),
      ).toBeNull(),
    );

    await user.click(button("Annuler"));
    await screen.findByRole("button", { name: "Modifier Gratin dauphinois" });
    expect(await dish("Gratin dauphinois")).toMatchObject({
      mergedInto: null,
      deletedAt: null,
    });
  });

  it("asks before it drops what was typed in the form", async () => {
    const user = await renderScreen(390);
    await user.click(button("Modifier Taboulé"));
    await user.type(await screen.findByLabelText("Nom"), " libanais");
    await user.click(button("Fusionner avec un autre plat"));

    await screen.findByRole("alertdialog", {
      name: "Quitter sans enregistrer ?",
    });
    await user.click(button("Continuer la saisie"));
    expect(screen.getByLabelText("Nom")).toHaveValue("Taboulé libanais");
  });

  it("goes back to another dish, and writes nothing until confirmed", async () => {
    const user = await renderScreen(390);
    await user.click(button("Modifier Taboulé"));
    await screen.findByRole("dialog", { name: "Modifier le plat" });
    await user.click(button("Fusionner avec un autre plat"));
    await user.click(
      await screen.findByRole("button", { name: /^Ratatouille/ }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Choisir un autre plat" }),
    );
    await user.click(
      await screen.findByRole("button", { name: /^Soupe de potiron/ }),
    );
    await user.click(
      await screen.findByRole("button", { name: /^Garder .*Taboulé/ }),
    );
    const question = await screen.findByRole("alertdialog");
    await user.click(within(question).getByRole("button", { name: "Annuler" }));

    expect(await db.mutations.count()).toBe(0);
    expect(await dish("Soupe de potiron")).toMatchObject({ deletedAt: null });
  });
});

describe("merging from the bar of the table", () => {
  it("goes straight to the choice with two dishes checked", async () => {
    const user = await renderScreen(1280);
    await check(user, "Salade niçoise");
    await check(user, "Taboulé");
    await user.click(button("Fusionner"));

    const sheet = await screen.findByRole("dialog", {
      name: "Quel plat garder ?",
    });
    expect(
      within(sheet).queryByRole("button", { name: "Choisir un autre plat" }),
    ).toBeNull();
    await user.click(within(sheet).getByRole("button", { name: /Taboulé/ }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Fusionner",
      }),
    );

    await screen.findByText(/Salade niçoise.* fusionné dans/);
    expect(await dish("Salade niçoise")).toMatchObject({
      mergedInto: (await dish("Taboulé")).id,
    });
    // The dish kept is still checked, alone.
    await screen.findByRole("group", {
      name: "Actions sur le plat sélectionné",
    });
  });

  it("asks for the other dish with one checked, and refuses three", async () => {
    const user = await renderScreen(1280);
    await check(user, "Taboulé");
    await user.click(button("Fusionner"));
    const picker = await screen.findByRole("dialog", { name: /avec…$/ });
    await user.click(within(picker).getByRole("button", { name: "Fermer" }));

    await check(user, "Ratatouille");
    await check(user, "Quiche lorraine");
    expect(button("Fusionner")).toHaveAttribute("aria-disabled", "true");
    expect(button("Fusionner")).toHaveAccessibleDescription(
      "Deux plats au plus à la fois",
    );
    await user.click(button("Fusionner"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says so when a dish was deleted meanwhile, and merges nothing", async () => {
    const user = await renderScreen(1280);
    await check(user, "Salade niçoise");
    await check(user, "Taboulé");
    await user.click(button("Fusionner"));
    await user.click(
      await screen.findByRole("button", { name: /^Garder .*Taboulé/ }),
    );
    const question = await screen.findByRole("alertdialog");
    await db.dishes.update((await dish("Taboulé")).id, {
      deletedAt: new Date().toISOString(),
    });
    await user.click(
      within(question).getByRole("button", { name: "Fusionner" }),
    );

    await screen.findByText(/^Rien n’a été fusionné/);
    expect(await dish("Salade niçoise")).toMatchObject({
      mergedInto: null,
      deletedAt: null,
    });
  });
});
