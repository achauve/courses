"use client";

import { useEffect, useRef, useState } from "react";

import {
  type ShoppingLineView,
  type ShoppingSection,
  useDeviceSetting,
  useLocalStore,
} from "@/lib/local-db/hooks";
import type { ShoppingLineSource } from "@/lib/model/shopping-list";

import { writtenOrder, zoneChanges, type Arrangement } from "./order-moves";
import {
  addedOrderMessage,
  NOT_URGENT_FAILED,
  notUrgentMessage,
  ORDER_FAILED,
  orderKeptMessage,
} from "./order-text";
import { sectionKey } from "./shopping-section";
import { storeName } from "./shopping-text";

/**
 * Key of the device setting: the stores whose « Pas urgent » is unfolded
 * (`sectionKey`), as a JSON list. Never synced: each phone keeps its own.
 */
export const LATER_OPEN = "shopping.later-open";

/** How long a line put back to buy keeps its background. */
const ARRIVED_MS = 1500;

type Notify = (message: string, onUndo?: () => void) => void;

/** What one time in the mode « Ordonner » changed, for its « Annuler ». */
interface Session {
  key: string;
  storeId: string | null;
  name: string;
  /** The places of before, per label, the first one kept. */
  places: Map<string, number | null>;
  /** The lines that changed section, with the value to put back. */
  zones: { sources: ShoppingLineSource[]; notUrgent: boolean }[];
  /** The moves of this time are written one after the other. */
  writes: Promise<unknown>;
}

/**
 * « Pas urgent » and the order of the stores, on the shopping list (ticket
 * #138): what each section needs, and the action of the sheet. Every move is
 * written when it is made; « Terminé » only leaves the mode, with an
 * « Annuler » that takes back all the moves of that time.
 */
export function useShoppingOrder(
  notify: Notify,
  /** This line is put back to buy: its store may be folded (ticket #276). */
  onBackToBuy: (line: ShoppingLineView) => void,
) {
  const localStore = useLocalStore();
  const [openSetting, setOpenSetting] = useDeviceSetting(LATER_OPEN);
  const [ordering, setOrdering] = useState<string | null>(null);
  const [arrived, setArrived] = useState<ReadonlySet<string>>(new Set());
  const session = useRef<Session | null>(null);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach(clearTimeout);
  }, []);

  const opened = parseKeys(openSetting);

  const toggleLater = (key: string, open = !opened.has(key)) => {
    const next = new Set(opened);
    if (open) next.add(key);
    else next.delete(key);
    setOpenSetting(next.size === 0 ? null : JSON.stringify([...next])).catch(
      () => notify("Le réglage n’a pas pu être enregistré. Réessayez."),
    );
  };

  const flash = (key: string) => {
    setArrived((current) => new Set(current).add(key));
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      setArrived((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    }, ARRIVED_MS);
    timers.current.add(timer);
  };

  /** « Passer en pas urgent » or « Remettre à acheter », out of the mode. */
  const setNotUrgent = (line: ShoppingLineView, notUrgent: boolean) => {
    const ref = { sources: line.sources };
    if (!notUrgent) onBackToBuy(line);
    localStore.shopping
      .setNotUrgent(ref, notUrgent)
      .then(() => {
        if (!notUrgent) {
          flash(line.key);
          return;
        }
        // It may fall into a folded section: a message says where it went.
        notify(notUrgentMessage(line.label), () => {
          onBackToBuy(line);
          localStore.shopping
            .setNotUrgent(ref, false)
            .then(() => flash(line.key))
            .catch(() => notify(NOT_URGENT_FAILED));
        });
      })
      .catch((error: unknown) => {
        console.error(error);
        notify(NOT_URGENT_FAILED);
      });
  };

  /** Leaves the mode; « Ordre retenu pour… » if something was moved. */
  const done = () => {
    const ended = session.current;
    session.current = null;
    setOrdering(null);
    if (ended === null) return;
    // Once the moves made are written.
    void ended.writes.then(() => kept(ended));
  };
  const kept = (ended: Session) => {
    if (ended.places.size === 0 && ended.zones.length === 0) return;
    notify(orderKeptMessage(ended.name), () => {
      (async () => {
        await localStore.shopping.restorePlaces(ended.storeId, ended.places);
        for (const { sources, notUrgent } of ended.zones) {
          await localStore.shopping.setNotUrgent({ sources }, notUrgent);
        }
      })().catch(() => notify(ORDER_FAILED));
    });
  };

  const order = (section: ShoppingSection) => {
    // One store at a time: opening another one ends the first.
    if (session.current !== null) done();
    const key = sectionKey(section);
    session.current = {
      key,
      storeId: section.store?.id ?? null,
      name: storeName(section.store),
      places: new Map(),
      zones: [],
      writes: Promise.resolve(),
    };
    setOrdering(key);
  };

  /** Resolves once the move is written, with false if it could not be. */
  const arrange = async (
    section: ShoppingSection,
    before: Arrangement,
    after: Arrangement,
  ): Promise<boolean> => {
    const current = session.current;
    if (current === null || current.key !== sectionKey(section)) return false;
    const written = current.writes.then(() =>
      write(current, section, before, after),
    );
    current.writes = written;
    return written;
  };
  const write = async (
    current: Session,
    section: ShoppingSection,
    before: Arrangement,
    after: Arrangement,
  ): Promise<boolean> => {
    const byKey = new Map(section.lines.map((line) => [line.key, line]));
    try {
      for (const change of zoneChanges(before, after)) {
        const line = byKey.get(change.key);
        if (line === undefined) continue;
        current.zones.unshift({
          sources: line.sources,
          notUrgent: !change.notUrgent,
        });
        await localStore.shopping.setNotUrgent(line, change.notUrgent);
      }
      const places = await localStore.shopping.placeLines(
        current.storeId,
        writtenOrder(section.lines, after),
      );
      for (const [label, position] of places) {
        if (!current.places.has(label)) current.places.set(label, position);
      }
      return true;
    } catch (error) {
      console.error(error);
      notify(ORDER_FAILED);
      return false;
    }
  };

  const reset = async (section: ShoppingSection) => {
    const storeId = section.store?.id ?? null;
    try {
      const previous = await localStore.shopping.resetOrder(storeId);
      notify(addedOrderMessage(storeName(section.store)), () => {
        localStore.shopping
          .restoreOrder(storeId, previous)
          .catch(() => notify(ORDER_FAILED));
      });
    } catch (error) {
      console.error(error);
      notify(ORDER_FAILED);
    }
  };

  /** The props of `ShoppingSection` for « Pas urgent » and the order. */
  const sectionProps = (section: ShoppingSection) => {
    const key = sectionKey(section);
    return {
      laterOpen: opened.has(key),
      onLaterToggle: () => toggleLater(key),
      onBackToBuy: (line: ShoppingLineView) => setNotUrgent(line, false),
      arrived,
      ordering: ordering === key,
      onOrder: () => order(section),
      onDone: done,
      onArrange: (before: Arrangement, after: Arrangement) =>
        arrange(section, before, after),
      onReset: () => void reset(section),
    };
  };

  return {
    sectionProps,
    setNotUrgent,
    /** A store is in the mode « Ordonner ». */
    active: ordering !== null,
    /** Leaves that mode, as « Terminé » does. */
    done,
    /** Gives the line of this key its background a moment. */
    flash,
    /** Unfolds « Pas urgent » in these stores (« Voir les articles pas urgents »). */
    openLater: (keys: string[]) => {
      const next = new Set([...opened, ...keys]);
      setOpenSetting(JSON.stringify([...next])).catch(() =>
        notify("Le réglage n’a pas pu être enregistré. Réessayez."),
      );
    },
    /** `undefined` while the setting is read, so nothing flashes. */
    ready: openSetting !== undefined,
  };
}

/** The stores of a device setting, none when it cannot be read. */
export function parseKeys(
  value: string | null | undefined,
): ReadonlySet<string> {
  if (!value) return new Set();
  try {
    const keys: unknown = JSON.parse(value);
    return new Set(
      Array.isArray(keys)
        ? keys.filter((key): key is string => typeof key === "string")
        : [],
    );
  } catch {
    return new Set();
  }
}
