#!/usr/bin/env python3
"""Activate the current standalone web artifact on the private Kaze VM."""

import os
import shlex
from azure_artifacts import artifact_download_url, run_remote


def main() -> None:
    run_id = os.environ["GITHUB_RUN_ID"]
    url = shlex.quote(artifact_download_url("orunei-web"))
    script = f"""set -eu
python3 - {url} {shlex.quote(run_id)} <<'PY'
import io, os, subprocess, sys, urllib.request, zipfile
url, run_id = sys.argv[1:]
with urllib.request.urlopen(url, timeout=300) as response:
    archive = response.read()
with zipfile.ZipFile(io.BytesIO(archive)) as bundle:
    bad = bundle.testzip()
    if bad:
        raise SystemExit('WEB_ARTIFACT_INVALID')
    names = [name for name in bundle.namelist() if name.endswith('orunei-web.tgz')]
    if len(names) != 1:
        raise SystemExit('WEB_ARTIFACT_LAYOUT_INVALID')
    payload = bundle.read(names[0])
release = 'actions-' + run_id
package = '/tmp/orunei-web-' + run_id + '.tgz'
with open(package, 'wb') as output:
    output.write(payload)
result = subprocess.run(['/opt/orunei-web/bin/activate-release.sh', release, package], check=False, capture_output=True, text=True, timeout=480)
if result.returncode:
    raise SystemExit('WEB_RELEASE_ACTIVATION_FAILED')
subprocess.run(['curl', '-fsS', '-o', '/dev/null', '--max-time', '10', 'http://127.0.0.1:3000/robots.txt'], check=True)
print('WEB_RELEASE=' + release)
print('AZURE_WEB_DEPLOY=success')
PY"""
    run_remote("rg-kaze-unificado", "kaze-unified-vm", script, "AZURE_WEB_DEPLOY=success")


if __name__ == "__main__":
    main()
