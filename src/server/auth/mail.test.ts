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
