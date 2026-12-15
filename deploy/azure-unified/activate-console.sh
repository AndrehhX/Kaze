#!/usr/bin/env bash
# Activa una versión de Orunei Console empaquetada desde el repositorio.
set -Eeuo pipefail

REL="${1:?falta el nombre del release}"
TGZ="${2:?falta la ruta del artefacto}"
BASE=/opt/orunei-console
DEST="$BASE/releases/$REL"

if [[ ! "$REL" =~ ^[A-Za-z0-9._-]+$ || ! -f "$TGZ" || -e "$DEST" ]]; then
  echo "El artefacto no existe o el release ya está instalado." >&2
  exit 1
fi

python3 - "$TGZ" <<'PY'
import pathlib
import sys
import tarfile

with tarfile.open(pathlib.Path(sys.argv[1]), "r:gz") as archive:
    members = archive.getmembers()
    if not members:
        raise SystemExit("El artefacto está vacío.")
    for member in members:
        path = pathlib.PurePosixPath(member.name)
        if path.is_absolute() or ".." in path.parts:
            raise SystemExit("El artefacto contiene una ruta fuera del release.")
        if member.issym() or member.islnk():
            depth = 0
            for part in path.parent.joinpath(pathlib.PurePosixPath(member.linkname)).parts:
                if part == "..":
                    depth -= 1
                elif part not in ("", ".", "/"):
                    depth += 1
                if depth < 0:
                    raise SystemExit("El artefacto contiene un enlace fuera del release.")
PY

mkdir -p "$DEST"
tar -xzf "$TGZ" -C "$DEST" --no-same-owner
test -f "$DEST/server.mjs"
test -f "$DEST/index.html"
test -f "$DEST/login.html"
chown -R root:orunei-console "$DEST"
chmod -R u=rwX,g=rX,o= "$DEST"

PREV=""
if [[ -L "$BASE/current" ]]; then PREV="$(readlink -f "$BASE/current")"; fi
ln -s "$DEST" "$BASE/.current-next"
mv -Tf "$BASE/.current-next" "$BASE/current"
if ! systemctl restart orunei-console; then
  echo "No arrancó Orunei Console con $REL." >&2
  if [[ -n "$PREV" && -d "$PREV" ]]; then
    ln -s "$PREV" "$BASE/.current-rollback"
    mv -Tf "$BASE/.current-rollback" "$BASE/current"
    systemctl restart orunei-console || true
  fi
  exit 1
fi

for _ in $(seq 1 30); do
  if curl -fsS -o /dev/null --max-time 3 http://127.0.0.1:4179/api/health; then
    echo "Console activo y healthcheck correcto: $REL"
    exit 0
  fi
  sleep 1
done

echo "El healthcheck de Console falló para $REL; se conserva el release para diagnóstico." >&2
journalctl -u orunei-console -n 30 --no-pager >&2 || true
if [[ -n "$PREV" && -d "$PREV" ]]; then
  ln -s "$PREV" "$BASE/.current-rollback"
  mv -Tf "$BASE/.current-rollback" "$BASE/current"
  systemctl restart orunei-console
fi
exit 1
