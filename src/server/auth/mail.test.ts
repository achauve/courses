// @vitest-environment node
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { APP_NAME } from "@/lib/app";

import {
  MailError,
  RESEND_ENDPOINT,
  captureTransport,
  newSignInMessage,
  resendTransport,
  signInMessage,
} from "./mail";

const message = signInMessage({
  to: "camille@example.test",
  code: "042917",
  link: "https://courses.example/connexion#jeton=abc",
  validMinutes: 10,
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("sign-in email", () => {
  it("gives the code and the link, and never the code in the subject", () => {
    expect(message.subject).toBe(`Votre code de connexion à ${APP_NAME}`);
    expect(message.subject).not.toMatch(/\d/);
    expect(message.text).toContain("042917");
    expect(message.html).toContain("042917");
    expect(message.text).toContain("valable 10 minutes");
    expect(message.html).toContain(
      'href="https://courses.example/connexion#jeton=abc"',
    );
  });
});

describe("notice of a new sign-in (ticket #255)", () => {
  const notice = {
    to: "camille@example.test",
    member: "Camille",
    reader: null,
    device: { browser: "safari", system: "iphone", installed: false },
    at: new Date("2026-12-27T13:05:00.000Z"),
  } as const;

  it("tells the member the device and the time in Paris, and where to disconnect it", () => {
    expect(newSignInMessage(notice)).toMatchObject({
      to: "camille@example.test",
      subject: `Nouvelle connexion à ${APP_NAME}`,
      text: [
        "Bonjour Camille,",
        "Un appareil vient de se connecter à votre compte : Safari sur iPhone, le 27 décembre 2026 à 14:05 (heure de Paris).",
        "C'était vous ? Il n'y a rien à faire.",
        "Sinon, ouvrez l'application, puis la page Compte et l'écran «\u00a0Appareils connectés\u00a0», et déconnectez cet appareil.",
      ].join("\n\n"),
    });
  });

  it("tells the administrator whose account it is, and to see with them", () => {
    const { text } = newSignInMessage({
      ...notice,
      to: "alex@example.test",
      reader: "Alex",
    });
    expect(text).toBe(
      [
        "Bonjour Alex,",
        "Un appareil vient de se connecter au compte de Camille : Safari sur iPhone, le 27 décembre 2026 à 14:05 (heure de Paris).",
        "Si cette connexion vous surprend, voyez avec Camille : chacun déconnecte ses propres appareils, depuis la page Compte et l'écran «\u00a0Appareils connectés\u00a0».",
      ].join("\n\n"),
    );
    expect(
      newSignInMessage({ ...notice, member: "Élise", reader: "Alex" }).text,
    ).toContain("au compte d'Élise :");
  });

  it.each([
    [
      { browser: "safari", system: "iphone", installed: true },
      "application sur iPhone",
    ],
    [
      { browser: "chrome", system: "windows", installed: null },
      "Chrome sur Windows",
    ],
    [
      { browser: "unknown", system: "unknown", installed: null },
      "appareil inconnu",
    ],
  ] as const)("names the device %o", (device, name) => {
    expect(newSignInMessage({ ...notice, device }).text).toContain(
      `à votre compte : ${name}, le `,
    );
  });

  it("follows summer time, and the day of Paris", () => {
    expect(
      newSignInMessage({ ...notice, at: new Date("2026-07-14T22:30:00.000Z") })
        .text,
    ).toContain("le 15 juillet 2026 à 00:30 (heure de Paris)");
  });

  it("holds no link, and writes a first name as text in the HTML", () => {
    const { text, html } = newSignInMessage({
      ...notice,
      member: "<b>Camille",
    });
    for (const body of [text, html]) expect(body).not.toMatch(/https?:|href/);
    expect(html).toContain("Bonjour &lt;b&gt;Camille,");
    expect(html).toContain("C'était vous&nbsp;?");
  });
});

describe("capture transport", () => {
  let outbox: string | null = null;
  afterEach(async () => {
    if (outbox) await rm(outbox, { recursive: true, force: true });
  });

  it("writes the message to the outbox, and logs neither address nor code", async () => {
    outbox = await mkdtemp(path.join(tmpdir(), "outbox-"));
    const log = vi.spyOn(console, "info").mockImplementation(() => {});

    await captureTransport(path.join(outbox, "nested"))(message);

    const [file] = await readdir(path.join(outbox, "nested"));
    const saved = JSON.parse(
      await readFile(path.join(outbox, "nested", file!), "utf8"),
    );
    expect(saved).toMatchObject(message);
    const logged = log.mock.calls.flat().join(" ");
    expect(logged).not.toContain("camille");
    expect(logged).not.toContain("042917");
  });
});

describe("Resend transport", () => {
  it("posts the message to the HTTP API, with the key in the header", async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () => new Response("{}", { status: 200 }),
    );

    await resendTransport(
      "re_fake",
      "Menus <connexion@courses.example>",
      fetchImpl,
    )(message);

    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(RESEND_ENDPOINT);
    expect(init?.headers).toMatchObject({ authorization: "Bearer re_fake" });
    expect(JSON.parse(String(init?.body))).toEqual({
      from: "Menus <connexion@courses.example>",
      to: ["camille@example.test"],
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
  });

  it("fails without telling the address when Resend refuses or cannot be reached", async () => {
    const refusing = vi.fn<typeof fetch>(
      async () => new Response("{}", { status: 422 }),
    );
    const unreachable = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fetch failed");
    });

    for (const fetchImpl of [refusing, unreachable]) {
      const sending = resendTransport("re_fake", "x@y.z", fetchImpl)(message);
      await expect(sending).rejects.toBeInstanceOf(MailError);
      await expect(sending).rejects.not.toThrow(/camille/);
    }
  });
});
