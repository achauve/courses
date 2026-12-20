#!/usr/bin/env bash
# Decides which checks a change needs and writes two step outputs:
#   app=true      the application may be affected: run everything
#   scripts=true  JavaScript or TypeScript files changed: run lint and typecheck
#
# Only a pull request whose files are all under docs/ or design/ gets a reduced
# run, because nothing there is formatted, tested, built or served:
#   - Prettier ignores both folders (.prettierignore);
#   - unit, database and e2e tests only read src/ and e2e/;
#   - the build does not import them.
# ESLint and tsc do read scripts in those folders, hence the "scripts" level.
# Pushes to main, and anything this script cannot classify, run everything.
set -euo pipefail

app=true
scripts=true

if [ "${GITHUB_EVENT_NAME:-}" = "pull_request" ] && git rev-parse --quiet --verify "HEAD^2" >/dev/null; then
  # HEAD is the merge commit of the pull request into its base branch, so the
  # diff against its first parent is exactly what the pull request changes.
  # --no-renames lists both sides of a move, e.g. from src/ to docs/.
  app=false
  scripts=false
  count=0
  while IFS= read -r -d '' file; do
    count=$((count + 1))
    case "$file" in
      docs/* | design/*)
        case "$file" in
          *.js | *.mjs | *.cjs | *.jsx | *.ts | *.mts | *.cts | *.tsx) scripts=true ;;
        esac
        ;;
      *)
        app=true
        ;;
    esac
  done < <(git diff --name-only --no-renames -z "HEAD^1" HEAD)

  if [ "$count" -eq 0 ]; then
    app=true
  fi
  if [ "$app" = "true" ]; then
    scripts=true
  fi
fi

echo "app=$app, scripts=$scripts"
{
  echo "app=$app"
  echo "scripts=$scripts"
} >>"${GITHUB_OUTPUT:-/dev/null}"
