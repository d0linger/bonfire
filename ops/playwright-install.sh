#!/bin/sh
# Install Playwright browsers with their system packages on a CI runner.
# The runner's apt mirror list sometimes routes packages to a server that
# does not answer. apt retries move on to the next mirror, and the whole
# install is retried before the job fails. A mirror that answers but crawls
# fails nothing, so each attempt has a time limit: on 9 December 2026 one
# attempt took the whole 25 minutes of the job. An attempt usually takes
# under a minute.
set -eu
echo 'Acquire::Retries "5";' | sudo tee /etc/apt/apt.conf.d/80-bonfire-retries >/dev/null
for attempt in 1 2 3; do
  # timeout signals its whole process group, sudo and apt-get included.
  if timeout --kill-after=30s 6m npx playwright install --with-deps "$@"; then
    exit 0
  fi
  echo "Browser installation failed or exceeded six minutes (attempt $attempt of 3)"
  # A package stopped while being unpacked would block the next attempt.
  sudo dpkg --configure -a || true
  [ "$attempt" -lt 3 ] && sleep 20
done
exit 1
