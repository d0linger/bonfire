#!/bin/sh
# Install Playwright browsers with their system packages on a CI runner.
# The runner's apt mirror list sometimes routes packages to a server that
# does not answer. apt retries move on to the next mirror, and the whole
# install is retried before the job fails.
set -eu
echo 'Acquire::Retries "5";' | sudo tee /etc/apt/apt.conf.d/80-bonfire-retries >/dev/null
for attempt in 1 2 3; do
  if npx playwright install --with-deps "$@"; then
    exit 0
  fi
  echo "Browser installation failed (attempt $attempt of 3)"
  [ "$attempt" -lt 3 ] && sleep 20
done
exit 1
