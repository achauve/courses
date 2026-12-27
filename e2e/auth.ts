import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

import { expect, type Page, type TestInfo } from "@playwright/test";
import { Client } from "pg";

import { memberId } from "../src/server/auth/config";

import {
  E2E_FAMILY_MEMBERS,
  E2E_MEMBERS,
  E2E_OUTBOX,
  E2E_SECRET,
  browserOf,
} from "./auth-env";
import { press } from "./press";

export interface CapturedEmail {
  to: string;
  subject: string;
  text: string;
  capturedAt: string;
}

/** The member of the browser of this project. */
export function memberOf(testInfo: TestInfo) {
  const member = E2E_MEMBERS[browserOf(testInfo.project.name)];
  return { ...member, id: memberId(member.email, E2E_SECRET) };
}

/** The third or fourth member, for the browser of this project (#135). */
export function familyMemberOf(testInfo: TestInfo) {
  const member = E2E_FAMILY_MEMBERS[browserOf(testInfo.project.name)];
  return { ...member, id: memberId(member.email, E2E_SECRET) };
}

/** What an email is about, by the start of its subject. */
const CODE = "Votre code de connexion";
const NOTICE = "Nouvelle connexion";

/** Emails captured for an address since `since`, oldest first. */
async function emailsTo(
  to: string,
  since: number,
  about: string,
): Promise<CapturedEmail[]> {
  let names: string[];
  try {
    names = await readdir(E2E_OUTBOX);
  } catch {
    return [];
  }
  const emails: CapturedEmail[] = [];
  for (const name of names.filter((file) => file.endsWith(".json"))) {
    const email = JSON.parse(
      await readFile(path.join(E2E_OUTBOX, name), "utf8"),
    ) as CapturedEmail;
    if (
      email.to === to &&
      email.subject.startsWith(about) &&
      Date.parse(email.capturedAt) >= since
    ) {
      emails.push(email);
    }
  }
  return emails.sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
}

/** Waits for the email with a code, sent to `to` after `since`. */
export const waitForEmail = (to: string, since: number) =>
  waitFor(to, since, CODE);

/** Waits for the notice of a new sign-in, sent to `to` after `since`. */
export const waitForNotice = (to: string, since: number) =>
  waitFor(to, since, NOTICE);

async function waitFor(
  to: string,
  since: number,
  about: string,
): Promise<CapturedEmail> {
  let found: CapturedEmail | undefined;
  await expect
    .poll(async () => {
      found = (await emailsTo(to, since, about)).at(-1);
      return found !== undefined;
    })
    .toBe(true);
  return found!;
}

/** How many emails with a code left for `to` since `since`. */
export async function emailCount(to: string, since: number): Promise<number> {
  return (await emailsTo(to, since, CODE)).length;
}

export const codeOf = (email: CapturedEmail) =>
  / : (\d{6})$/m.exec(email.text)![1]!;

export const linkOf = (email: CapturedEmail) =>
  /(https?:\/\/\S+\/connexion#jeton=[\w-]{43})/.exec(email.text)![1]!;

/** Runs `work` on the database the server uses. */
export async function withDatabase<T>(work: (client: Client) => Promise<T>) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required by the sign-in tests");
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

/**
 * Forgets the past requests of this member, so that the pace limit of the
 * previous test does not hold this one back. All the tests come from the
 * same network address: the count by origin is forgotten too.
 */
export async function resetSignIn(memberIdValue: string) {
  await withDatabase(async (client) => {
    await client.query("delete from auth_requests");
    await client.query("delete from auth_challenges where member_id = $1", [
      memberIdValue,
    ]);
  });
}

/** Asks for a code on the sign-in page, and gives the email it sends. */
export async function askForCode(page: Page, email: string) {
  const since = Date.now();
  await page.getByLabel("Adresse e-mail").fill(email);
  await press(page.getByRole("button", { name: "Recevoir mon code" }));
  await expect(
    page.getByRole("heading", { name: "Consultez votre messagerie" }),
  ).toBeVisible();
  return waitForEmail(email, since);
}

/** Types a code in the six boxes, as iOS fills it: all at once in the first. */
export async function typeCode(page: Page, code: string) {
  await page.getByLabel("Chiffre 1 sur 6").fill(code);
}
