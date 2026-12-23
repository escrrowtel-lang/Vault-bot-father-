#!/usr/bin/env bash
# Installs Docker Engine + compose plugin from Docker's official apt repository.
# Safe to re-run (idempotent). Touches ONLY Docker. Does not stop/restart/reload
# PM2, nginx, or Postgres, and never adds any user to the docker group.
#
# Run as root (or with sudo) on the target Ubuntu 24.04 VPS:
#   sudo bash deploy/staging/install-docker.sh
#
# This script prints no secrets and stores none; it only installs software.
set -euo pipefail

log() { printf '[install-docker] %s\n' "$1"; }

if [ "$(id -u)" -ne 0 ]; then
  echo "Run this as root (sudo bash $0)" >&2
  exit 1
fi

record_state() {
  local label="$1"
  echo "===== state: ${label} ====="
  echo "--- free -m ---"; free -m
  echo "--- df -h / ---"; df -h /
  echo "--- pm2 ls (read-only; not touched by this script) ---"
  if command -v pm2 >/dev/null 2>&1; then pm2 ls || true; else echo "pm2 not found"; fi
  echo "--- ss -tlnp ---"
  if command -v ss >/dev/null 2>&1; then ss -tlnp || true; else echo "ss not found"; fi
  echo "============================"
}

log "recording pre-install state"
record_state "before"

if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
  log "docker already installed and running ($(docker --version)); skipping install, will still verify"
else
  log "installing prerequisites"
  apt-get update -y
  apt-get install -y ca-certificates curl gnupg

  log "adding Docker's official GPG key"
  install -m 0755 -d /etc/apt/keyrings
  if [ ! -f /etc/apt/keyrings/docker.asc ]; then
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
    chmod a+r /etc/apt/keyrings/docker.asc
  fi

  log "adding the Docker apt repository (official repo, not docker.io from Ubuntu's own archive)"
  ARCH="$(dpkg --print-architecture)"
  CODENAME="$(. /etc/os-release && echo "${VERSION_CODENAME}")"
  cat > /etc/apt/sources.list.d/docker.list <<EOF
deb [arch=${ARCH} signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${CODENAME} stable
EOF

  log "installing docker-ce, cli, containerd, buildx and compose plugin"
  apt-get update -y
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi

log "enabling and starting the docker service only (no other service touched)"
systemctl enable docker
systemctl start docker

log "verifying installation"
docker version
docker run --rm hello-world
echo "--- cgroup driver ---"
docker info 2>/dev/null | grep -i "cgroup"

log "confirming resource limits are enforced (starter-plan equivalent: 0.25 CPU / 256MB)"
docker run --rm --cpus=0.25 --memory=256m alpine true && log "resource-limited container ran successfully"

log "NOT adding any user to the docker group (docker group membership is root-equivalent)"
log "deployer code (packages/deployer) runs docker via its own invocation; it must run as root or via a scoped sudo rule, never via docker-group membership for vaultdeploy"

log "recording post-install state"
record_state "after"

log "done. No PM2 app, nginx, or Postgres service was started, stopped, reloaded, or reconfigured by this script."
