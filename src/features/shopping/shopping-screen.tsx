"use client";

import { cn } from "cn";
import {
  CalendarDays,
  Check,
  ListPlus,
  Repeat,
  Search,
  ShoppingBasket,
  Store,
} from "lucide-react";
import Link from "next/link";
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { Button, buttonVariants } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import {
  BUTTON,
  BUTTON_OUTLINE,
  BUTTON_PRIMARY,
  ICON_BUTTON,
} from "@/components/ui/styles";
import { UndoToast, type UndoNotice } from "@/components/ui/undo-toast";
import {
  takenLabel,
  takenText,
} from "@/features/regular-items/regular-item-text";
import { useToday } from "@/features/week/use-today";
import { periodLabel } from "@/features/week/week-text";
import {
  type ShoppingLineView,
  type ShoppingSection as ShoppingSectionView,
  useDeviceSetting,
  useLocalStore,
  usePlanLength,
  useRegularItems,
  useShoppingList,
  useStores,
} from "@/lib/local-db/hooks";
import type { ClearedLines, RemovedLine } from "@/lib/local-db/store";
import { addDays, type CivilDate } from "@/lib/model/dates";
import { lineKey } from "@/lib/model/shopping-list";

import { AddItem } from "./add-item";
import { ImportList } from "./import-list";
import { isManual, ItemSheet } from "./item-sheet";
import type { RegularCheck } from "./regular-check";
import { RegularPanel } from "./regular-panel";
import { isSearch, nothingFoundTitle, searchSections } from "./search-list";
import { ShoppingSearch } from "./shopping-search";
import { hasToBuy, sectionKey, ShoppingSection } from "./shopping-section";
import {
  clearedMessage,
  emptyStoresLabel,
  FOLD_ALL_ACTION,
  importedMessage,
  listCountLabel,
  madeRegularMessage,
  movedMessage,
  REGULAR_TITLE,
  regularAddedMessage,
  removedMessage,
  UNFOLD_ALL_ACTION,
} from "./shopping-text";
import { useFoldedStores } from "./use-folded-stores";
import { useShoppingOrder } from "./use-shopping-order";
import {
  listCounts,
  NOT_URGENT_FAILED,
  NOTHING_URGENT_TITLE,
  nothingUrgentText,
  SHOW_NOT_URGENT,
} from "./order-text";

/** Where the stores are managed (#28). */
export const STORES_PATH = "/courses/magasins";

/** How long a checked article stays in place before going down. */
const SETTLE_MS = 500;

/** How long the focus waits for an article put back to show up. */
const RESTORE_FOCUS_MS = 1000;

/** Key of the device setting « Masquer les articles pris ». */
const HIDE_TAKEN = "shopping.hide-taken";

const TITLE = "Liste de courses";

const SETTING_FAILED = "Le réglage n’a pas pu être enregistré. Réessayez.";

const REGULAR_FAILED =
  "L’article n’a pas pu être ajouté aux articles réguliers. Réessayez.";

const BULK_ADD = cn(
  BUTTON,
  "px-2.5 text-muted-foreground hover:text-foreground lg:px-3",
);

/** The sheet open over the list. */
interface OpenSheet {
  /** Its line, as it was shown last. */
  line: ShoppingLineView;
  /**
   * The new name typed for an article added by hand, and the article as it
   * was shown when the first key was pressed; null: nothing typed.
   */
  typed: {
    name: string;
    article: NonNullable<ShoppingLineView["manualItem"]>;
  } | null;
}

/**
 * The line of an open sheet as it is now, null once it is gone. An article
 * added by hand is followed when the other phone renames it or moves it, and
 * stays once deleted if a name is being typed for it (ticket #190).
 */
function lineOfSheet(
  { line, typed }: OpenSheet,
  lines: ShoppingLineView[],
): ShoppingLineView | null {
  const article = typed?.article ?? (isManual(line) ? line.manualItem : null);
  return (
    lines.find(({ sources }) =>
      sources.some((source) => source.itemId === article?.id),
    ) ??
    lines.find(({ key }) => key === line.key) ??
    (typed ? line : null)
  );
}

/**
 * The shopping list of the planned period, as the Menus view shows it: the ingredients of
 * the meals, plus the articles added by hand, by store. Made to be checked
 * with one hand in the shop, with or without network.
 */
export function ShoppingScreen() {
  const today = useToday();
  // The date of the device is unknown while the page is rendered on the
  // server: the list shows up once the page runs on the device.
  if (today === null) return <PageHeader title={TITLE} />;
  return <ShoppingList today={today} />;
}

function ShoppingList({ today }: { today: CivilDate }) {
  const list = useShoppingList(today);
  const planLength = usePlanLength();
  const stores = useStores();
  const localStore = useLocalStore();
  const [hideSetting, setHideSetting] = useDeviceSetting(HIDE_TAKEN);
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [settling, setSettling] = useState<ReadonlySet<string>>(new Set());
  const [reviewing, setReviewing] = useState(false);
  const [sheet, setSheet] = useState<OpenSheet | null>(null);
  const [importing, setImporting] = useState(false);
  const regularItems = useRegularItems();
  const [regularOpen, setRegularOpen] = useState(false);
  const [notice, setNotice] = useState<UndoNotice | null>(null);
  const [query, setQuery] = useState("");
  // Where the page was before the search, and where to put it back after.
  const beforeSearch = useRef(0);
  const scrollBack = useRef<number | null>(null);
  // The article to give the focus to once a deletion is announced: the one
  // that took its place, or the article itself put back.
  const focusTarget = useRef<FocusTarget | null>(null);
  const afterNotice = useRef<(() => void) | null>(null);
  const noticeCount = useRef(0);
  const listRef = useRef<HTMLDivElement>(null);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach(clearTimeout);
  }, []);

  const dismissNotice = useCallback(() => {
    setNotice(null);
    afterNotice.current?.();
    afterNotice.current = null;
  }, []);
  const notify = (
    message: string,
    onUndo?: () => void,
    onClose?: () => void,
  ) => {
    noticeCount.current += 1;
    afterNotice.current = onClose ?? null;
    setNotice({ id: noticeCount.current, message, onUndo });
  };
  // The stores folded by hand, kept on this device (ticket #276).
  const { folded, fold, ready } = useFoldedStores(() => notify(SETTING_FAILED));
  // What a gesture made here puts in a folded store shows up; what comes from
  // the other phone only changes its line.
  const unfold = (...storeIds: (string | null)[]) =>
    fold(
      storeIds.map((storeId) => storeId ?? "none"),
      false,
    );
  // « Pas urgent » and the order of the stores (ticket #138).
  const order = useShoppingOrder(
    (message, onUndo) => notify(message, onUndo),
    (line) => unfold(line.storeId),
  );

  const total = list?.lines.length ?? 0;
  const remaining = list?.remainingCount ?? 0;
  const notUrgent = list?.notUrgentCount ?? 0;
  // Nothing urgent left: « Tout est pris », or « Rien d'urgent » while
  // articles « pas urgent » wait (ticket #138).
  const allTaken = total > 0 && remaining === 0 && settling.size === 0;
  const hideTaken = hideSetting === "1" && !reviewing;
  const sheetLine = sheet && list ? lineOfSheet(sheet, list.lines) : null;
  if (sheet !== null && sheetLine !== null && sheet.line !== sheetLine) {
    setSheet({ ...sheet, line: sheetLine });
  }
  const typed = sheet?.typed ?? null;
  const article =
    typed?.article ??
    (sheetLine && isManual(sheetLine) ? sheetLine.manualItem : null);

  // Its article was deleted by the other phone while a name was typed: one
  // more gesture on it brings it back, as « Renommer » does (ticket #190).
  const gone = sheetLine !== null && !list?.lines.includes(sheetLine);
  const bringBack = async () => {
    if (article && gone) {
      await localStore.shopping.updateItem(article.id, {}, article);
    }
  };

  // A search (ticket #274) only narrows what is shown: neither what is folded
  // nor what is hidden changes, and the list comes back as it was.
  const searching = isSearch(query) && total > 0;
  const results = searching && list ? searchSections(list.sections, query) : [];
  const search = (text: string) => {
    if (isSearch(text) && !isSearch(query)) {
      beforeSearch.current = window.scrollY;
    } else if (!isSearch(text) && isSearch(query)) {
      scrollBack.current = beforeSearch.current;
    }
    setQuery(text);
  };
  // Before the whole list is painted: a few results make a short page.
  useLayoutEffect(() => {
    if (scrollBack.current === null) return;
    window.scrollTo({ top: scrollBack.current, behavior: "instant" });
    scrollBack.current = null;
  }, [query]);
  // What is added may not match the search: it would not show up.
  const endSearch = () => setQuery("");
  // Nothing left to search, the field goes away: what comes next is not
  // filtered by a text nobody sees.
  if (list !== undefined && total === 0 && query !== "") endSearch();

  const toggleSet = (set: ReadonlySet<string>, key: string, on: boolean) => {
    const next = new Set(set);
    if (on) next.add(key);
    else next.delete(key);
    return next;
  };

  const check = (line: ShoppingLineView, checked: boolean) => {
    if (checked) {
      // The article goes down to « Pris » a moment later, so that the list
      // does not jump under the thumb.
      setSettling((current) => toggleSet(current, line.key, true));
      const timer = setTimeout(() => {
        timers.current.delete(timer);
        setSettling((current) => toggleSet(current, line.key, false));
      }, SETTLE_MS);
      timers.current.add(timer);
    } else {
      setSettling((current) => toggleSet(current, line.key, false));
      unfold(line.storeId);
    }
    localStore.shopping.setChecked(line, checked).catch((error: unknown) => {
      console.error(error);
      notify("L’article n’a pas pu être coché. Réessayez.");
    });
  };

  // A store where everything was taken opens again to show what arrives.
  const openIfAllTaken = (storeId: string | null) => {
    const target = list?.sections.find(
      (section) => (section.store?.id ?? null) === storeId,
    );
    if (target?.lines.every((item) => item.checked)) {
      setOpened((current) => toggleSet(current, storeId ?? "none", true));
    }
  };

  const move = async (line: ShoppingLineView, storeId: string | null) => {
    setSheet(null);
    const from = line.storeId;
    const ref = { sources: line.sources };
    try {
      await bringBack();
      await localStore.shopping.moveToStore(ref, storeId);
    } catch (error) {
      console.error(error);
      notify("L’article n’a pas pu être déplacé. Réessayez.");
      return;
    }
    openIfAllTaken(storeId);
    unfold(storeId);
    const store = stores?.find((item) => item.id === storeId) ?? null;
    notify(movedMessage(line.label, store), () => {
      unfold(from);
      localStore.shopping.moveToStore(ref, from).catch(() => {
        notify("L’article n’a pas pu être remis à sa place.");
      });
    });
  };

  const rename = (label: string) => {
    if (article === null) return;
    localStore.shopping
      .updateItem(article.id, { label }, article)
      .then(() => setSheet(null))
      .catch(() => notify("L’article n’a pas pu être renommé. Réessayez."));
  };

  // « Annuler » takes back exactly the articles of the import (ticket #136).
  const imported = (
    ids: string[],
    store: { id: string; label: string } | null,
  ) => {
    setImporting(false);
    endSearch();
    openIfAllTaken(store?.id ?? null);
    unfold(store?.id ?? null);
    notify(
      importedMessage(ids.length, store),
      () => {
        focusAfter({ key: null, wait: false });
        localStore.shopping.removeItems(ids).catch(() => {
          notify("Les articles importés n’ont pas pu être retirés. Réessayez.");
        });
      },
      () => focusAfter({ key: null, wait: false }),
    );
  };

  // « Faire le point » (ticket #164): « Annuler » takes back exactly these
  // articles, and the lines they joined are as they were.
  const regularAdded = (ids: string[], items: RegularCheck[]) => {
    setRegularOpen(false);
    endSearch();
    unfold(...items.map(({ store }) => store?.id ?? null));
    for (const { label, store } of items) {
      openIfAllTaken(store?.id ?? null);
      order.flash(lineKey(label, store?.id ?? null));
    }
    notify(
      regularAddedMessage(ids.length),
      () => {
        focusAfter({ key: null, wait: false });
        localStore.shopping.removeItems(ids).catch(() => {
          notify("Les articles ajoutés n’ont pas pu être retirés. Réessayez.");
        });
      },
      () => focusAfter({ key: null, wait: false }),
    );
  };

  const makeRegular = async (
    line: ShoppingLineView,
    storeId: string | null,
  ) => {
    setSheet(null);
    const back = () => focusAfter({ key: line.key, wait: false });
    let id: string | null;
    try {
      await bringBack();
      id = await localStore.regularItems.create({ label: line.label, storeId });
    } catch (error) {
      console.error(error);
      notify(REGULAR_FAILED, undefined, back);
      return;
    }
    if (id === null) {
      // Made regular on the other device meanwhile.
      notify(takenText(line.label), undefined, back);
      return;
    }
    const added = id;
    notify(
      madeRegularMessage(line.label),
      () => {
        localStore.regularItems.remove(added).catch(() => {
          notify("L’article est resté dans les articles réguliers. Réessayez.");
        });
      },
      back,
    );
  };

  // No confirmation (ticket #123): the article goes at once, and « Annuler »
  // puts it back as it was. An article of the menu too (ticket #159): it
  // leaves the list for the meals planned now, the menu keeps it.
  const remove = async (line: ShoppingLineView) => {
    setSheet(null);
    // Deleted by the other phone already: nothing to undo here.
    if (gone) {
      notify(removedMessage(line.label));
      return;
    }
    const neighbour = neighbourOf(listRef.current, line.key);
    let removed: RemovedLine;
    try {
      removed = await localStore.shopping.removeLine(line);
    } catch {
      notify("L’article n’a pas pu être supprimé. Réessayez.");
      return;
    }
    let undone = false;
    notify(
      removedMessage(line.label),
      () => {
        undone = true;
        unfold(line.storeId);
        focusAfter({ key: line.key, wait: true });
        localStore.shopping.restoreLine(removed).catch(() => {
          focusTarget.current = null;
          notify("L’article n’a pas pu être remis dans la liste.");
        });
      },
      () => {
        if (!undone) focusAfter({ key: neighbour, wait: false });
      },
    );
  };

  // « Vider » (ticket #162): the articles taken of one store, on demand, with
  // the same rules as `remove`, and one « Annuler » for all of them.
  const clearTaken = async (
    { store, lines }: ShoppingSectionView,
    taken: ShoppingLineView[],
  ) => {
    const left =
      lines.find((line) => !line.checked && !line.notUrgent)?.key ?? null;
    let cleared: ClearedLines;
    try {
      cleared = await localStore.shopping.clearTaken(taken);
    } catch {
      notify("Les articles pris n’ont pas pu être retirés. Réessayez.");
      return;
    }
    // Nothing left to clear: a second touch, or the other device meanwhile.
    if (cleared.count === 0) return;
    let undone = false;
    notify(
      clearedMessage(cleared.count, store),
      () => {
        undone = true;
        unfold(store?.id ?? null);
        focusAfter({ key: taken[0]!.key, wait: true });
        localStore.shopping.restoreLine(cleared).catch(() => {
          focusTarget.current = null;
          notify("Les articles n’ont pas pu être remis dans la liste.");
        });
      },
      () => {
        if (!undone) focusAfter({ key: left, wait: false });
      },
    );
  };

  // Once the message is gone, the focus would be left on nothing: it goes
  // back to the list, unless the person has put it somewhere meanwhile.
  const placeFocus = useCallback(() => {
    const target = focusTarget.current;
    if (target === null) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body) {
      focusTarget.current = null;
      return;
    }
    const row = target.key ? rowOf(listRef.current, target.key) : null;
    if (row === null && target.wait) return;
    focusTarget.current = null;
    (
      row ??
      document.querySelector<HTMLElement>('input[aria-label="Nouvel article"]')
    )?.focus();
  }, []);
  const focusAfter = (target: FocusTarget) => {
    focusTarget.current = target;
    // Once the message has left the page.
    setTimeout(placeFocus, 0);
    // An article put back among the hidden taken ones does not show: the
    // field to add one, then.
    if (target.wait) {
      setTimeout(() => {
        if (focusTarget.current !== target) return;
        focusTarget.current = { key: null, wait: false };
        placeFocus();
      }, RESTORE_FOCUS_MS);
    }
  };
  // The article put back shows up when the database has answered.
  useEffect(placeFocus, [list, placeFocus]);

  const description =
    list && planLength !== undefined ? (
      <p className="flex flex-wrap gap-x-2 lg:[&>span+span]:before:mr-2 lg:[&>span+span]:before:content-['·']">
        <span>{periodLabel(today, addDays(today, planLength - 1))}</span>
        {notUrgent > 0 ? (
          // Each count in one piece: the line breaks only between two.
          <span>
            {listCounts(
              remaining,
              notUrgent,
              total - remaining - notUrgent,
            ).map((count, index) => (
              <Fragment key={count}>
                {index > 0 ? " · " : null}
                <span className="whitespace-nowrap">{count}</span>
              </Fragment>
            ))}
          </span>
        ) : (
          <span>{listCountLabel(remaining, total)}</span>
        )}
      </p>
    ) : null;

  // Waits for « Masquer les articles pris », so taken articles do not flash.
  const showList =
    list !== undefined &&
    hideSetting !== undefined &&
    order.ready &&
    ready &&
    total > 0 &&
    (searching || !allTaken || reviewing);
  const showEmpty = !searching && !reviewing && allTaken;

  // Folding (ticket #276): with one store, there is nothing to skip. A store
  // where everything is taken folds by itself: that is not kept, and « Tout
  // replier » leaves it as it is.
  const sections = list?.sections ?? [];
  const foldable = sections.length > 1;
  const toFold = sections
    .filter((section) => hasToBuy(section, settling))
    .map(sectionKey);
  const someOpen =
    order.active || toFold.some((key) => opened.has(key) || !folded.has(key));
  const foldAll = () => {
    // A store being sorted is folded too: its moves are written already.
    if (order.active) order.done();
    if (someOpen) {
      setOpened(
        (current) =>
          new Set([...current].filter((key) => !toFold.includes(key))),
      );
    }
    fold(toFold, someOpen);
  };
  const review = () => {
    setOpened(new Set(sections.map(sectionKey)));
    setReviewing(true);
  };
  const emptyStores = (stores ?? []).filter(
    ({ id }) => !sections.some(({ store }) => store?.id === id),
  );

  return (
    <>
      <PageHeader
        title={TITLE}
        description={description}
        actions={
          <Link
            href={STORES_PATH}
            className={cn(
              buttonVariants({ variant: "outline" }),
              BUTTON_OUTLINE,
            )}
          >
            <Store aria-hidden="true" />
            Magasins
          </Link>
        }
      />

      {list && stores ? (
        <>
          <AddItem
            stores={stores}
            lines={list.lines}
            onAdd={(storeId) => {
              endSearch();
              unfold(storeId);
            }}
          />
          {/* Several articles at once: side by side from 375 px. */}
          <div className="-mt-1.5 -ml-1.5 flex flex-wrap lg:mt-1 lg:gap-1">
            <Button
              variant="ghost"
              aria-haspopup="dialog"
              className={BULK_ADD}
              onClick={() => setRegularOpen(true)}
            >
              <Repeat aria-hidden="true" />
              {REGULAR_TITLE}
            </Button>
            <Button
              variant="ghost"
              className={BULK_ADD}
              onClick={() => setImporting(true)}
            >
              <ListPlus aria-hidden="true" />
              Importer une liste
            </Button>
          </div>

          {total > 0 ? (
            <div className="mt-1 lg:mt-2 lg:flex lg:items-center lg:gap-4">
              <div className="flex items-center gap-1 lg:flex-[0_1_22rem]">
                <ShoppingSearch
                  value={query}
                  onChange={search}
                  found={
                    searching
                      ? results.reduce(
                          (sum, { lines }) => sum + lines.length,
                          0,
                        )
                      : null
                  }
                  className="min-w-0 flex-1"
                />
                <Link
                  href={STORES_PATH}
                  aria-label="Gérer les magasins"
                  className={cn(ICON_BUTTON, "-mr-1.5 lg:hidden")}
                >
                  <Store aria-hidden="true" />
                </Link>
              </div>

              {showList && !searching ? (
                <div className="flex flex-wrap items-center justify-between gap-x-2 lg:gap-x-4">
                  <Chip
                    pressed={hideSetting === "1"}
                    onClick={() => {
                      setHideSetting(hideSetting === "1" ? null : "1").catch(
                        () => notify(SETTING_FAILED),
                      );
                    }}
                  >
                    {hideSetting === "1" ? <Check aria-hidden="true" /> : null}
                    Masquer les articles pris
                  </Chip>
                  {foldable && toFold.length > 0 ? (
                    <Button
                      variant="ghost"
                      className={cn(
                        BUTTON,
                        "-mr-2 px-2 text-muted-foreground hover:text-foreground max-lg:ml-auto",
                      )}
                      onClick={foldAll}
                    >
                      {someOpen ? FOLD_ALL_ACTION : UNFOLD_ALL_ACTION}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {showList ? (
            <div ref={listRef} className="lg:mt-4 lg:columns-2 lg:gap-6">
              {(searching ? results : list.sections).map((section) => {
                const key = sectionKey(section);
                return (
                  <ShoppingSection
                    key={key}
                    section={section}
                    searching={searching}
                    hideTaken={hideTaken}
                    settling={settling}
                    foldable={foldable}
                    folded={folded.has(key)}
                    open={opened.has(key)}
                    onFold={(on, done) => {
                      if (on || done) {
                        setOpened((current) => toggleSet(current, key, !on));
                      }
                      // Closing a store where everything is taken is no
                      // choice for the next list; opening any store is.
                      if (!on || !done) fold([key], on);
                    }}
                    onCheck={check}
                    onOptions={(line) => setSheet({ line, typed: null })}
                    onClear={(taken) => void clearTaken(section, taken)}
                    {...order.sectionProps(section)}
                  />
                );
              })}
            </div>
          ) : null}

          {showList && !searching && foldable && emptyStores.length > 0 ? (
            <p className="mt-4 flex items-start gap-2 text-sm text-muted-foreground">
              <Store aria-hidden="true" className="mt-0.5 size-4 flex-none" />
              <span>{emptyStoresLabel(emptyStores.map((s) => s.label))}</span>
            </p>
          ) : null}

          {searching && results.length === 0 ? (
            <Empty
              icon={<Search aria-hidden="true" className="size-6" />}
              title={nothingFoundTitle(query)}
              text="La recherche parcourt tous les magasins, les articles pris et les articles pas urgents."
            />
          ) : null}

          {total === 0 ? (
            <Empty
              icon={<ShoppingBasket aria-hidden="true" className="size-6" />}
              title="Rien à acheter pour l’instant"
              text="La liste se remplit toute seule avec les ingrédients des repas de la période prévue. Vous pouvez aussi y ajouter un article à la main."
            >
              <Link
                href="/"
                className={cn(buttonVariants(), BUTTON_PRIMARY, "mt-3")}
              >
                <CalendarDays aria-hidden="true" />
                Prévoir un repas
              </Link>
            </Empty>
          ) : null}

          {showEmpty && notUrgent > 0 ? (
            <Empty
              icon={<Check aria-hidden="true" className="size-6" />}
              title={NOTHING_URGENT_TITLE}
              text={nothingUrgentText(notUrgent)}
            >
              <Button
                variant="outline"
                className={cn(BUTTON_OUTLINE, "mt-3")}
                onClick={() => {
                  order.openLater(
                    list.sections
                      .filter((item) => item.lines.some((l) => l.notUrgent))
                      .map(sectionKey),
                  );
                  review();
                }}
              >
                {SHOW_NOT_URGENT}
              </Button>
            </Empty>
          ) : null}

          {showEmpty && notUrgent === 0 ? (
            <Empty
              icon={<Check aria-hidden="true" className="size-6" />}
              title="Tout est pris"
              text={
                total === 1
                  ? "Le seul article de la liste est coché. Elle se complétera si les menus changent."
                  : `Les ${total} articles de la liste sont cochés. Elle se complétera si les menus changent.`
              }
            >
              <Button
                variant="outline"
                className={cn(BUTTON_OUTLINE, "mt-3")}
                onClick={review}
              >
                Revoir les articles pris
              </Button>
            </Empty>
          ) : null}
        </>
      ) : null}

      {sheetLine && stores ? (
        <ItemSheet
          line={sheetLine}
          stores={stores}
          onClose={() => setSheet(null)}
          onMove={(storeId) => move(sheetLine, storeId)}
          article={
            article && {
              label: article.label ?? sheetLine.label,
              typed: typed?.name ?? null,
            }
          }
          onType={(name) => {
            if (sheet && article) {
              setSheet({ ...sheet, typed: { name, article } });
            }
          }}
          onRename={rename}
          onDelete={() => void remove(sheetLine)}
          onNotUrgent={(notUrgent) => {
            setSheet(null);
            bringBack().then(
              () => order.setNotUrgent(sheetLine, notUrgent),
              () => notify(NOT_URGENT_FAILED),
            );
          }}
          regular={
            regularItems !== undefined &&
            takenLabel(sheetLine.label, regularItems) !== null
          }
          onMakeRegular={(storeId) => void makeRegular(sheetLine, storeId)}
        />
      ) : null}

      {regularOpen && list && stores ? (
        <RegularPanel
          today={today}
          lines={list.lines}
          stores={stores}
          onClose={() => setRegularOpen(false)}
          onAdded={regularAdded}
        />
      ) : null}

      {importing && stores ? (
        <ImportList
          stores={stores}
          onClose={() => setImporting(false)}
          onImported={imported}
        />
      ) : null}

      <UndoToast notice={notice} onDismiss={dismissNotice} />
    </>
  );
}

type FocusTarget = {
  /** The article, by its key; null: none, the field to add one. */
  key: string | null;
  /** Waits for the article to show up again (« Annuler »). */
  wait: boolean;
};

/** The box of an article in the list, by its key. */
function rowOf(list: HTMLElement | null, key: string): HTMLElement | null {
  const row = [
    ...(list?.querySelectorAll<HTMLElement>("[data-line]") ?? []),
  ].find((element) => element.dataset.line === key);
  return row?.querySelector<HTMLElement>('[role="checkbox"]') ?? null;
}

/** The article after this one in its store, or else the one before. */
function neighbourOf(list: HTMLElement | null, key: string): string | null {
  const row = [
    ...(list?.querySelectorAll<HTMLElement>("[data-line]") ?? []),
  ].find((element) => element.dataset.line === key);
  const next = row?.nextElementSibling ?? row?.previousElementSibling;
  return next instanceof HTMLElement ? (next.dataset.line ?? null) : null;
}

type EmptyProps = {
  icon: ReactNode;
  title: string;
  text: string;
  children?: ReactNode;
};

function Empty({ icon, title, text, children }: EmptyProps) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-12 text-center">
      <span className="grid size-14 place-items-center rounded-full bg-accent text-primary">
        {icon}
      </span>
      <h2 className="font-display text-xl/7 font-semibold">{title}</h2>
      <p className="max-w-80 text-sm text-muted-foreground">{text}</p>
      {children}
    </div>
  );
}
