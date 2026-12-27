"use client";

import {
  CloudUpload,
  Info,
  LogOut,
  Mail,
  MonitorSmartphone,
  Soup,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from "react";

import { DEVICES_PATH } from "@/components/app-shell/navigation";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { BUTTON_OUTLINE, BUTTON_PRIMARY, FIELD } from "@/components/ui/styles";
import { APP_NAME } from "@/lib/app";
import {
  requestSignIn,
  signOut,
  verifySignIn,
  type VerifyResult,
} from "@/lib/auth/client";
import { CODE_LENGTH, type VerifyRequest } from "@/lib/auth/protocol";
import {
  useAccount,
  useAccountRecorder,
  useDeviceLock,
  useOnDeviceOpened,
  usePendingChangeCount,
  useSignedOut,
} from "@/lib/local-db/hooks";
import { useSyncAndWait, useSyncNow } from "@/lib/sync/hooks";
import { cn } from "@/lib/utils";

import { CodeInput } from "./code-input";
import {
  CODE_EXPIRED,
  CODE_SENT_SUFFIX,
  NOTHING_RECEIVED,
  NOTHING_RECEIVED_FOR_ACCOUNT,
  INVALID_EMAIL,
  IPHONE_NOTE,
  LINK_EXPIRED,
  OTHER_ACCOUNT,
  OTHER_ACCOUNT_NOTE,
  PRIVATE_NOTE,
  SIGN_OUT_SYNC_TIMEOUT,
  UNAVAILABLE,
  VERIFY_UNAVAILABLE,
  countdown,
  invalidCodeMessage,
  lostChangesNote,
  pendingChangesSubject,
  tooManyRequestsMessage,
  unsentChangesWarning,
} from "./sign-in-text";

type CodeError =
  | { kind: "invalid"; attemptsLeft: number }
  | { kind: "expired" }
  | { kind: "message"; text: string };

type Step =
  | { kind: "start" }
  | { kind: "email"; error: string | null }
  | {
      kind: "code";
      email: string;
      challengeId: string;
      resendAt: number;
      error: CodeError | null;
    }
  | { kind: "link"; error: string | null }
  | { kind: "signedOut" };

const LINK_TOKEN = /(?:^#|&)jeton=([\w-]{43})(?:&|$)/;

/** Seconds left before `time`, every second; 0 once it is past. */
function useSecondsUntil(time: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (time === null) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [time]);
  return time === null ? 0 : Math.max(0, (time - now) / 1000);
}

/** A link opened in a tab already on this page changes the fragment only. */
const subscribeToHash = (onChange: () => void) => {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
};
const subscribeNever = () => () => {};

/** What the address of the page says, read once it is in a browser. */
function useLocation(): { hash: string; search: string } | null {
  const hash = useSyncExternalStore(
    subscribeToHash,
    () => window.location.hash,
    () => null,
  );
  const search = useSyncExternalStore(
    subscribeNever,
    () => window.location.search,
    () => null,
  );
  return hash === null || search === null ? null : { hash, search };
}

/**
 * Sign-in, outside the navigation of the application (design/mockups/
 * connexion.html): the address, then the six-digit code of the email. The
 * link of the email lands here too. Signed in, the same page shows the
 * account and how to sign out. It is the only page a locked device shows
 * (ticket #116): once the server refused the session, it asks for a code
 * for the address of the account only.
 */
export function SignInScreen() {
  const router = useRouter();
  const account = useAccount();
  const recorder = useAccountRecorder();
  const syncNow = useSyncNow();
  const syncAndWait = useSyncAndWait();
  const signedOut = useSignedOut();
  const lock = useDeviceLock();
  const pendingCount = usePendingChangeCount() ?? 0;
  const location = useLocation();
  const hashToken = location ? LINK_TOKEN.exec(location.hash)?.[1] : undefined;
  // The session refused: the address of the account, and nothing else.
  const reconnecting = lock === "sessionRefused" && account !== null;

  const [step, setStep] = useState<Step>({ kind: "start" });
  const [email, setEmail] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  // Changes that could not leave, while the person decides to lose them.
  const [unsent, setUnsent] = useState<number | null>(null);
  // The link being checked: the address no longer holds it by then.
  const [checkingLink, setCheckingLink] = useState(false);
  const checkedTokens = useRef(new Set<string>());

  const address = reconnecting
    ? (account?.email ?? "")
    : (email ?? account?.email ?? "");

  // Signed in again in another tab: this one opens the application again.
  useOnDeviceOpened(() => router.replace("/"));

  /** Says which account this device holds: the server opens no other. */
  async function accountOfDevice(): Promise<{ account?: string }> {
    const current = await recorder.readAccount();
    return current === null ? {} : { account: current.email };
  }

  /**
   * Records the account, and opens the application. False, and nothing
   * recorded, for another account than the one of the device: the changes
   * waiting here are its own, and would leave under the other name. The
   * session the server just opened for it is ended at once.
   */
  async function signedIn(
    result: Extract<VerifyResult, { ok: true }>,
  ): Promise<boolean> {
    const current = await recorder.readAccount();
    if (
      current !== null &&
      current.email.toLowerCase() !== result.email.toLowerCase()
    ) {
      await signOut();
      return false;
    }
    await recorder.signedIn({
      email: result.email,
      displayName: result.displayName,
    });
    // What waited on the device leaves now.
    syncNow();
    // Next.js keeps the state of a page left: coming back shows the account.
    setStep({ kind: "start" });
    setEmail(null);
    setCode("");
    router.replace("/");
    return true;
  }

  // The link of the email: its token is in the fragment, which no server
  // ever receives. It is taken out of the address at once, and checked once.
  useEffect(() => {
    if (hashToken === undefined || checkedTokens.current.has(hashToken)) return;
    checkedTokens.current.add(hashToken);
    window.history.replaceState(
      null,
      "",
      window.location.pathname + window.location.search,
    );
    void (async () => {
      setCheckingLink(true);
      const result = await verifySignIn({
        token: hashToken,
        ...(await accountOfDevice()),
      });
      setCheckingLink(false);
      if (result.ok) {
        if (!(await signedIn(result))) {
          setStep({ kind: "link", error: OTHER_ACCOUNT });
        }
      } else {
        setStep({
          kind: "link",
          error:
            result.reason === "unavailable"
              ? VERIFY_UNAVAILABLE
              : result.reason === "otherAccount"
                ? OTHER_ACCOUNT
                : result.reason === "tooManyRequests"
                  ? tooManyRequestsMessage(result.retryAfter)
                  : LINK_EXPIRED,
        });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per link
  }, [hashToken]);

  async function askForCode(target: string) {
    setBusy(true);
    const result = await requestSignIn(target);
    setBusy(false);
    if (result.ok) {
      setCode("");
      setStep({
        kind: "code",
        email: target.trim(),
        challengeId: result.challengeId,
        resendAt: Date.now() + result.resendAfter * 1000,
        error: null,
      });
      return;
    }
    const error =
      result.reason === "invalidEmail"
        ? INVALID_EMAIL
        : result.reason === "tooManyRequests"
          ? tooManyRequestsMessage(result.retryAfter)
          : UNAVAILABLE;
    if (step.kind === "code") {
      setStep({ ...step, error: { kind: "message", text: error } });
    } else {
      setStep({ kind: "email", error });
    }
  }

  async function submitCode(digits: string) {
    if (step.kind !== "code" || busy) return;
    setBusy(true);
    const request: VerifyRequest = {
      challengeId: step.challengeId,
      code: digits,
      ...(await accountOfDevice()),
    };
    const result = await verifySignIn(request);
    setBusy(false);
    if (result.ok) {
      if (!(await signedIn(result))) {
        setStep({ ...step, error: { kind: "message", text: OTHER_ACCOUNT } });
      }
      return;
    }
    let error: CodeError;
    if (result.reason === "invalidCode" && result.attemptsLeft > 0) {
      error = { kind: "invalid", attemptsLeft: result.attemptsLeft };
    } else if (result.reason === "unavailable") {
      error = { kind: "message", text: VERIFY_UNAVAILABLE };
    } else if (result.reason === "tooManyRequests") {
      error = {
        kind: "message",
        text: tooManyRequestsMessage(result.retryAfter),
      };
    } else if (result.reason === "otherAccount") {
      error = { kind: "message", text: OTHER_ACCOUNT };
    } else {
      error = { kind: "expired" };
    }
    setStep({ ...step, error });
  }

  async function leave() {
    setBusy(true);
    // What waits on the device leaves first, if it can.
    if ((await recorder.countPendingChanges()) > 0) {
      await Promise.race([
        syncAndWait(),
        new Promise((resolve) => setTimeout(resolve, SIGN_OUT_SYNC_TIMEOUT)),
      ]);
    }
    const left = await recorder.countPendingChanges();
    if (left > 0) {
      setBusy(false);
      setUnsent(left);
      return;
    }
    await purge();
  }

  async function purge() {
    setBusy(true);
    setUnsent(null);
    try {
      // The device is emptied first: the server is told afterwards, by the
      // effect below, and again until it answers.
      await recorder.purge({ revocationPending: true });
      setEmail(null);
      setCode("");
      setStep({ kind: "signedOut" });
    } finally {
      setBusy(false);
    }
  }

  // Signed out without the server knowing yet (offline, server down, page
  // closed too soon): the session is revoked as soon as it can be, so that
  // the cookie left on this device no longer opens it.
  const revocationPending = signedOut?.revocationPending === true;
  // Not while signing in again: the new session's cookie would go with the
  // request, and the new session would be the one revoked.
  const signingIn =
    step.kind === "code" || checkingLink || hashToken !== undefined;
  useEffect(() => {
    if (!revocationPending || signingIn) return;
    let asking = false;
    const revoke = async () => {
      if (asking) return;
      asking = true;
      if (await signOut()) await recorder.sessionRevoked();
      asking = false;
    };
    void revoke();
    window.addEventListener("online", revoke);
    return () => window.removeEventListener("online", revoke);
  }, [revocationPending, signingIn, recorder]);

  const waitingForLink =
    checkingLink || (hashToken !== undefined && step.kind === "start");
  if (
    location === null ||
    account === undefined ||
    signedOut === undefined ||
    lock === undefined ||
    waitingForLink
  ) {
    return (
      <Shell>
        <Heading title="Connexion" text="Connexion en cours…" />
      </Shell>
    );
  }

  if (step.kind === "code") {
    return (
      <CodeStep
        step={step}
        code={code}
        busy={busy}
        onCode={(next) => {
          setCode(next);
          if (
            step.error?.kind === "invalid" ||
            step.error?.kind === "message"
          ) {
            setStep({ ...step, error: null });
          }
        }}
        onSubmit={submitCode}
        onResend={() => askForCode(step.email)}
        onChangeAddress={
          reconnecting
            ? undefined
            : () => setStep({ kind: "email", error: null })
        }
      />
    );
  }

  const showAccount =
    lock === "open" && account?.signedIn === true && step.kind === "start";
  if (showAccount) {
    return (
      <Shell>
        <Heading
          title={`Bonjour ${account.displayName}`}
          text={
            <>
              Vous êtes connecté avec <strong>{account.email}</strong>.
            </>
          }
        />
        <div className="flex flex-col gap-2">
          <Link
            href="/"
            className={cn(
              BUTTON_PRIMARY,
              buttonLayout,
              "bg-primary text-primary-foreground",
            )}
          >
            Retour à l&apos;application
          </Link>
          <Link
            href={DEVICES_PATH}
            className={cn(BUTTON_OUTLINE, buttonLayout)}
          >
            <MonitorSmartphone aria-hidden="true" />
            Appareils connectés
          </Link>
          <Button
            type="button"
            variant="outline"
            className={cn(BUTTON_OUTLINE, "w-full")}
            disabled={busy}
            onClick={leave}
          >
            <LogOut aria-hidden="true" />
            Se déconnecter
          </Button>
        </div>
        <p className="border-t border-border pt-4 text-sm text-muted-foreground">
          Se déconnecter efface de cet appareil les menus, plats et listes : ils
          restent sur le serveur et reviendront à la prochaine connexion. Les
          modifications en attente sont envoyées avant.
        </p>
        <ConfirmDialog
          open={unsent !== null}
          onCancel={() => setUnsent(null)}
          onConfirm={() => void purge()}
          title="Perdre les modifications non envoyées ?"
          description={unsentChangesWarning(unsent ?? 0)}
          confirmLabel="Se déconnecter quand même"
          destructive
        />
      </Shell>
    );
  }

  const emptied = step.kind === "signedOut" || signedOut !== null;
  const error =
    step.kind === "email" || step.kind === "link" ? step.error : null;

  return (
    <Shell>
      <Heading
        title={reconnecting ? "Reconnectez-vous" : "Connexion"}
        text={
          reconnecting ? (
            <>
              Votre session a expiré. Recevez un nouveau code à{" "}
              <strong>{address}</strong> pour rouvrir l&apos;application.
            </>
          ) : (
            "Saisissez votre adresse e-mail : vous recevrez un lien et un code de connexion."
          )
        }
      />
      {emptied ? (
        signedOut?.lostChanges === undefined ? (
          <Banner title="Vous êtes déconnecté.">
            Les menus, plats et listes ont été effacés de cet appareil. Ils
            reviendront à la prochaine connexion.
          </Banner>
        ) : (
          <Banner
            title="Cet appareil a été déconnecté depuis un autre."
            icon={LogOut}
          >
            Les menus, plats et listes en ont été effacés. Ils reviendront à la
            prochaine connexion. {lostChangesNote(signedOut.lostChanges)}
          </Banner>
        )
      ) : reconnecting ? (
        <Banner title="Rien n'est perdu.">
          {pendingChangesSubject(pendingCount)}{" "}
          {pendingCount === 1 ? "reste enregistrée" : "restent enregistrées"}{" "}
          sur cet appareil et {pendingCount === 1 ? "partira" : "partiront"} dès
          votre reconnexion.
        </Banner>
      ) : null}
      {reconnecting ? (
        <>
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              void askForCode(address);
            }}
          >
            {error !== null ? <FieldError>{error}</FieldError> : null}
            <Button
              type="submit"
              className={cn(BUTTON_PRIMARY, "w-full")}
              disabled={busy}
            >
              <Mail aria-hidden="true" />
              Recevoir mon code
            </Button>
            <Button
              type="button"
              variant="outline"
              className={cn(BUTTON_OUTLINE, "w-full")}
              disabled={busy}
              onClick={leave}
            >
              <LogOut aria-hidden="true" />
              Se déconnecter
            </Button>
          </form>
          <p className="border-t border-border pt-4 text-sm text-muted-foreground">
            {OTHER_ACCOUNT_NOTE}
          </p>
          <ConfirmDialog
            open={unsent !== null}
            onCancel={() => setUnsent(null)}
            onConfirm={() => void purge()}
            title="Perdre les modifications non envoyées ?"
            description={unsentChangesWarning(unsent ?? 0)}
            confirmLabel="Se déconnecter quand même"
            destructive
          />
        </>
      ) : (
        <>
          <EmailForm
            value={address}
            error={error}
            busy={busy}
            onChange={(next) => {
              setEmail(next);
              if (error !== null) setStep({ kind: "email", error: null });
            }}
            onSubmit={() => askForCode(address)}
          />
          <p className="border-t border-border pt-4 text-sm text-muted-foreground">
            {PRIVATE_NOTE}
          </p>
        </>
      )}
    </Shell>
  );
}

const buttonLayout = "inline-flex w-full items-center justify-center border";

const linkClass =
  "inline-flex min-h-11 items-center px-1 text-sm font-semibold text-primary underline underline-offset-3";

function Shell({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center px-4 pt-[calc(1.5rem+env(safe-area-inset-top))] pb-[calc(1.5rem+env(safe-area-inset-bottom))] lg:justify-center">
      <section className="flex w-full max-w-100 flex-col gap-6 lg:max-w-112 lg:rounded-[calc(var(--radius)+4px)] lg:border lg:border-border lg:bg-card lg:p-10 lg:shadow-sm">
        <div className="mb-4 flex min-h-11 items-center gap-2.5">
          <span className="grid size-9 place-items-center rounded-lg bg-primary text-primary-foreground">
            <Soup aria-hidden="true" className="size-5" />
          </span>
          <span className="font-display text-lg/5 font-semibold tracking-[-0.01em]">
            {APP_NAME}
          </span>
        </div>
        {children}
      </section>
    </main>
  );
}

function Heading({ title, text }: { title: string; text: ReactNode }) {
  return (
    <div>
      <h1 className="font-display text-[1.75rem]/[2.125rem] font-semibold tracking-tight">
        {title}
      </h1>
      <p className="mt-2 text-muted-foreground [&_strong]:font-semibold [&_strong]:[overflow-wrap:anywhere] [&_strong]:text-foreground">
        {text}
      </p>
    </div>
  );
}

function Banner({
  title,
  icon: Icon = CloudUpload,
  children,
}: {
  title: string;
  icon?: LucideIcon;
  children: ReactNode;
}) {
  return (
    <div
      role="status"
      className="flex items-start gap-2.5 rounded-lg border border-warning/30 bg-warning-soft p-3 text-sm"
    >
      <Icon
        aria-hidden="true"
        className="mt-px size-5 flex-none text-warning"
      />
      <p>
        <span className="font-semibold text-warning">{title}</span> {children}
      </p>
    </div>
  );
}

function FieldError({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p
      id={id}
      role="alert"
      className="flex items-start gap-1.5 text-sm text-destructive"
    >
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 flex-none" />
      <span>{children}</span>
    </p>
  );
}

function EmailForm({
  value,
  error,
  busy,
  onChange,
  onSubmit,
  children,
}: {
  value: string;
  error: string | null;
  busy: boolean;
  onChange: (value: string) => void;
  onSubmit: () => void;
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-email`} className="text-sm font-semibold">
          Adresse e-mail
        </label>
        <input
          id={`${id}-email`}
          type="email"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="prenom@exemple.fr"
          autoComplete="email"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={error !== null || undefined}
          aria-describedby={error !== null ? `${id}-error` : undefined}
          className={cn(
            FIELD,
            "w-full border outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
            error !== null && "border-destructive ring-1 ring-destructive",
          )}
        />
        {error !== null ? (
          <FieldError id={`${id}-error`}>{error}</FieldError>
        ) : null}
      </div>
      <Button
        type="submit"
        className={cn(BUTTON_PRIMARY, "w-full")}
        disabled={busy}
      >
        <Mail aria-hidden="true" />
        Recevoir mon code
      </Button>
      {children}
    </form>
  );
}

function CodeStep({
  step,
  code,
  busy,
  onCode,
  onSubmit,
  onResend,
  onChangeAddress,
}: {
  step: Extract<Step, { kind: "code" }>;
  code: string;
  busy: boolean;
  onCode: (code: string) => void;
  onSubmit: (code: string) => void;
  onResend: () => void;
  /** None when the address is the one of the account. */
  onChangeAddress?: () => void;
}) {
  const id = useId();
  const wait = useSecondsUntil(step.resendAt);
  const expired = step.error?.kind === "expired";
  const message =
    step.error === null
      ? null
      : step.error.kind === "invalid"
        ? invalidCodeMessage(step.error.attemptsLeft)
        : step.error.kind === "expired"
          ? CODE_EXPIRED
          : step.error.text;

  return (
    <Shell>
      <Heading
        title="Consultez votre messagerie"
        text={
          <>
            Si un compte existe pour <strong>{step.email}</strong>, un code à
            six&nbsp;chiffres vient de lui être envoyé. {CODE_SENT_SUFFIX}
          </>
        }
      />
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (expired) onResend();
          else if (code.length === CODE_LENGTH) onSubmit(code);
        }}
      >
        <div className="flex flex-col gap-1.5">
          <span id={`${id}-label`} className="text-sm font-semibold">
            Code de connexion
          </span>
          <CodeInput
            value={expired ? "" : code}
            onChange={onCode}
            onComplete={onSubmit}
            state={
              expired
                ? "off"
                : step.error?.kind === "invalid"
                  ? "error"
                  : "default"
            }
            labelledBy={`${id}-label`}
            describedBy={message !== null ? `${id}-error` : undefined}
          />
          {message !== null ? (
            <FieldError id={`${id}-error`}>{message}</FieldError>
          ) : null}
        </div>
        {expired ? (
          <Button
            type="submit"
            className={cn(BUTTON_PRIMARY, "w-full")}
            disabled={busy}
          >
            <Mail aria-hidden="true" />
            Recevoir un nouveau code
          </Button>
        ) : (
          <Button
            type="submit"
            className={cn(BUTTON_PRIMARY, "w-full")}
            disabled={busy || code.length !== CODE_LENGTH}
          >
            Se connecter
          </Button>
        )}
      </form>
      <div className="flex items-start gap-2.5 rounded-lg bg-muted p-3 text-sm text-muted-foreground">
        <Info aria-hidden="true" className="mt-px size-5 flex-none" />
        <p>{IPHONE_NOTE}</p>
      </div>
      <p className="text-sm text-muted-foreground">
        {onChangeAddress === undefined
          ? NOTHING_RECEIVED_FOR_ACCOUNT
          : NOTHING_RECEIVED}
      </p>
      <div className="flex flex-wrap justify-between gap-x-4">
        {expired ? null : (
          <button
            type="button"
            className={cn(
              linkClass,
              "disabled:text-muted-foreground disabled:no-underline",
            )}
            disabled={wait > 0 || busy}
            onClick={onResend}
          >
            {wait > 0
              ? `Renvoyer un code (${countdown(wait)})`
              : "Renvoyer un code"}
          </button>
        )}
        {onChangeAddress === undefined ? null : (
          <button type="button" className={linkClass} onClick={onChangeAddress}>
            Changer d&apos;adresse
          </button>
        )}
      </div>
    </Shell>
  );
}
