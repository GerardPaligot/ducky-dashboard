#!/usr/bin/env bash
# Prepares an account for `linux-real.ts`, which uses the real systemd. Only the CI job
# `linux-service` runs it, as root, on a machine of GitHub that is thrown away.
if [ "${RUNNER_ENVIRONMENT:-}" != github-hosted ]; then
  echo "This runs only on a machine of GitHub." >&2
  exit 1
fi
set -Eeuo pipefail

account=ducky-ci
useradd --create-home --shell /bin/bash "$account"
uid=$(id -u "$account")
home=$(getent passwd "$account" | cut -d: -f6)
cp -a . "$home/checkout"
# The last version with one service, for the update from it. Its packages are the same.
before=76552e853d6f9b3ac704bac04e15ec7572637945
git fetch --quiet --depth 1 origin "$before"
mkdir "$home/before"
git archive FETCH_HEAD | tar -x -C "$home/before"
ln -s "$home/checkout/node_modules" "$home/before/node_modules"
for version in checkout before; do
  (cd "$home/$version" && npm run build)
done
chown -R "$account:" "$home/checkout" "$home/before"

# GitHub sets the folder of its own account here, and Ubuntu gives this file to the services of
# every account. So systemd refused them. https://github.com/actions/runner-images/issues/14649
sed -i '/^XDG_RUNTIME_DIR=/d' /etc/environment

loginctl enable-linger "$account"
wait_for_services() {
  for _ in $(seq 60); do
    [ -S "/run/user/$uid/bus" ] && return
    sleep 1
  done
  echo "The services of the account did not start." >&2
  return 1
}

phase() {
  wait_for_services
  cd "$home/checkout"
  runuser -u "$account" -- env -i HOME="$home" PATH="$PATH" \
    XDG_RUNTIME_DIR="/run/user/$uid" RUNNER_ENVIRONMENT="$RUNNER_ENVIRONMENT" \
    DUCKY_PHASE="$1" \
    node --import tsx --import ./testing/setup.ts --test deploy/linux-real.ts
}

# Everything here is invented, so the log can show it.
trap 'tail -n 50 "$home"/.ducky/*.log "$home"/.ducky-computer/*.{txt,log} || true' ERR
phase install
# As a restart of the computer.
systemctl restart "user@$uid.service"
phase after
