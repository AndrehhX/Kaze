#!/usr/bin/env python3
"""Publish the current GitHub Actions APK artifact to the private Azure VMs."""

from __future__ import annotations

import base64
import json
import os
import shlex
from azure_artifacts import artifact_download_url, run_remote


def main() -> None:
    version_code = int(os.environ["APP_CODE"])
    version_name = os.environ["APP_NAME"]
    required = os.environ.get("REQUIRED", "false").lower() == "true"
    metadata = {
        "versionCode": version_code,
        "versionName": version_name,
        "url": f"https://www.orunei.sbs/kaze.apk?v={version_code}",
        "notes": os.environ.get("NOTES", ""),
        "minVersionCode": version_code if required else 0,
    }
    metadata_b64 = base64.b64encode(json.dumps(metadata, ensure_ascii=False).encode()).decode()
    url = shlex.quote(artifact_download_url("kaze-apk"))

    kaze_script = f"""set -eu
python3 - {url} {shlex.quote(metadata_b64)} <<'PY'
import base64, hashlib, io, json, os, sys, urllib.request, zipfile
url, metadata64 = sys.argv[1:]
with urllib.request.urlopen(url, timeout=180) as response:
    archive = response.read()
with zipfile.ZipFile(io.BytesIO(archive)) as bundle:
    bad = bundle.testzip()
    if bad:
        raise SystemExit('APK_ARTIFACT_INVALID')
    names = [name for name in bundle.namelist() if name.endswith('/app-release.apk') or name == 'app-release.apk']
    if len(names) != 1:
        raise SystemExit('APK_ARTIFACT_LAYOUT_INVALID')
    apk = bundle.read(names[0])
metadata = base64.b64decode(metadata64)
folder = '/opt/orunei-web/shared/downloads'
os.makedirs(folder, exist_ok=True)
for name, data in [('kaze.apk', apk), ('app-version.json', metadata)]:
    temporary = os.path.join(folder, name + '.next')
    with open(temporary, 'wb') as output:
        output.write(data)
    os.chmod(temporary, 0o644)
    os.replace(temporary, os.path.join(folder, name))
os.chown(folder, -1, __import__('grp').getgrnam('caddy').gr_gid)
os.chmod(folder, 0o750)
with open(os.path.join(folder, 'app-version.json'), encoding='utf-8') as source:
    saved = json.load(source)
if saved.get('versionCode') != {version_code}:
    raise SystemExit('APK_METADATA_VERSION_MISMATCH')
if not os.access(os.path.join(folder, 'kaze.apk'), os.R_OK):
    raise SystemExit('APK_FILE_UNREADABLE')
import subprocess
for filename in ['kaze.apk', 'app-version.json']:
    subprocess.run(['runuser', '-u', 'caddy', '--', 'test', '-r', os.path.join(folder, filename)], check=True)
print('APK_SHA256=' + hashlib.sha256(apk).hexdigest())
print('PUBLISHED_VERSION_CODE=' + str(saved['versionCode']))
print('AZURE_APK_DEPLOY=success')
PY"""
    run_remote("rg-kaze-unificado", "kaze-unified-vm", kaze_script, "AZURE_APK_DEPLOY=success")

    panbot_script = f"""set -eu
python3 - {shlex.quote(metadata_b64)} <<'PY'
import base64, json, os, sys
data = base64.b64decode(sys.argv[1])
path = '/opt/panbot/app-version.json'
temporary = path + '.next'
with open(temporary, 'wb') as output:
    output.write(data)
os.chmod(temporary, 0o644)
os.replace(temporary, path)
with open(path, encoding='utf-8') as source:
    assert json.load(source)['versionCode'] == {version_code}
print('PANBOT_VERSION_SYNC=success')
PY"""
    run_remote("RG-PANBOT", "panbot-vm", panbot_script, "PANBOT_VERSION_SYNC=success")


if __name__ == "__main__":
    main()
