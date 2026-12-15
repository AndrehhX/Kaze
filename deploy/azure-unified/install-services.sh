#!/usr/bin/env bash
set -Eeuo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Ejecuta este script como root." >&2
  exit 1
fi

HERE="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

install -m 0755 "${HERE}/sync-secrets.py" /usr/local/sbin/orunei-sync-secrets.py
install -m 0644 "${HERE}/orunei-secrets.service" /etc/systemd/system/orunei-secrets.service
install -m 0644 "${HERE}/kaze-resolver.service" /etc/systemd/system/kaze-resolver.service
install -m 0644 "${HERE}/orunei-web.service" /etc/systemd/system/orunei-web.service
install -m 0644 "${HERE}/orunei-console.service" /etc/systemd/system/orunei-console.service
install -m 0644 "${HERE}/panbot.service" /etc/systemd/system/panbot.service
install -m 0644 "${HERE}/cloudflared.service" /etc/systemd/system/cloudflared.service
install -m 0644 "${HERE}/Caddyfile" /etc/caddy/Caddyfile

install -d -o root -g root -m 0755 /opt/orunei-web /opt/orunei-web/releases /opt/orunei-web/bin
install -d -o root -g root -m 0755 /opt/orunei-console /opt/orunei-console/releases
install -m 0755 "${HERE}/activate-release.sh" /usr/local/sbin/orunei-activate-web-release
install -m 0755 "${HERE}/activate-console.sh" /usr/local/sbin/orunei-activate-console-release
install -d -o orunei-console -g orunei-console -m 0750 /var/lib/orunei-console
install -d -o cloudflared -g cloudflared -m 0750 /var/lib/cloudflared
install -d -o root -g root -m 0750 /etc/orunei
install -d -o root -g root -m 0755 /opt/orunei-web/shared
install -d -o orunei -g orunei -m 0750 /opt/orunei-web/shared/cache /opt/orunei-web/shared/downloads

systemctl daemon-reload
caddy validate --config /etc/caddy/Caddyfile
systemctl enable redis-server caddy orunei-secrets kaze-resolver orunei-web orunei-console
if [[ -s /etc/cloudflared/token ]]; then
  systemctl enable cloudflared
else
  systemctl disable cloudflared
fi
systemctl disable panbot
systemctl restart redis-server
systemctl restart caddy
systemctl start orunei-secrets

echo "Servicios y proxy local instalados. KAZE, consola y PanBot solo se inician cuando haya artefactos y healthchecks listos."
