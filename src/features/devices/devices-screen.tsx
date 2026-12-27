"use client";

import {
  ArrowLeft,
  Check,
  CloudOff,
  LogOut,
  Monitor,
  MonitorSmartphone,
  RefreshCw,
  Smartphone,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { BUTTON_DANGER, BUTTON_OUTLINE } from "@/components/ui/styles";
import { disconnectDevices, listDevices } from "@/lib/auth/client";
import { deviceName } from "@/lib/auth/device-name";
import {
  SIGN_IN_PAGE,
  type Device,
  type DeviceSystem,
} from "@/lib/auth/protocol";
import { quoted } from "@/lib/quote";
import { useSyncNow } from "@/lib/sync/hooks";
import { cn } from "@/lib/utils";

import {
  activeText,
  capitalized,
  connectedText,
  deviceSubject,
} from "./devices-text";

type View =
  | { kind: "loading" | "offline" | "unavailable" }
  /** `now`: when the list came, which its dates are told from. */
  | { kind: "list"; devices: Device[]; now: Date };

/** One device, or all the others. */
type Target = Device | "others";
const OTHERS = "others";
const keyOf = (target: Target) => (target === OTHERS ? OTHERS : target.id);

type Result = { failed: boolean; title: string; text: string };

const LOADING: View = { kind: "loading" };

/**
 * The devices the account is open on, and how to disconnect them (ticket
 * #220). The list comes from the server and is never kept on the device: an
 * old copy could show as connected a device that no longer is.
 */
export function DevicesScreen() {
  const syncNow = useSyncNow();
  const [view, setView] = useState<View>(LOADING);
  const [confirming, setConfirming] = useState<Target | null>(null);
  const [sending, setSending] = useState<ReadonlySet<string>>(new Set());
  const [result, setResult] = useState<Result | null>(null);
  const message = useRef<HTMLDivElement>(null);
  /** The last list asked for: the answer of an earlier one is dropped. */
  const asked = useRef(0);

  const load = useCallback(() => {
    const request = ++asked.current;
    return listDevices().then((answer) => {
      if (request !== asked.current) return;
      if (answer.ok) {
        setView({ kind: "list", devices: answer.devices, now: new Date() });
        return;
      }
      // This session is over: the sync locks the device, or empties it.
      if (answer.reason === "refused") syncNow();
      // A list already there stays: only opening the screen needs the network.
      setView((current) =>
        current.kind === "list"
          ? current
          : { kind: navigator.onLine === false ? "offline" : "unavailable" },
      );
    });
  }, [syncNow]);

  useEffect(() => {
    const loadIfVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    void load();
    window.addEventListener("online", load);
    document.addEventListener("visibilitychange", loadIfVisible);
    return () => {
      window.removeEventListener("online", load);
      document.removeEventListener("visibilitychange", loadIfVisible);
      // Next.js keeps the state of a page left: coming back starts again.
      asked.current += 1;
      setView(LOADING);
      setConfirming(null);
      setResult(null);
    };
  }, [load]);

  // The message is at the top, and the button may be far below on a phone.
  // Once disconnected, the row that had the focus is gone: the message has it.
  useEffect(() => {
    if (result === null) return;
    if (!result.failed) message.current?.focus({ preventScroll: true });
    message.current?.scrollIntoView?.({ block: "nearest" });
  }, [result]);

  async function disconnect(target: Target) {
    const key = keyOf(target);
    setConfirming(null);
    setResult(null);
    setSending((keys) => new Set(keys).add(key));
    const answer = await disconnectDevices(
      target === OTHERS ? { others: true } : { id: target.id },
    );
    setSending((keys) => new Set([...keys].filter((other) => other !== key)));
    if (!answer.ok) {
      if (answer.reason === "refused") syncNow();
      setResult(failureOf(target));
      return;
    }
    // A list asked for before this answer may still hold the device.
    asked.current += 1;
    setView((current) =>
      current.kind === "list"
        ? {
            ...current,
            devices: current.devices.filter(
              (device) =>
                device.isCurrent ||
                (target !== OTHERS && device.id !== target.id),
            ),
          }
        : current,
    );
    setResult(successOf(target, answer.disconnected.length > 0));
  }

  return (
    <>
      <Link
        href={SIGN_IN_PAGE}
        className="-mb-1 -ml-1 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground [&_svg]:size-4.5"
      >
        <ArrowLeft aria-hidden="true" />
        Compte
      </Link>
      <PageHeader
        title="Appareils connectés"
        description="Là où votre compte est ouvert."
      />

      <div className="max-w-160">
        {result?.failed === true ? (
          <div
            ref={message}
            role="alert"
            className="mt-3 flex scroll-mt-[calc(env(safe-area-inset-top)+1rem)] items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive-soft p-3 text-sm"
          >
            <TriangleAlert
              aria-hidden="true"
              className="mt-px size-5 flex-none text-destructive"
            />
            <p>
              <span className="font-semibold text-destructive">
                {result.title}
              </span>{" "}
              {result.text}
            </p>
          </div>
        ) : null}
        {result?.failed === false ? (
          <div
            ref={message}
            role="status"
            tabIndex={-1}
            className="mt-3 flex scroll-mt-[calc(env(safe-area-inset-top)+1rem)] items-start gap-2.5 rounded-lg bg-muted p-3 text-sm text-muted-foreground outline-none"
          >
            <Check aria-hidden="true" className="mt-px size-5 flex-none" />
            <p>
              <strong className="font-semibold text-foreground">
                {result.title}
              </strong>{" "}
              {result.text}
            </p>
          </div>
        ) : null}

        {view.kind === "list" ? (
          <DeviceLists
            devices={view.devices}
            now={view.now}
            sending={sending}
            onDisconnect={setConfirming}
          />
        ) : null}
        {view.kind === "loading" ? (
          <p role="status" className="mt-2 text-muted-foreground">
            Chargement de vos appareils…
          </p>
        ) : null}
        {view.kind === "offline" ? (
          <Empty
            role="status"
            icon={CloudOff}
            title="Liste indisponible hors ligne"
            text="Vos appareils connectés s'afficheront ici dès le retour du réseau."
          />
        ) : null}
        {view.kind === "unavailable" ? (
          <Empty
            role="alert"
            icon={TriangleAlert}
            title="Liste indisponible pour le moment"
            text="Le serveur n'a pas répondu. Vérifiez votre réseau, puis réessayez."
          >
            <Button
              type="button"
              variant="outline"
              className={cn(BUTTON_OUTLINE, "mt-3")}
              onClick={() => {
                setView(LOADING);
                void load();
              }}
            >
              <RefreshCw aria-hidden="true" />
              Réessayer
            </Button>
          </Empty>
        ) : null}
      </div>

      <ConfirmDialog
        open={confirming !== null}
        onCancel={() => setConfirming(null)}
        onConfirm={() => {
          if (confirming) void disconnect(confirming);
        }}
        title={
          confirming === null
            ? ""
            : confirming === OTHERS
              ? "Déconnecter tous les autres appareils ?"
              : `Déconnecter ${deviceName(confirming)} ?`
        }
        description={
          view.kind === "list" && confirming !== null ? (
            confirming === OTHERS ? (
              `À leur prochaine ouverture en ligne, vos ${othersOf(view.devices).length} autres appareils seront vidés de leurs menus, plats et listes. Leurs modifications pas encore synchronisées seront perdues. Cet appareil reste connecté.`
            ) : (
              <>
                <span className="block">
                  {capitalized(connectedText(confirming, "long"))},{" "}
                  {activeText(confirming, view.now, "long")}.
                </span>
                <span className="mt-2 block">
                  À sa prochaine ouverture en ligne, il sera vidé de ses menus,
                  plats et listes. Ses modifications pas encore synchronisées
                  seront perdues.
                </span>
              </>
            )
          ) : (
            ""
          )
        }
        confirmLabel="Déconnecter"
        destructive
      />
    </>
  );
}

const othersOf = (devices: Device[]) =>
  devices.filter((device) => !device.isCurrent);

function failureOf(target: Target): Result {
  return {
    failed: true,
    title: "Déconnexion impossible pour le moment.",
    text: `${
      target === OTHERS
        ? "Vos autres appareils restent"
        : `${deviceSubject(target)} reste`
    } dans la liste. Vérifiez votre réseau, puis réessayez.`,
  };
}

/**
 * `done` is false when the session was over already (expired, signed out
 * since the list came): nothing says then that the device will be emptied.
 */
function successOf(target: Target, done: boolean): Result {
  if (target === OTHERS) {
    return done
      ? {
          failed: false,
          title: "Vos autres appareils sont déconnectés.",
          text: "Chacun sera vidé à sa prochaine ouverture en ligne.",
        }
      : {
          failed: false,
          title: "Vos autres appareils n'étaient déjà plus connectés.",
          text: "",
        };
  }
  return done
    ? {
        failed: false,
        title: `${deviceSubject(target)} est déconnecté.`,
        text: "Il sera vidé à sa prochaine ouverture en ligne.",
      }
    : {
        failed: false,
        title: `${deviceSubject(target)} n'était déjà plus connecté.`,
        text: "",
      };
}

const SECTION_LABEL =
  "mt-4 mb-2 text-xs font-semibold tracking-[0.08em] text-muted-foreground uppercase";
const HINT = "mt-2 text-sm text-muted-foreground";
const LIST =
  "divide-y divide-border overflow-hidden rounded-xl border border-border bg-card";

function DeviceLists({
  devices,
  now,
  sending,
  onDisconnect,
}: {
  devices: Device[];
  now: Date;
  sending: ReadonlySet<string>;
  onDisconnect: (target: Target) => void;
}) {
  const current = devices.find((device) => device.isCurrent);
  const others = othersOf(devices);
  return (
    <>
      {current ? (
        <section aria-labelledby="this-device">
          <h2 id="this-device" className={SECTION_LABEL}>
            Cet appareil
          </h2>
          <ul aria-labelledby="this-device" className={LIST}>
            <DeviceRow device={current} activity="Actif en ce moment" />
          </ul>
          <p className={HINT}>
            Pour le déconnecter, revenez à Compte, puis{" "}
            {quoted("Se déconnecter")}.
          </p>
        </section>
      ) : null}

      <section aria-labelledby="other-devices">
        <h2 id="other-devices" className={SECTION_LABEL}>
          Autres appareils
        </h2>
        {others.length > 0 ? (
          <ul aria-labelledby="other-devices" className={LIST}>
            {others.map((device) => (
              <DeviceRow
                key={device.id}
                device={device}
                activity={capitalized(activeText(device, now, "short"))}
              >
                <DisconnectButton
                  device={device}
                  sending={sending.has(device.id) || sending.has(OTHERS)}
                  onPress={() => onDisconnect(device)}
                />
              </DeviceRow>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">
            Aucun autre appareil n&apos;est connecté à votre compte.
          </p>
        )}
        {others.length > 1 ? (
          <Button
            type="button"
            variant="outline"
            aria-disabled={sending.has(OTHERS)}
            className={cn(
              BUTTON_DANGER,
              "mt-3 w-full aria-disabled:opacity-50 lg:w-auto",
            )}
            onClick={() => {
              if (!sending.has(OTHERS)) onDisconnect(OTHERS);
            }}
          >
            <LogOut aria-hidden="true" />
            Déconnecter tous les autres appareils
          </Button>
        ) : null}
        <p className={HINT}>
          Un appareil resté trois mois sans servir, ou connecté depuis six mois,
          redemande un code et quitte cette liste. Il n&apos;est pas vidé pour
          autant.
        </p>
      </section>
    </>
  );
}

const PHONES: DeviceSystem[] = ["iphone", "ipad", "android"];

function DeviceIcon({ system }: { system: DeviceSystem }) {
  const Icon =
    system === "unknown"
      ? MonitorSmartphone
      : PHONES.includes(system)
        ? Smartphone
        : Monitor;
  return (
    <Icon
      aria-hidden="true"
      className="size-5 flex-none text-muted-foreground"
    />
  );
}

function DeviceRow({
  device,
  activity,
  children,
}: {
  device: Device;
  activity: string;
  children?: ReactNode;
}) {
  return (
    <li className="flex min-h-14 items-center gap-2.5 p-3">
      <DeviceIcon system={device.system} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium">{deviceName(device)}</span>
        <span className="text-sm text-muted-foreground">{activity}</span>
        <span className="text-sm text-muted-foreground">
          {capitalized(connectedText(device, "short"))}
        </span>
      </div>
      {children}
    </li>
  );
}

/** Greyed while it is sent, but still there: the row does not move. */
function DisconnectButton({
  device,
  sending,
  onPress,
}: {
  device: Device;
  sending: boolean;
  onPress: () => void;
}) {
  const target = `${deviceName(device)}, ${connectedText(device, "long")}`;
  return (
    <Button
      type="button"
      variant="outline"
      aria-label={
        sending ? `Déconnexion en cours de ${target}` : `Déconnecter ${target}`
      }
      aria-disabled={sending}
      className={cn(
        BUTTON_OUTLINE,
        "flex-none px-2.5 aria-disabled:opacity-50",
      )}
      onClick={() => {
        if (!sending) onPress();
      }}
    >
      Déconnecter
    </Button>
  );
}

function Empty({
  role,
  icon: Icon,
  title,
  text,
  children,
}: {
  role: "status" | "alert";
  icon: LucideIcon;
  title: string;
  text: string;
  children?: ReactNode;
}) {
  return (
    <div
      role={role}
      className="mt-4 flex flex-col items-center gap-2 rounded-2xl border border-dashed border-input px-6 py-10 text-center"
    >
      <span className="mb-1 grid size-14 place-items-center rounded-full bg-accent text-primary">
        <Icon aria-hidden="true" className="size-6" />
      </span>
      <h2 className="font-display text-xl/7 font-semibold">{title}</h2>
      <p className="max-w-88 text-sm text-muted-foreground">{text}</p>
      {children}
    </div>
  );
}
