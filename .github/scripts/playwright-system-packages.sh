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
# dependencies of the browsers would add, with the exact file name and SHA-256
# checksum the index gives each of them, and keeps that list for `install`.
# The hash of the list is the key of the cache of .deb files: it changes when
# the index offers a newer version of one of them, or when Playwright needs
# other packages, and not when only the Playwright version changes. A cache is
# immutable for a given key, so a change of key is also how the cache is
# refreshed: the workflow restores the most recent older cache (restore-keys),
# only the packages that differ are downloaded, and the new cache is saved when
# the job succeeds.
#
# install: keeps, among the cached .deb files, only those whose SHA-256
# checksum is the one of the index (the others are deleted and downloaded
# again), puts them where apt keeps what it downloaded, then runs
# `playwright install-deps` (which refreshes the index and installs, as it did
# before). The check is ours because apt trusts a file found there when its
# size is right: an experiment on a runner (ticket #161) showed a one-byte
# change of the same size going through apt. A cache that is missing, stale,
# corrupted or tampered with therefore costs a download, never an installation
# of a file the index does not describe. The result of the installation is the
# exit status of this step. Storing the files for the next run comes after,
# and can only warn.
#
# The apt index itself still comes from the mirror on every run (about 6 MB).
set -euo pipefail

readonly cache_dir="${PLAYWRIGHT_DEBS_DIR:-$HOME/.cache/playwright-debs}"
readonly archives="/var/cache/apt/archives"
readonly browsers=(chromium webkit)
readonly manifest="${RUNNER_TEMP:-/tmp}/playwright-debs.sha256"

plan() {
  sudo apt-get update -qq

  # Exit status 1 and the packages on stdout when some are missing: not an
  # error here.
  local report packages
  report="$(pnpm exec playwright install-deps --dry-run "${browsers[@]}" || true)"
  packages="$(grep -E '^  [a-z0-9][a-z0-9.+:-]*$' <<<"$report" || true)"

  : >"$manifest"
  if [ -n "$packages" ]; then
    # The files apt would download, and the SHA-2 checksum of each in the
    # index. `apt-get --print-uris` gives only an MD5 sum, so the checksums come
    # from `apt-cache show`, and the file name is the one apt gives a download:
    # name_version_architecture.deb, with ":" written "%3a" in the version
    # (the pool file name, which the index gives, has no epoch).
    # Kept as "SHA256:checksum  file-name".
    local uris
    # shellcheck disable=SC2086 # one argument per package
    uris="$(apt-get install --print-uris -y --no-install-recommends $packages)"
    sed -En "s/^'[^']*' ([^ ]+\.deb) [0-9]+ .*/\1/p" <<<"$uris" >"$manifest.files"
    # The names of all the packages apt would install, dependencies included.
    # shellcheck disable=SC2046
    apt-cache show --no-all-versions $(sed -E 's/_.*//' "$manifest.files" | sort -u) |
      awk 'BEGIN { RS = ""; FS = "\n" }
        {
          name = ""; version = ""; file = ""; sha = ""
          for (i = 1; i <= NF; i++) {
            if ($i ~ /^Package: /) name = substr($i, 10)
            if ($i ~ /^Version: /) version = substr($i, 10)
            if ($i ~ /^Filename: /) file = substr($i, 11)
            if ($i ~ /^SHA256: /) sha = substr($i, 9)
          }
          # The end of the file name, "amd64v3.deb" or "all.deb": the
          # architecture of the archive, which the Architecture field does not
          # always give (amd64v3 packages say amd64).
          count = split(file, parts, "_")
          gsub(":", "%3a", version)
          if (name != "" && version != "" && file != "" && sha != "")
            print "SHA256:" sha "  " name "_" version "_" parts[count]
        }' |
      awk 'NR == FNR { wanted[$0]; next } ($2 in wanted)' "$manifest.files" - |
      sort -k2 >"$manifest"
    if [ ! -s "$manifest" ]; then
      echo "::warning::No checksum found for the system packages, the cache is not used. Files of apt: $(head -n 2 "$manifest.files" | tr '\n' '|')"
    fi
  fi

  echo "System packages to install for ${browsers[*]}: $(wc -l <"$manifest" | tr -d ' ')"
  # No key, so no cache, when there is nothing to check the files against.
  if [ -s "$manifest" ]; then
    echo "key=$(sha256sum <"$manifest" | cut -c1-32)" >>"$GITHUB_OUTPUT"
  fi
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

# Puts the cached files whose checksum is the one of the index where apt looks
# for them, and deletes the others from the cache directory.
put_cached_packages() {
  local file name expected algorithm kept=0 dropped=0

  shopt -s nullglob
  for file in "$cache_dir"/*.deb; do
    name="$(basename "$file")"
    expected="$(awk -v name="$name" '$2 == name { print $1; exit }' "$manifest")"
    algorithm="${expected%%:*}"
    if [ -n "$expected" ] && [ "$("${algorithm,,}sum" <"$file" | cut -d' ' -f1)" = "${expected#*:}" ]; then
      sudo cp -n "$file" "$archives"/
      kept=$((kept + 1))
    else
      rm -f "$file"
      dropped=$((dropped + 1))
      if [ "$dropped" -le 5 ]; then
        echo "Cached package not used (not the one of the index): $name"
      fi
    fi
  done
  echo "Cached packages checked against the index: $kept used, $dropped dropped."
}

install() {
  if [ -s "$manifest" ] && compgen -G "$cache_dir/*.deb" >/dev/null; then
    put_cached_packages
  else
    echo "No cached package to use: everything comes from the mirror."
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
