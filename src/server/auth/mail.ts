/**
 * The emails of sign-in (the code, and the notice of a new sign-in) and how
 * they leave: through the HTTP API of Resend in
 * production, into a local folder everywhere else. Development and tests
 * never send a real email: the tests read the folder.
 */
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { APP_NAME } from "@/lib/app";
import { deviceName } from "@/lib/auth/device-name";
import { quoted } from "@/lib/quote";

import type { MailTransportConfig } from "./config";
import type { DeviceDescription } from "./device";

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export type SendMail = (message: MailMessage) => Promise<void>;

/** The message could not be handed over; nothing about the address. */
export class MailError extends Error {
  constructor(readonly reason: string) {
    super(`The sign-in email could not be sent: ${reason}`);
    this.name = "MailError";
  }
}

const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/**
 * The email: the code first (it is the way in on an iPhone), then the link.
 * The subject never holds the code (ticket #254).
 */
export function signInMessage(input: {
  to: string;
  code: string;
  link: string;
  validMinutes: number;
}): MailMessage {
  const { to, code, link, validMinutes } = input;
  const subject = `Votre code de connexion à ${APP_NAME}`;
  const text = [
    `Votre code de connexion à ${APP_NAME} : ${code}`,
    "",
    `Saisissez-le dans l'application. Il est valable ${validMinutes} minutes et ne sert qu'une fois.`,
    "",
    "Vous pouvez aussi ouvrir ce lien dans le navigateur où vous voulez vous connecter :",
    link,
    "",
    "Vous n'avez rien demandé ? Ignorez ce message : personne ne peut se connecter sans ce code.",
  ].join("\n");
  const html = `<!doctype html>
<html lang="fr">
  <body style="font-family: system-ui, sans-serif; line-height: 1.5; color: #2b2420">
    <p>Votre code de connexion à ${escapeHtml(APP_NAME)}&nbsp;:</p>
    <p style="font-size: 28px; font-weight: 600; letter-spacing: 4px">${escapeHtml(code)}</p>
    <p>Saisissez-le dans l'application. Il est valable ${validMinutes}&nbsp;minutes et ne sert qu'une fois.</p>
    <p>Vous pouvez aussi ouvrir ce lien dans le navigateur où vous voulez vous connecter&nbsp;:<br>
      <a href="${escapeHtml(link)}">Se connecter</a></p>
    <p style="color: #6b625c">Vous n'avez rien demandé&nbsp;? Ignorez ce message&nbsp;: personne ne peut se connecter sans ce code.</p>
  </body>
</html>`;
  return { to, subject, text, html };
}

const PARIS_DAY = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris",
  day: "numeric",
  month: "long",
  year: "numeric",
});
const PARIS_TIME = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris",
  hour: "2-digit",
  minute: "2-digit",
});

/** « de Camille », « d'Alex ». */
const of = (name: string) =>
  /^[aeiouàâäéèêëîïôöùûüœæ]/i.test(name.normalize("NFC"))
    ? `d'${name}`
    : `de ${name}`;

/**
 * The notice of a new sign-in, for the member (`reader` is null) or for the
 * administrator (`reader` is their first name). All its words are here.
 *
 * No link, no code, no network address: it says where to go, and the reader
 * opens the application as usual. A member disconnects their own devices
 * only, hence the other advice given to the administrator.
 */
export function newSignInMessage(input: {
  to: string;
  /** First name of the member who signed in. */
  member: string;
  /** First name of the administrator, when the message is for them. */
  reader: string | null;
  device: DeviceDescription;
  at: Date;
}): MailMessage {
  const { to, member, reader, device, at } = input;
  const name = deviceName({
    browser: device.browser,
    system: device.system,
    isInstalled: device.installed === true,
  });
  // In the middle of a sentence: « application sur iPhone », « Safari sur… ».
  const what = name.replace(/^App/, "app");
  const when = `le ${PARIS_DAY.format(at)} à ${PARIS_TIME.format(at)} (heure de Paris)`;
  const account =
    reader === null ? "à votre compte" : `au compte ${of(member)}`;
  const screen = `la page Compte et l'écran ${quoted("Appareils connectés")}`;
  const paragraphs = [
    `Bonjour ${reader ?? member},`,
    `Un appareil vient de se connecter ${account} : ${what}, ${when}.`,
    ...(reader === null
      ? [
          "C'était vous ? Il n'y a rien à faire.",
          `Sinon, ouvrez l'application, puis ${screen}, et déconnectez cet appareil.`,
        ]
      : [
          `Si cette connexion vous surprend, voyez avec ${member} : chacun déconnecte ses propres appareils, depuis ${screen}.`,
        ]),
  ];
  const lines = paragraphs.map(
    (text) =>
      `    <p>${escapeHtml(text).replaceAll(/ (?=[:?])/g, "&nbsp;")}</p>`,
  );
  const subject = `Nouvelle connexion à ${APP_NAME}`;
  const html = `<!doctype html>
<html lang="fr">
  <body style="font-family: system-ui, sans-serif; line-height: 1.5; color: #2b2420">
${lines.join("\n")}
  </body>
</html>`;
  return { to, subject, text: paragraphs.join("\n\n"), html };
}

/** Writes each message to a JSON file of the outbox folder. */
export function captureTransport(outbox: string): SendMail {
  return async (message) => {
    await mkdir(outbox, { recursive: true });
    const name = `${Date.now()}-${randomUUID()}.json`;
    await writeFile(
      path.join(outbox, name),
      JSON.stringify({ ...message, capturedAt: new Date().toISOString() }),
      { mode: 0o600 },
    );
    // The file, not its content: no address and no code in the logs.
    console.info(`Email captured in ${path.join(outbox, name)}`);
  };
}

export const RESEND_ENDPOINT = "https://api.resend.com/emails";

/** Hands the message to Resend over its HTTP API. */
export function resendTransport(
  apiKey: string,
  from: string,
  fetchImpl: typeof fetch = fetch,
): SendMail {
  return async (message) => {
    let response: Response;
    try {
      response = await fetchImpl(RESEND_ENDPOINT, {
        method: "POST",
        headers: {
          authorization: `Bearer ${apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          html: message.html,
        }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new MailError("Resend cannot be reached");
    }
    if (!response.ok) throw new MailError(`Resend answered ${response.status}`);
  };
}

export function transportFor(config: MailTransportConfig): SendMail {
  return config.kind === "resend"
    ? resendTransport(config.apiKey, config.from)
    : captureTransport(config.outbox);
}
