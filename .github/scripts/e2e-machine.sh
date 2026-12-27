#!/usr/bin/env bash
# Writes in the log of the job "E2E tests" what machine the run got, for the day
# a run is slow (ticket #296: the same code took between 4.3 and 7.3 minutes,
# and the cause was the speed of the runner, not the code).
#
#   e2e-machine.sh start   before the tests: the number of CPUs, the CPU model
#                          and the memory, then notes the CPU counters;
#   e2e-machine.sh end     after the tests: the share of CPU time the host took
#                          from the run ("steal") since the start.
#
# Search the log for "e2e-machine:" and "e2e-steal:". Nothing else is written:
# no environment, no variable (the log of this repository is public). The
# script never fails and never stops the job: what it cannot read, it says.
#
# E2E_MACHINE_PROC and E2E_MACHINE_STATE exist for the tests of this script
# (scripts/e2e-machine.test.mjs); the CI sets neither.
set -u

readonly proc="${E2E_MACHINE_PROC:-/proc}"
readonly state="${E2E_MACHINE_STATE:-${RUNNER_TEMP:-/tmp}/e2e-machine-start}"

# The first line of /proc/stat: cpu user nice system idle iowait irq softirq steal ...
cpu_counters() {
  awk '/^cpu / {print; exit}' "$proc/stat" 2>/dev/null
}

start() {
  local model memory cpus
  model="$(awk -F': *' '/^model name/ {print $2; exit}' "$proc/cpuinfo" 2>/dev/null | tr -cd '[:print:]')"
  memory="$(awk '/^MemTotal:/ {printf "%d", $2 / 1024}' "$proc/meminfo" 2>/dev/null)"
  cpus="$(nproc 2>/dev/null)"
  echo "e2e-machine: cpus=${cpus:-unknown} cpu-model=\"${model:-unknown}\" memory-mb=${memory:-unknown}"
  # The time, then the counters: what the end subtracts.
  { date +%s && cpu_counters; } >"$state" 2>/dev/null || true
}

end() {
  local started before after
  started="$(sed -n 1p "$state" 2>/dev/null)"
  before="$(sed -n 2p "$state" 2>/dev/null)"
  after="$(cpu_counters)"
  if [ -z "$started" ] || [ -z "$before" ] || [ -z "$after" ]; then
    echo "e2e-steal: not measured (no reading at the start, or /proc/stat unreadable)"
    return 0
  fi
  # Jiffies of 1/100 s: the steal is column 9, the total is columns 2 to 9
  # (guest time is already counted in user time).
  awk -v before="$before" -v after="$after" -v seconds="$(($(date +%s) - started))" '
    BEGIN {
      nb = split(before, b, " ")
      na = split(after, a, " ")
      if (nb < 9 || na < 9) { print "e2e-steal: not measured (unexpected /proc/stat)"; exit }
      for (i = 2; i <= 9; i++) { total_before += b[i]; total_after += a[i] }
      total = total_after - total_before
      if (total <= 0) { print "e2e-steal: not measured (no CPU time elapsed)"; exit }
      steal = a[9] - b[9]
      printf "e2e-steal: steal-percent=%.2f steal-cpu-seconds=%.1f over-seconds=%d\n", steal * 100 / total, steal / 100, seconds
    }'
}

case "${1:-}" in
  start) start ;;
  end) end ;;
  *) echo "e2e-machine: usage: e2e-machine.sh start|end" ;;
esac
exit 0
