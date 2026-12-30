// Checks the Docker image of the application (ticket #324, docs/self-hosting.md):
//
//   node scripts/verify-image.mjs [--no-build] [--image <name>] [--keep]
//
// It builds the image (unless `--no-build`), starts a throwaway Postgres on a
// network of its own, applies the migrations with the image, starts the
// application on a port of this machine only, and checks that:
//   - the migrations apply, and a second run finds nothing to do;
//   - `/connexion` is served, with the security headers of the application;
//   - the synchronisation routes refuse a request that has no session;
//   - the process runs as a user without privileges;
//   - the image holds no setting of an environment (database, members, key).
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

function docker(args, { quiet = true, input } = {}) {
  const result = spawnSync("docker", args, {
    encoding: "utf8",
    cwd: ROOT,
    input,
    stdio: quiet ? ["pipe", "pipe", "pipe"] : ["pipe", "inherit", "inherit"],
  });
  return {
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
    // made up for this run.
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
    const databaseUrl = `postgres://postgres:${password}@${names.db}:5432/courses`;

    const migrate = () =>
      docker([
        "run",
        "--rm",
        "--network",
        names.network,
        "--env",
        `DATABASE_URL=${databaseUrl}`,
        options.image,
        "node",
        "db/migrate.mjs",
      ]);
    const first = migrate();
    check(
      "the migrations apply",
      first.ok && /Applied \d+ migration/.test(first.out),
      first.err,
    );
    const second = migrate();
    check(
      "a second run finds nothing to do",
      second.ok && second.out.includes("up to date"),
      second.err,
    );

    const run = docker([
      "run",
      "--detach",
      "--name",
      names.app,
      "--network",
      names.network,
      "--publish",
      "127.0.0.1::3000",
      "--env",
      `DATABASE_URL=${databaseUrl}`,
      "--env",
      `AUTH_MEMBERS={"camille@example.test":"Camille"}`,
      "--env",
      `AUTH_SECRET=${randomBytes(32).toString("base64")}`,
      "--env",
      "AUTH_MAIL_TRANSPORT=resend",
      "--env",
      "RESEND_API_KEY=re_fake_key",
      "--env",
      "AUTH_MAIL_FROM=Courses <connexion@example.test>",
      "--env",
      "APP_URL=https://courses.example.test",
      options.image,
    ]);
    if (!run.ok) throw new Error(`The image does not start: ${run.err}`);
    const published = docker(["port", names.app, "3000/tcp"]).out.split(
      "\n",
    )[0];
    const base = `http://127.0.0.1:${published.split(":").pop()}`;

    let page;
    try {
      page = await until("the application", 60, async () => {
        try {
          return await fetch(`${base}/connexion`);
        } catch {
          return undefined;
        }
      });
    } catch (error) {
      console.error(docker(["logs", names.app]).out);
      throw error;
    }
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
