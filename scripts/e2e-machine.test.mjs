// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

// .github/scripts/e2e-machine.sh writes in the log of the CI which machine the
// run got. It reads /proc; the tests give it a directory of made-up files.
const SCRIPT = fileURLToPath(
  new URL("../.github/scripts/e2e-machine.sh", import.meta.url),
);
const directories = [];

function sandbox({ stat, cpuinfo, meminfo } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "e2e-machine-"));
  directories.push(directory);
  const proc = join(directory, "proc");
  mkdirSync(proc);
  if (stat !== undefined) writeFileSync(join(proc, "stat"), stat);
  if (cpuinfo !== undefined) writeFileSync(join(proc, "cpuinfo"), cpuinfo);
  if (meminfo !== undefined) writeFileSync(join(proc, "meminfo"), meminfo);
  return { proc, state: join(directory, "state") };
}

function run(mode, { proc, state }) {
  const result = spawnSync("bash", [SCRIPT, mode], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      E2E_MACHINE_PROC: proc,
      E2E_MACHINE_STATE: state,
    },
  });
  return {
    status: result.status,
    out: result.stdout.trim(),
    err: result.stderr,
  };
}

const STAT_BEFORE =
  "cpu  1000 0 500 8000 100 0 50 50 0 0\ncpu0 500 0 250 4000 50 0 25 25 0 0\n";
const STAT_AFTER =
  "cpu  2000 0 1000 16000 200 0 100 150 0 0\ncpu0 1000 0 500 8000 100 0 50 75 0 0\n";

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

describe("e2e-machine.sh start", () => {
  it("writes the CPU count, the CPU model and the memory, and nothing else", () => {
    const box = sandbox({
      stat: STAT_BEFORE,
      cpuinfo:
        "processor\t: 0\nmodel name\t: Example CPU 9000 @ 2.50GHz\nmodel name\t: Other\n",
      meminfo: "MemTotal:       16384000 kB\nMemFree: 1 kB\n",
    });
    const result = run("start", box);
    expect(result.status).toBe(0);
    expect(result.out).toMatch(
      /^e2e-machine: cpus=(\d+|unknown) cpu-model="Example CPU 9000 @ 2\.50GHz" memory-mb=16000$/,
    );
    expect(result.err).toBe("");
  });

  it("says unknown for what it cannot read, and still succeeds", () => {
    const result = run("start", sandbox());
    expect(result.status).toBe(0);
    expect(result.out).toMatch(/cpu-model="unknown" memory-mb=unknown$/);
  });

  it("drops control characters from the model name", () => {
    const result = run(
      "start",
      sandbox({ cpuinfo: "model name\t: Odd\u001b[31m CPU\u0007\n" }),
    );
    expect(result.out).toContain('cpu-model="Odd[31m CPU"');
    expect(result.out).not.toContain("\u001b");
  });
});

describe("e2e-machine.sh end", () => {
  it("gives the share of CPU time the host took since the start", () => {
    const box = sandbox({ stat: STAT_BEFORE });
    run("start", box);
    writeFileSync(join(box.proc, "stat"), STAT_AFTER);
    const result = run("end", box);
    // steal 100 of 9750 jiffies: 1.03 %, 1.0 CPU second.
    expect(result.out).toMatch(
      /^e2e-steal: steal-percent=1\.03 steal-cpu-seconds=1\.0 over-seconds=\d+$/,
    );
    expect(result.status).toBe(0);
  });

  it("says it did not measure when the start left nothing", () => {
    const result = run("end", sandbox({ stat: STAT_AFTER }));
    expect(result.status).toBe(0);
    expect(result.out).toMatch(/^e2e-steal: not measured/);
  });

  it("says it did not measure when /proc/stat cannot be read", () => {
    const box = sandbox({ stat: STAT_BEFORE });
    run("start", box);
    rmSync(join(box.proc, "stat"));
    expect(run("end", box).out).toMatch(/^e2e-steal: not measured/);
  });

  it("says it did not measure when no CPU time went by, or the counters are odd", () => {
    const box = sandbox({ stat: STAT_BEFORE });
    run("start", box);
    expect(run("end", box).out).toBe(
      "e2e-steal: not measured (no CPU time elapsed)",
    );
    writeFileSync(join(box.proc, "stat"), "cpu 1 2 3\n");
    expect(run("end", box).out).toBe(
      "e2e-steal: not measured (unexpected /proc/stat)",
    );
  });
});

describe("e2e-machine.sh", () => {
  it("only prints a usage line, and succeeds, for any other word", () => {
    for (const args of ["", "stop"]) {
      const result = run(args, sandbox());
      expect(result.status).toBe(0);
      expect(result.out).toBe("e2e-machine: usage: e2e-machine.sh start|end");
    }
  });
});
