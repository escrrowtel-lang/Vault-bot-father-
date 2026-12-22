#!/usr/bin/env bash
# Read-only VPS inspection for Vault BotFather staging preparation.
# Changes nothing. Prints no secrets, no environment values and no file contents.
# Run on the VPS as root (or a user with sudo):   bash vps-inspect.sh | tee vps-report.txt
set -u

section() { printf '\n==== %s ====\n' "$1"; }
have()    { command -v "$1" >/dev/null 2>&1; }

section "OS"
if [ -r /etc/os-release ]; then . /etc/os-release; echo "${PRETTY_NAME:-unknown}"; fi
echo "kernel: $(uname -r)  arch: $(uname -m)"
echo "uptime: $(uptime -p 2>/dev/null || uptime)"

section "CPU"
echo "vCPUs: $(nproc 2>/dev/null || echo unknown)"
grep -m1 'model name' /proc/cpuinfo 2>/dev/null | sed 's/^/model: /'

section "Memory"
free -m 2>/dev/null || echo "free not available"

section "Disk"
df -hT -x tmpfs -x devtmpfs -x overlay 2>/dev/null
echo "--- mounts with project quota support (needed for per-deployment storage limits) ---"
findmnt -no TARGET,FSTYPE,OPTIONS 2>/dev/null | grep -E 'xfs|ext4' | grep -E 'pquota|prjquota' || echo "none found (per-deployment disk quotas would not be enforceable on these mounts)"

section "Listening TCP ports (process names only)"
if have ss; then ss -H -ltnp 2>/dev/null | awk '{print $4, $6}' | sed 's/users:((//;s/))//' | sort -u
elif have netstat; then netstat -ltnp 2>/dev/null | awk 'NR>2 {print $4, $7}' | sort -u
else echo "neither ss nor netstat available"; fi

section "Docker"
if have docker; then
  docker --version 2>/dev/null
  docker info --format 'server={{.ServerVersion}} storage={{.Driver}} cgroup={{.CgroupVersion}}' 2>/dev/null || echo "docker installed but daemon not reachable by this user"
  echo "containers (count by state): $(docker ps -a -q 2>/dev/null | wc -l) total"
else
  echo "docker: NOT installed"
fi

section "PostgreSQL client"
if have psql; then psql --version; else echo "psql: NOT installed"; fi
if have pg_isready; then pg_isready 2>/dev/null || true; fi
echo "port 5432 listeners: $( (ss -ltn 2>/dev/null || netstat -ltn 2>/dev/null) | grep -c ':5432 ' )"

section "Node.js and PM2"
if have node; then node -v; else echo "node: NOT installed"; fi
if have npm; then npm -v; fi
if have pm2; then echo "pm2: $(pm2 -v 2>/dev/null)"; pm2 jlist 2>/dev/null | grep -o '"name":"[^"]*"' | sed 's/"name"://' | sort -u | sed 's/^/  existing pm2 app: /' || true; else echo "pm2: NOT installed"; fi

section "Existing project directories (names only, not contents)"
for d in /opt /srv /var/www /home/*; do
  [ -d "$d" ] && ls -1 "$d" 2>/dev/null | sed "s#^#$d/#" | head -50
done

section "Deployment target check"
for p in /var/lib/vault-botfather /opt/vault-botfather /home/vaultdeploy; do
  if [ -e "$p" ]; then echo "EXISTS: $p (will not be touched by the deployment script unless it is the vault-botfather path)"; else echo "free: $p"; fi
done
id vaultdeploy >/dev/null 2>&1 && echo "user vaultdeploy: exists" || echo "user vaultdeploy: not created yet"

section "Done"
echo "Send this report (vps-report.txt) without any .env files. Nothing was modified."
