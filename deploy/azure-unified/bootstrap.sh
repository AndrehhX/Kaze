#!/usr/bin/env bash
set -Eeuo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Ejecuta este script como root." >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive

apt-get update
apt-get install -y build-essential ca-certificates curl debian-archive-keyring debian-keyring git gnupg jq libopus-dev python3 redis-server

# Caddy: repositorio estable oficial.
curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key \
  | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt \
  | tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list

# cloudflared: repositorio APT oficial de Cloudflare.
install -d -m 0755 /usr/share/keyrings
curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg \
  -o /usr/share/keyrings/cloudflare-main.gpg
printf '%s\n' 'deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main' \
  > /etc/apt/sources.list.d/cloudflared.list
chmod o+r /usr/share/keyrings/cloudflare-main.gpg /etc/apt/sources.list.d/cloudflared.list

apt-get update

# Node 22 es el runtime declarado por la consola y usado por KAZE.
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt-get install -y caddy cloudflared nodejs

# Docker + Compose para Umami (publicado solo en loopback 127.0.0.1:3030; Caddy lo expone).
apt-get install -y docker.io docker-compose-v2
systemctl enable --now docker

for account in orunei resolver orunei-console panbot; do
  if ! getent passwd "$account" >/dev/null; then
    useradd --system --home-dir "/opt/$account" --create-home --shell /usr/sbin/nologin "$account"
  fi
done
if ! getent passwd cloudflared >/dev/null; then
  useradd --system --home-dir /var/lib/cloudflared --create-home --shell /usr/sbin/nologin cloudflared
fi

install -d -o root -g root -m 0755 /opt/orunei-web /opt/orunei-web/releases /opt/orunei-web/bin
install -d -o orunei -g orunei -m 0750 /opt/orunei-web/shared /opt/orunei-web/shared/cache /opt/orunei-web/shared/downloads
install -d -o resolver -g resolver -m 0750 /opt/kaze-resolver
install -d -o root -g root -m 0755 /opt/orunei-console /opt/orunei-console/releases
install -d -o panbot -g panbot -m 0750 /opt/panbot
install -d -o root -g root -m 0750 /etc/orunei
install -d -o root -g cloudflared -m 0750 /etc/cloudflared

# Redis se limita a loopback y RAM para reservar memoria a las aplicaciones.
systemctl enable redis-server
systemctl restart redis-server
redis-cli CONFIG SET maxmemory 128mb
# No expulsar suscripciones push silenciosamente si la memoria se llena.
redis-cli CONFIG SET maxmemory-policy noeviction
redis-cli CONFIG REWRITE

systemctl enable caddy

printf 'Node: '; node --version
printf 'npm: '; npm --version
printf 'Redis: '; redis-server --version
printf 'Caddy: '; caddy version
printf 'cloudflared: '; cloudflared --version
