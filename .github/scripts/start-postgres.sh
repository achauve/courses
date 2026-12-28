#!/usr/bin/env bash
# Starts the throwaway Postgres of a CI job and writes its connection string to
# the `url` step output. Nothing is deployed yet: this database only lives for
# the duration of the job.
#
# The steps that need the database receive that output as DATABASE_URL. It is
# deliberately not a job-level variable, so that a unit test or the build
# cannot start to depend on Postgres without the CI failing.
set -euo pipefail

readonly image="courses-ci-postgres"
readonly container="courses-ci-postgres"
readonly user="postgres"
readonly password="postgres" # not a secret: local, throwaway database
readonly database="courses_test"
readonly port="5432"

# The image and its digest are declared in ci/postgres/Dockerfile.
docker build --quiet --tag "$image" "$(dirname "$0")/../../ci/postgres" >/dev/null

# The health check goes through TCP: while the image initialises the database,
# a temporary server answers on the Unix socket only, and must not count.
docker run --detach --name "$container" \
  --env "POSTGRES_PASSWORD=$password" \
  --env "POSTGRES_DB=$database" \
  --publish "127.0.0.1:$port:5432" \
  --health-cmd "pg_isready --host 127.0.0.1 --username $user --dbname $database" \
  --health-interval 1s \
  --health-timeout 5s \
  --health-retries 60 \
  "$image" >/dev/null

status="starting"
for _ in $(seq 1 60); do
  status="$(docker inspect --format '{{.State.Health.Status}}' "$container")"
  if [ "$status" = "healthy" ]; then
    break
  fi
  sleep 1
done

if [ "$status" != "healthy" ]; then
  echo "::error::Postgres did not become healthy (status: $status)"
  docker logs "$container" || true
  exit 1
fi

echo "Postgres is ready: $(docker exec "$container" postgres --version)"
echo "url=postgres://$user:$password@127.0.0.1:$port/$database" >>"$GITHUB_OUTPUT"
