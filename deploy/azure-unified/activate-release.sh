#!/usr/bin/env bash
# Activa un artefacto standalone ya compilado en GitHub Actions.
set -Eeuo pipefail

REL="${1:?falta el nombre del release}"
TGZ="${2:?falta la ruta del artefacto}"
BASE=/opt/orunei-web
DEST="$BASE/releases/$REL"

if [[ ! "$REL" =~ ^[A-Za-z0-9._-]+$ || ! -f "$TGZ" || -e "$DEST" ]]; then
  echo "El artefacto no existe o el release ya está instalado." >&2
  exit 1
fi

python3 - "$TGZ" <<'PY'
import pathlib
import sys
import tarfile

archive_path = pathlib.Path(sys.argv[1])
with tarfile.open(archive_path, "r:gz") as archive:
    members = archive.getmembers()
    if not members:
        raise SystemExit("El artefacto está vacío.")
    for member in members:
        path = pathlib.PurePosixPath(member.name)
        if path.is_absolute() or ".." in path.parts:
            raise SystemExit("El artefacto contiene una ruta fuera del release.")
        if member.issym() or member.islnk():
            target = pathlib.PurePosixPath(member.linkname)
            joined = path.parent.joinpath(target)
            depth = 0
            for part in joined.parts:
                if part == "..":
                    depth -= 1
                elif part not in ("", ".", "/"):
                    depth += 1
                if depth < 0:
                    raise SystemExit("El artefacto contiene un enlace fuera del release.")
PY

mkdir -p "$DEST" "$BASE/shared/cache" "$BASE/shared/downloads"
tar -xzf "$TGZ" -C "$DEST" --no-same-owner
test -f "$DEST/server.js"
test -d "$DEST/.next/static"

# La caché de Next se comparte entre releases. Conservamos cualquier caché que
# ya venga en el artefacto con otro nombre, en vez de borrarla.
if [[ -d "$DEST/.next/cache" ]]; then
  mv "$DEST/.next/cache" "$DEST/.next/cache-build"
fi
ln -s "$BASE/shared/cache" "$DEST/.next/cache"
# Next 16 también escribe la caché de prerender en .next/server/route-cache:
# va a la caché compartida para que el release (solo lectura) no falle al escribir.
mkdir -p "$BASE/shared/cache/route-cache"
if [[ -d "$DEST/.next/server/route-cache" && ! -L "$DEST/.next/server/route-cache" ]]; then
  mv "$DEST/.next/server/route-cache" "$DEST/.next/server/route-cache-build"
fi
ln -sfn "$BASE/shared/cache/route-cache" "$DEST/.next/server/route-cache"
chown -R orunei:orunei "$BASE/shared/cache/route-cache"
chown -R root:orunei "$DEST"
chmod -R u=rwX,g=rX,o= "$DEST"

PREV=""
if [[ -L "$BASE/current" ]]; then PREV="$(readlink -f "$BASE/current")"; fi
if [[ -n "$PREV" && -d "$PREV/.next/static" ]]; then
  cp -an "$PREV/.next/static/." "$DEST/.next/static/" || true
fi

ln -s "$DEST" "$BASE/.current-next"
mv -Tf "$BASE/.current-next" "$BASE/current"
if ! systemctl restart orunei-web; then
  echo "No arrancó orunei-web con $REL." >&2
  if [[ -n "$PREV" && -d "$PREV" ]]; then
    ln -s "$PREV" "$BASE/.current-rollback"
    mv -Tf "$BASE/.current-rollback" "$BASE/current"
    systemctl restart orunei-web || true
  fi
  exit 1
fi

# La caché de rutas se comparte entre releases y puede guardar fragmentos
# renderizados que apuntan a chunks JS de un build anterior (la página carga
# código viejo aunque el HTML sea nuevo). Se vacía al activar: se regenera sola.
if [[ -d "$BASE/shared/cache/route-cache" ]]; then
  find "$BASE/shared/cache/route-cache" -mindepth 1 -maxdepth 1 -exec rm -rf {} +
fi

# 1) El proceso responde. 2) La portada real responde 200: /robots.txt solo no detecta
# una portada rota (nos pasó: "/" daba 500 y el deploy se daba por bueno).
ready=0
for _ in $(seq 1 40); do
  if curl -fsS -o /dev/null --max-time 3 http://127.0.0.1:3000/robots.txt; then ready=1; break; fi
  sleep 1
done
if [[ "$ready" == 1 ]] && curl -fsS -o /dev/null --max-time 15 http://127.0.0.1:3000/; then
  echo "Release activo y healthcheck correcto: $REL"
  exit 0
fi

echo "El healthcheck falló para $REL; se conserva el release para diagnóstico." >&2
journalctl -u orunei-web -n 30 --no-pager >&2 || true
if [[ -n "$PREV" && -d "$PREV" ]]; then
  ln -s "$PREV" "$BASE/.current-rollback"
  mv -Tf "$BASE/.current-rollback" "$BASE/current"
  systemctl restart orunei-web
fi
exit 1
