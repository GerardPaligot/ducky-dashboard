#!/usr/bin/env bash
# Makes this computer run the CI of a repository of Ducky. Safe to run again.
# Usage: sudo bash ci-runner.sh <owner/name> <registration token>
# See "Where CI runs" in .agents/docs/quality.md.
set -euo pipefail

ACCOUNT=ducky-ci
BASE=/srv/ducky-ci
COUNT=3 # CI has three jobs. Each runner does one at a time.
VERSION=2.339.1
SHA=54f810059f43463d2caf9d57fec2fc04fab8f57fd207c6d77be57ff7f07ba11f

[ "$(id -u)" = 0 ] || { echo "Run it with sudo."; exit 1; }
NAME=${1:?Give the repository as owner/name}
[[ $NAME =~ ^[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9_.-]+$ ]] ||
  { echo "Give the repository as owner/name."; exit 1; }
REPO=https://github.com/$NAME
TOKEN=${2:?Give the registration token}
OWNER_HOME=$(getent passwd "${SUDO_USER:?Run it with sudo}" | cut -d: -f6)

echo "1/4 Git, 2.54 or newer: the tests need it"
if ! dpkg --compare-versions "$(git version | awk '{print $3}')" ge 2.54; then
  add-apt-repository -y ppa:git-core/ppa
  apt-get install -y git
fi
git version

echo "2/4 Account $ACCOUNT, without admin rights"
getent passwd "$ACCOUNT" >/dev/null ||
  useradd --system --create-home --home-dir "$BASE" --shell /usr/sbin/nologin "$ACCOUNT"
chmod 750 "$BASE"

echo "3/4 GitHub runner $VERSION"
archive=$(mktemp)
trap 'rm -f "$archive"' EXIT
curl -fsSL -o "$archive" "https://github.com/actions/runner/releases/download/v$VERSION/actions-runner-linux-x64-$VERSION.tar.gz"
echo "$SHA  $archive" | sha256sum -c -

echo "4/4 $COUNT runners that start with the computer"
for n in $(seq "$COUNT"); do
  dir=$BASE/runner-$n
  mkdir -p "$dir"
  cd "$dir"
  if [ ! -f .runner ]; then
    tar xzf "$archive"
    chown -R "$ACCOUNT:" "$dir"
    sudo -u "$ACCOUNT" -H ./config.sh --unattended --replace \
      --url "$REPO" --token "$TOKEN" --name "ubuntu-$n" --labels ducky-ci
  fi
  [ -f .service ] || ./svc.sh install "$ACCOUNT"
  service=$(cat .service)
  # CI cannot see the personal files of the owner.
  mkdir -p "/etc/systemd/system/$service.d"
  printf '[Service]\nInaccessiblePaths=%s\n' "$OWNER_HOME" >"/etc/systemd/system/$service.d/private.conf"
  systemctl daemon-reload
  systemctl enable "$service"
  systemctl restart "$service"
  echo "$service: $(systemctl is-active "$service")"
done
