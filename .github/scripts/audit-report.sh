#!/usr/bin/env bash
# Turns the JSON report of `pnpm audit --json` into annotations and a summary
# of the run (ticket #250). Usage: audit-report.sh <report.json> <exit status>
#
# It never fails: the audit is informative, and a red check that is not
# required would only make anyone doubt a merge. What goes wrong (the registry
# does not answer, the report cannot be read) ends in a warning that says so.
set -uo pipefail

report="${1:?report file}"
status="${2:-0}"
summary="${GITHUB_STEP_SUMMARY:-/dev/null}"

if ! jq -e '.advisories | type == "object"' "$report" >/dev/null 2>&1; then
  echo "::warning title=Dependency audit did not answer::pnpm audit ended with status ${status} and gave no report (registry unreachable?). Nothing was checked in this run."
  {
    echo "### Dependency audit"
    echo
    echo "The audit gave no report (pnpm status ${status}): nothing was checked in this run."
  } >>"$summary"
  exit 0
fi

count="$(jq '.advisories | length' "$report")"
total="$(jq '.metadata.totalDependencies // "?"' "$report")"

if [ "$count" -eq 0 ]; then
  echo "No known vulnerability in the ${total} dependencies."
  {
    echo "### Dependency audit"
    echo
    echo "No known vulnerability in the ${total} dependencies of the lockfile."
  } >>"$summary"
  exit 0
fi

# One line per advisory, the most severe first. Tabs and newlines inside a
# field would break the lines, and a percent sign breaks an annotation.
rows="$(jq -r '
  def rank: {"critical": 0, "high": 1, "moderate": 2, "low": 3, "info": 4}[.] // 5;
  [.advisories[]]
  | sort_by(.severity | rank)
  | .[]
  | [
      .severity,
      .module_name,
      ([.findings[].version] | unique | join(",")),
      .patched_versions,
      (.github_advisory_id // ""),
      (.url // ""),
      .title,
      (if ([.findings[].dev] | all) then "development only" else "production" end)
    ]
  | map(tostring | gsub("[\\r\\n\\t]"; " ") | gsub("%"; "percent"))
  | @tsv
' "$report")"

{
  echo "### Dependency audit"
  echo
  echo "${count} advisory(ies) among the ${total} dependencies of the lockfile."
  echo
  echo "| Severity | Package | Version | Fixed in | Used by | Advisory |"
  echo "| --- | --- | --- | --- | --- | --- |"
} >>"$summary"

shown=0
while IFS=$'\t' read -r severity module versions patched ghsa url title scope; do
  # The summary has every line; GitHub shows at most 10 annotations per step.
  echo "| ${severity} | ${module} | ${versions//|/ } | ${patched//|/ } | ${scope} | [${ghsa:-link}](${url}) |" >>"$summary"
  if [ "$shown" -lt 10 ]; then
    echo "::warning title=Dependency advisory (${severity})::${module} ${versions}: ${title}. Fixed in ${patched}. ${scope}. ${url}"
    shown=$((shown + 1))
  fi
done <<<"$rows"
exit 0
