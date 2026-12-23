#!/usr/bin/env bash
# System packages of the Playwright browsers on a CI runner, with a cache of
# their .deb files, so that a normal run does not download them from the apt
# mirror of the runner (ticket #161: on some days that mirror is so slow that
# the installation outlives its delay).
#
#   playwright-system-packages.sh plan      writes `key=<hash>` to $GITHUB_OUTPUT
#   playwright-system-packages.sh install   installs the packages
#
# plan: refreshes the apt index, lists the packages that installing the
# dependencies of the browsers would add (exact versions, as the index offers
# them today), and hashes that list. The hash is the key of the cache of .deb
# files: it changes when the index offers a newer version of one of them, or
# when Playwright needs other packages, and not when only the Playwright
# version changes. A cache is immutable for a given key, so a change of key is
# also how the cache is refreshed: the workflow restores the most recent older
# cache (restore-keys), apt downloads only the packages that differ, and the
# new cache is saved when the job succeeds.
#
# install: puts the cached .deb files where apt keeps what it downloaded, then
# runs `playwright install-deps` (which refreshes the index and installs, as
# it did before). apt uses a file it finds there only if its size and checksum
# match the signed index, and downloads it again otherwise: a cache that is
# missing, stale, corrupted or tampered with costs a download, never an
# installation of something the index does not describe. The result of the
# installation is the exit status of this step. Storing the files for the next
# run comes after, and can only warn.
#
# The apt index itself still comes from the mirror on every run (about 6 MB).
set -euo pipefail

readonly cache_dir="${PLAYWRIGHT_DEBS_DIR:-$HOME/.cache/playwright-debs}"
readonly archives="/var/cache/apt/archives"
readonly browsers=(chromium webkit)

plan() {
  sudo apt-get update -qq

  # Exit status 1 and the packages on stdout when some are missing: not an
  # error here.
  local report packages
  report="$(pnpm exec playwright install-deps --dry-run "${browsers[@]}" || true)"
  packages="$(grep -E '^  [a-z0-9][a-z0-9.+:-]*$' <<<"$report" || true)"

  local list=""
  if [ -n "$packages" ]; then
    # "Inst pkg (version source [arch])" or "Inst pkg [old] (version ...)".
    # shellcheck disable=SC2086 # one argument per package
    list="$(apt-get install -s --no-install-recommends $packages |
      sed -En 's/^Inst ([^ ]+) (\[[^]]*\] )?\(([^ ]+) .*/\1 \3/p' | sort)"
  fi

  local count
  count="$(grep -c . <<<"$list" || true)"
  echo "System packages to install for ${browsers[*]}: $count"
  echo "key=$(sha256sum <<<"$list" | cut -c1-32)" >>"$GITHUB_OUTPUT"
}

store() {
  # Only the files apt would still download for this index: older versions
  # are dropped, so the cache does not grow from one key to the next. Chained
  # with && because the caller runs this in a context where `set -e` is off.
  sudo apt-get autoclean -qq &&
    mkdir -p "$cache_dir" &&
    rm -f "$cache_dir"/*.deb &&
    sudo find "$archives" -maxdepth 1 -name '*.deb' -exec cp -p {} "$cache_dir"/ \; &&
    sudo chown -R "$(id -u):$(id -g)" "$cache_dir" &&
    echo "Stored $(find "$cache_dir" -name '*.deb' | wc -l | tr -d ' ') packages for the cache ($(du -sh "$cache_dir" | cut -f1))."
}

install() {
  if compgen -G "$cache_dir/*.deb" >/dev/null; then
    sudo cp -n "$cache_dir"/*.deb "$archives"/
    echo "Cached packages put in place: $(find "$cache_dir" -name '*.deb' | wc -l | tr -d ' ')."
  else
    echo "No cached package: everything comes from the mirror."
  fi

  pnpm exec playwright install-deps "${browsers[@]}"

  store || echo "::warning::The system packages could not be put aside for the cache"
}

case "${1:-}" in
plan) plan ;;
install) install ;;
*)
  echo "usage: $0 plan|install" >&2
  exit 2
  ;;
esac
