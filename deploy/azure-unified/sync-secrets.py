#!/usr/bin/env python3
"""Fetch runtime secrets from Azure Key Vault using this VM's managed identity."""

from __future__ import annotations

import base64
import io
import json
import os
import pathlib
import shutil
import subprocess
import tarfile
import tempfile
import urllib.parse
import urllib.request


VAULT_URL = "https://kzkazeunified20261214.vault.azure.net"
API_VERSION = "7.4"
IMDS_URL = (
    "http://169.254.169.254/metadata/identity/oauth2/token"
    "?api-version=2018-02-01&resource="
    + urllib.parse.quote("https://vault.azure.net", safe="")
)
STATE_FILES = {
    "chat-memory.json",
    "app-version.json",
    "levels.json",
    "panels.json",
    "status.json",
    "birthdays.json",
    "orunei-links.json",
    "follows.json",
    "tempvoice.json",
    "starboard.json",
    "state.json",
}


def request_json(url: str, headers: dict[str, str]) -> dict:
    request = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(request, timeout=20) as response:
        return json.load(response)


def secret_value(access_token: str, name: str) -> str:
    url = f"{VAULT_URL}/secrets/{urllib.parse.quote(name)}?api-version={API_VERSION}"
    payload = request_json(url, {"Authorization": f"Bearer {access_token}"})
    value = payload.get("value")
    if not isinstance(value, str) or not value:
        raise RuntimeError(f"Key Vault secret is empty: {name}")
    return value


def write_secret_file(path: pathlib.Path, value: str, owner: str, group: str, mode: int) -> None:
    """Write a single secret to a file, creating parents and setting permissions."""
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o750)
    file_descriptor, temporary_name = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    temporary_path = pathlib.Path(temporary_name)
    try:
        with os.fdopen(file_descriptor, "w", encoding="utf-8", newline="\n") as output:
            output.write(value.rstrip("\n") + "\n")
            output.flush()
            os.fsync(output.fileno())
        shutil.chown(temporary_path, user=owner, group=group)
        temporary_path.chmod(mode)
        os.replace(temporary_path, path)
    finally:
        if temporary_path.exists():
            temporary_path.unlink()


def write_umami_env(umami_db_password: str, umami_app_secret: str, umami_two_factor_key: str) -> None:
    """Write all Umami secrets to /etc/orunei/umami.env."""
    umami_path = pathlib.Path("/etc/orunei/umami.env")
    umami_path.parent.mkdir(parents=True, exist_ok=True, mode=0o750)
    content = (
        f"UMAMI_DB_PASSWORD={umami_db_password.strip()}\n"
        f"UMAMI_APP_SECRET={umami_app_secret.strip()}\n"
        f"UMAMI_TWO_FACTOR_ENCRYPTION_KEY={umami_two_factor_key.strip()}\n"
    )
    file_descriptor, temporary_name = tempfile.mkstemp(prefix=".umami-env.", dir=umami_path.parent)
    temporary_path = pathlib.Path(temporary_name)
    try:
        with os.fdopen(file_descriptor, "w", encoding="utf-8", newline="\n") as output:
            output.write(content)
            output.flush()
            os.fsync(output.fileno())
        shutil.chown(temporary_path, user="root", group="root")
        temporary_path.chmod(0o600)
        os.replace(temporary_path, umami_path)
    finally:
        if temporary_path.exists():
            temporary_path.unlink()


def restore_panbot_state(encoded_archive: str) -> int:
    archive_bytes = base64.b64decode(encoded_archive, validate=True)
    destination = pathlib.Path("/opt/panbot")
    destination.mkdir(parents=True, exist_ok=True, mode=0o750)
    restored = 0
    archive_entries = 0
    with tarfile.open(fileobj=io.BytesIO(archive_bytes), mode="r:gz") as archive:
        for member in archive.getmembers():
            if member.name not in STATE_FILES or not member.isfile():
                raise RuntimeError("PanBot state archive contains an unexpected entry")
            archive_entries += 1
            source = archive.extractfile(member)
            if source is None:
                raise RuntimeError("PanBot state archive contains an unreadable entry")
            raw = source.read()
            json.loads(raw)
            target = destination / member.name
            if target.exists():
                continue
            descriptor, temporary_name = tempfile.mkstemp(prefix=f".{member.name}.", dir=destination)
            temporary_path = pathlib.Path(temporary_name)
            try:
                with os.fdopen(descriptor, "wb") as output:
                    output.write(raw)
                    output.flush()
                    os.fsync(output.fileno())
                shutil.chown(temporary_path, user="panbot", group="panbot")
                temporary_path.chmod(0o600)
                os.replace(temporary_path, target)
            finally:
                if temporary_path.exists():
                    temporary_path.unlink()
            restored += 1
    if archive_entries == 0:
        raise RuntimeError("PanBot state archive is empty")
    return restored


def main() -> None:
    token_payload = request_json(IMDS_URL, {"Metadata": "true"})
    access_token = token_payload.get("access_token")
    if not isinstance(access_token, str) or not access_token:
        raise RuntimeError("Managed identity did not return a Key Vault token")

    # --- Secretos KAZE ---
    write_secret_file(
        pathlib.Path("/opt/orunei-web/shared/.env"),
        secret_value(access_token, "kaze-env"),
        "orunei",
        "orunei",
        0o600,
    )
    write_secret_file(
        pathlib.Path("/opt/kaze-resolver/.segment-key"),
        secret_value(access_token, "resolver-segment-key"),
        "resolver",
        "resolver",
        0o640,
    )
    write_secret_file(
        pathlib.Path("/etc/orunei/console.env"),
        secret_value(access_token, "console-env"),
        "root",
        "root",
        0o600,
    )
    write_secret_file(
        pathlib.Path("/etc/cloudflared/token"),
        secret_value(access_token, "cloudflared-token"),
        "cloudflared",
        "cloudflared",
        0o600,
    )
    write_secret_file(
        pathlib.Path("/opt/panbot/.env"),
        secret_value(access_token, "panbot-env"),
        "panbot",
        "panbot",
        0o600,
    )
    restored_state = restore_panbot_state(secret_value(access_token, "panbot-state-tgz-base64"))

    # --- Secretos Umami ---
    write_umami_env(
        secret_value(access_token, "umami-db-password"),
        secret_value(access_token, "umami-app-secret"),
        secret_value(access_token, "umami-two-factor-key"),
    )
    print(f"Runtime secrets synchronized; restored {restored_state} PanBot state files.")


if __name__ == "__main__":
    main()