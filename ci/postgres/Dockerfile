# Postgres used by the CI jobs, started by .github/scripts/start-postgres.sh.
# The image is pinned by digest; Dependabot ("docker" ecosystem, see
# .github/dependabot.yml) proposes the next 17.x release with its new digest.
# This folder is not under .github/ on purpose: Dependabot fails to open its
# pull request for a file in .github/ outside the github-actions ecosystem
# (ticket #304, docs/dependencies.md).
FROM postgres:17.12@sha256:1b1eb5b6a5814539681da4115da7c68dba070af277f94e0a771b05d3b2ff4b3a
