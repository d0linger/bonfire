#!/bin/sh
# Install Playwright browsers with their system packages on a CI runner.
# The runner's apt mirror list sometimes routes packages to a server that
# does not answer. apt retries move on to the next mirror, and the whole
# install is retried before the job fails. A mirror that answers but crawls
# fails nothing, so each attempt has a time limit: on 9 December 2026 one
# attempt took the whole 25 minutes of the job. An attempt usually takes
# under a minute; all three with their pauses stay under 20 minutes.
set -eu
# apt waits a while for the package lock instead of failing at once.
printf 'Acquire::Retries "5";\nDPkg::Lock::Timeout "60";\n' | sudo tee /etc/apt/apt.conf.d/80-bonfire-retries >/dev/null
for attempt in 1 2 3; do
  # timeout signals its whole process group, sudo and apt-get included.
  if timeout --kill-after=30s 5m npx playwright install --with-deps "$@"; then
    exit 0
  fi
  echo "Browser installation failed or exceeded five minutes (attempt $attempt of 3)"
  [ "$attempt" -lt 3 ] || break
  # sudo may run apt-get apart from the stopped attempt's process group, so a
  # package process can outlive it and keep the lock: it is ended first.
  sudo pkill -KILL -x apt-get || true
  sudo pkill -KILL -x dpkg || true
  # A package stopped while being unpacked would block the next attempt. Its
  # configuration scripts get a limit too, so a stuck one leaves time to retry.
  sudo timeout --kill-after=15s 1m dpkg --configure -a || true
  sleep 20
done
exit 1
