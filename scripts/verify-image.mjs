// Checks the Docker image of the application (ticket #324, docs/self-hosting.md):
//
//   node scripts/verify-image.mjs [--no-build] [--image <name>] [--keep]
//
// It builds the image (unless `--no-build`), starts a throwaway Postgres on a
// network of its own, and checks, with the image:
//   - the migrations: refused for an address that is not encrypted, applied
//     for a database on the machine itself, and a second run finds nothing to
//     do;
//   - the application started for this machine only (`APP_URL` in `http` on
//     the machine itself, a database on the machine itself): `/connexion` is
//     served with the security headers, the synchronisation routes refuse a
//     request that has no session, the process runs as a user without
//     privileges, and the image holds no setting of an environment;
//   - the application started as a production server (`APP_URL` in `https`):
//     the session cookie leaves `Secure`, under its `__Host-` name;
//   - the same server, with a variable missing, stops with code 1 and names
//     the variable, with no value in what it prints.
// Then it removes what it created. Every value it gives the application is
// made up on the spot (nothing is read from a file of this machine), and
// everything it starts is named `courses-verify-<random>`.
//
// Needs Docker. Exit code: 0 all good, 1 a check failed, 2 cannot run.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** The headers `next.config.ts` puts on every response, as the checks read them. */
export const SECURITY_HEADERS = [
  { name: "x-content-type-options", test: (v) => v === "nosniff" },
  { name: "referrer-policy", test: (v) => v === "same-origin" },
  { name: "x-frame-options", test: (v) => v === "DENY" },
  {
    name: "content-security-policy",
    test: (v) => v.includes("frame-ancestors 'none'"),
  },
  {
    name: "content-security-policy-report-only",
    test: (v) => v.includes("default-src"),
  },
  { name: "cross-origin-opener-policy", test: (v) => v === "same-origin" },
  { name: "permissions-policy", test: (v) => v.includes("camera=()") },
  { name: "x-robots-tag", test: (v) => v.includes("noindex") },
];

/** The names of the security headers a response lacks, or has with another value. */
export function headerProblems(headers) {
  const problems = SECURITY_HEADERS.filter(({ name, test }) => {
    const value = headers.get(name);
    return value === null || !test(value);
  }).map(({ name }) => name);
  if (headers.get("x-powered-by") !== null) problems.push("x-powered-by");
  return problems;
}

/**
 * What is wrong with the cookies a production server sends to end a session:
 * one must carry the `__Host-` name, `Secure`, `HttpOnly` and `Path=/`.
 */
export function sessionCookieProblems(setCookies) {
  const cookie = setCookies.find((line) =>
    line.startsWith("__Host-courses_session="),
  );
  if (cookie === undefined) return ["no __Host-courses_session cookie"];
  const attributes = cookie.split(";").map((part) => part.trim());
  return ["Secure", "HttpOnly", "Path=/"].filter(
    (wanted) => !attributes.includes(wanted),
  );
}

/** The values, among those given, that a text shows. */
export function shownValues(text, values) {
  return values.filter((value) => text.includes(value));
}

/** What the answer of a sync route must be without a session. */
export function isUnauthenticated(status, body) {
  return status === 401 && body?.error === "unauthenticated";
}

/** Variables of an image that would be a setting of an environment. */
const ENVIRONMENT_SETTING =
  /^(DATABASE_URL|AUTH_|RESEND_|SENTRY_|NEXT_PUBLIC_SENTRY|APP_URL)/;

/** The names of the settings of an environment found in the `Env` of an image. */
export function bakedSettings(imageEnv) {
  return imageEnv
    .map((entry) => entry.split("=")[0])
    .filter((name) => ENVIRONMENT_SETTING.test(name));
}

export function parseArgs(args) {
  const options = { build: true, image: "courses-image-check", keep: false };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--no-build") options.build = false;
    else if (arg === "--keep") options.keep = true;
    else if (arg === "--image" && args[index + 1] !== undefined) {
      options.image = args[(index += 1)];
    } else return { error: `Unknown argument: ${arg}` };
  }
  return options;
}

function docker(args, { quiet = true, input, timeout } = {}) {
  const result = spawnSync("docker", args, {
    encoding: "utf8",
    cwd: ROOT,
    input,
    timeout,
    stdio: quiet ? ["pipe", "pipe", "pipe"] : ["pipe", "inherit", "inherit"],
  });
  return {
    status: result.status,
    ok: result.status === 0,
    out: (result.stdout ?? "").trim(),
    err: (result.stderr ?? "").trim(),
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(what, attempts, probe) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const value = await probe();
    if (value) return value;
    await sleep(1000);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

/** The address of the port 3000 that a container publishes, on this machine. */
async function baseOf(publisher, container) {
  const published = docker(["port", publisher, "3000/tcp"]).out.split("\n")[0];
  const base = `http://127.0.0.1:${published.split(":").pop()}`;
  try {
    await until("the application", 60, async () => {
      try {
        return await fetch(`${base}/connexion`);
      } catch {
        return undefined;
      }
    });
  } catch (error) {
    console.error(docker(["logs", container]).out);
    throw error;
  }
  return base;
}

const get = (base, path) => fetch(`${base}${path}`);

async function main(options) {
  if (!docker(["version", "--format", "{{.Server.Version}}"]).ok) {
    console.error("Docker is not running (or not installed): nothing checked.");
    return 2;
  }
  const id = randomBytes(4).toString("hex");
  const names = {
    network: `courses-verify-${id}-net`,
    db: `courses-verify-${id}-db`,
    app: `courses-verify-${id}-app`,
  };
  const results = [];
  const check = (name, ok, detail = "") => {
    results.push({ name, ok });
    console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` ${detail}`}`);
  };

  try {
    if (options.build) {
      console.log(`Building ${options.image}…`);
      if (
        !docker(["build", "--tag", options.image, "."], { quiet: false }).ok
      ) {
        console.error("The image does not build.");
        return 1;
      }
    }

    // The same Postgres as the CI (ci/postgres/Dockerfile), with a password
    // made up for this run. Its container also holds the port of the first
    // application, which shares its network: it reaches the database as
    // `localhost`, the only address that needs no encryption.
    const postgres = `courses-verify-postgres`;
    docker(["build", "--quiet", "--tag", postgres, "ci/postgres"]);
    const password = randomBytes(12).toString("hex");
    docker(["network", "create", names.network]);
    const started = docker([
      "run",
      "--detach",
      "--name",
      names.db,
      "--network",
      names.network,
      "--publish",
      "127.0.0.1::3000",
      "--env",
      `POSTGRES_PASSWORD=${password}`,
      "--env",
      "POSTGRES_DB=courses",
      postgres,
    ]);
    if (!started.ok) throw new Error(`Postgres did not start: ${started.err}`);
    // Through TCP: while the image initialises the database, a temporary
    // server answers on the Unix socket only.
    await until(
      "Postgres",
      60,
      () =>
        docker([
          "exec",
          names.db,
          "pg_isready",
          "--host",
          "127.0.0.1",
          "--username",
          "postgres",
          "--dbname",
          "courses",
        ]).ok,
    );
    const onTheMachine = `postgres://postgres:${password}@localhost:5432/courses`;
    const elsewhere = `postgres://postgres:${password}@${names.db}:5432/courses`;
    const run = (network, env, command) =>
      docker([
        "run",
        "--rm",
        "--network",
        network,
        ...env,
        options.image,
        ...command,
      ]);

    // The migrations.
    const refused = run(
      names.network,
      ["--env", `DATABASE_URL=${elsewhere}`],
      ["node", "db/migrate.mjs"],
    );
    check(
      "the migrations refuse an address that is not encrypted",
      !refused.ok &&
        (refused.out + refused.err).includes("DATABASE_URL") &&
        shownValues(refused.out + refused.err, [password]).length === 0,
      "exit " + refused.status,
    );
    const migrate = () =>
      run(
        `container:${names.db}`,
        ["--env", `DATABASE_URL=${onTheMachine}`],
        ["node", "db/migrate.mjs"],
      );
    const first = migrate();
    check(
      "the migrations apply to a database on the machine itself",
      first.ok && /Applied \d+ migration/.test(first.out),
      first.err,
    );
    const second = migrate();
    check(
      "a second run finds nothing to do",
      second.ok && second.out.includes("up to date"),
      second.err,
    );

    // The application for this machine only.
    const secret = randomBytes(32).toString("base64");
    const variables = (databaseUrl, appUrl) => ({
      DATABASE_URL: databaseUrl,
      AUTH_MEMBERS: '{"camille@example.test":"Camille"}',
      AUTH_SECRET: secret,
      AUTH_MAIL_TRANSPORT: "resend",
      RESEND_API_KEY: "re_fake_key",
      AUTH_MAIL_FROM: "Courses <connexion@example.test>",
      APP_URL: appUrl,
    });
    const settings = (values) =>
      Object.entries(values).flatMap(([name, value]) => [
        "--env",
        `${name}=${value}`,
      ]);
    const local = docker([
      "run",
      "--detach",
      "--name",
      names.app,
      "--network",
      `container:${names.db}`,
      ...settings(variables(onTheMachine, "http://localhost:3000")),
      options.image,
    ]);
    if (!local.ok) throw new Error(`The image does not start: ${local.err}`);
    const base = await baseOf(names.db, names.app);

    const page = await get(base, "/connexion");
    check("/connexion is served", page.status === 200, `status ${page.status}`);
    const missing = headerProblems(page.headers);
    check(
      "the security headers are there",
      missing.length === 0,
      missing.join(", "),
    );
    for (const path of ["/api/sync/pull", "/api/sync/push"]) {
      const response = await fetch(`${base}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      const body = await response.json().catch(() => undefined);
      check(
        `${path} refuses a request without a session`,
        isUnauthenticated(response.status, body),
        `status ${response.status}`,
      );
    }
    const user = docker(["exec", names.app, "id", "-u"]);
    check("the process is not root", user.ok && user.out !== "0", user.out);
    const inspected = docker([
      "image",
      "inspect",
      options.image,
      "--format",
      "{{json .Config.Env}}",
    ]);
    const baked = inspected.ok
      ? bakedSettings(JSON.parse(inspected.out))
      : ["?"];
    check(
      "the image holds no setting of an environment",
      baked.length === 0,
      baked.join(", "),
    );
    docker(["rm", "--force", names.app]);

    // The application as a production server: an address in https, and a
    // database reached by an encrypted address (nothing connects to it here).
    const production = variables(
      `postgres://postgres:${password}@${names.db}:5432/courses?sslmode=require`,
      "https://courses.example.test",
    );
    const server = docker([
      "run",
      "--detach",
      "--name",
      names.app,
      "--network",
      names.network,
      "--publish",
      "127.0.0.1::3000",
      ...settings(production),
      options.image,
    ]);
    if (!server.ok) throw new Error(`The image does not start: ${server.err}`);
    const productionBase = await baseOf(names.app, names.app);
    // Ending a session needs no database when there is none.
    const out = await fetch(`${productionBase}/api/auth/logout`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: productionBase,
      },
      body: "{}",
    });
    const cookieProblems = sessionCookieProblems(out.headers.getSetCookie());
    check(
      "the session cookie leaves Secure, under its __Host- name",
      out.status === 200 && cookieProblems.length === 0,
      `status ${out.status} ${cookieProblems.join(", ")}`,
    );
    docker(["rm", "--force", names.app]);

    // The same server, a variable short: it stops and says which.
    const incomplete = Object.fromEntries(
      Object.entries(production).filter(([name]) => name !== "AUTH_SECRET"),
    );
    const stopped = docker([
      "run",
      "--detach",
      "--name",
      names.app,
      "--network",
      names.network,
      ...settings(incomplete),
      options.image,
    ]);
    if (!stopped.ok)
      throw new Error(`The image does not start: ${stopped.err}`);
    const exit = docker(["wait", names.app], { timeout: 60_000 });
    const logs = docker(["logs", names.app]);
    const printed = `${logs.out}\n${logs.err}`;
    check(
      "a server short of a variable stops with code 1 and names it",
      exit.out === "1" && printed.includes("AUTH_SECRET"),
      `exit ${exit.out}`,
    );
    const shown = shownValues(printed, [
      password,
      "re_fake_key",
      "camille@example.test",
    ]);
    check("and prints no value", shown.length === 0, `${shown.length} shown`);
  } catch (error) {
    check("the run goes to its end", false, error.message);
  } finally {
    if (!options.keep) {
      docker(["rm", "--force", names.app, names.db]);
      docker(["network", "rm", names.network]);
    }
  }
  const failed = results.filter(({ ok }) => !ok).length;
  console.log(
    failed === 0
      ? `\nAll ${results.length} checks passed.`
      : `\n${failed} of ${results.length} checks failed.`,
  );
  return failed === 0 ? 0 : 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const options = parseArgs(process.argv.slice(2));
  if (options.error) {
    console.error(options.error);
    process.exitCode = 2;
  } else {
    process.exitCode = await main(options);
  }
}
