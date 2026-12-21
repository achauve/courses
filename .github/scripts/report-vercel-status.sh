#!/usr/bin/env bash
# Tells Vercel how a CI job ended, for its Deployment Checks.
#
#   report-vercel-status.sh <status name> <result of the job>
#
# Vercel reads the commit statuses of the deployed commit (a status is written
# with the same GitHub API call the `vercel/repository-dispatch` action makes).
# The result is the `needs.<job>.result` of the job reported on.
#
# Only the exact result "success" becomes a success. A failed, cancelled or
# skipped job, an empty or unknown result, all become a failure: Vercel must
# never be told a check passed when it did not run to the end.
#
# Reads from the environment: GH_TOKEN (the job token, `statuses: write`),
# GITHUB_REPOSITORY, GITHUB_SHA, and GITHUB_SERVER_URL / GITHUB_RUN_ID for the
# link to the run.
set -euo pipefail

if [ "$#" -ne 2 ] || [ -z "$1" ]; then
  echo "usage: $0 <status name> <result of the job>" >&2
  exit 2
fi

name="$1"
result="$2"

if [ "$result" = "success" ]; then
  state="success"
  description="CI check passed"
else
  state="failure"
  description="CI check did not pass (${result:-unknown})"
fi

echo "Vercel status \"$name\": $state (job result: ${result:-unknown})"

# A few attempts: a failure of the GitHub API must not leave the status unwritten
# (Vercel would keep holding the deployment) when a second try would work.
for attempt in 1 2 3; do
  if gh api --method POST "repos/${GITHUB_REPOSITORY}/statuses/${GITHUB_SHA}" \
    --raw-field "state=$state" \
    --raw-field "context=$name" \
    --raw-field "description=$description" \
    --raw-field "target_url=${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}" \
    >/dev/null; then
    exit 0
  fi
  echo "Attempt $attempt to write the status failed." >&2
  [ "$attempt" -lt 3 ] && sleep "$((attempt * 5))"
done
exit 1
