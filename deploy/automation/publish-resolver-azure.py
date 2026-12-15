#!/usr/bin/env python3
"""Deploy the resolver bundle to the private Kaze VM, with rollback copies."""

import shlex
import os
from azure_artifacts import artifact_download_url, run_remote


def main() -> None:
    run_id = os.environ["GITHUB_RUN_ID"] + "-" + os.environ.get("GITHUB_RUN_ATTEMPT", "1")
    url = shlex.quote(artifact_download_url("resolver-bundle"))
    script = f"""set -eu
python3 - {url} {shlex.quote(run_id)} <<'PY'
import io, os, shutil, subprocess, sys, tarfile, time, urllib.request, zipfile
url, run_id = sys.argv[1:]
with urllib.request.urlopen(url, timeout=180) as response:
    archive = response.read()
with zipfile.ZipFile(io.BytesIO(archive)) as bundle:
    bad = bundle.testzip()
    if bad:
        raise SystemExit('RESOLVER_ARTIFACT_INVALID')
    archives = [name for name in bundle.namelist() if name.endswith('resolver-deploy.tgz')]
    if len(archives) != 1:
        raise SystemExit('RESOLVER_ARTIFACT_LAYOUT_INVALID')
    package = bundle.read(archives[0])
with tarfile.open(fileobj=io.BytesIO(package), mode='r:gz') as tar:
    expected = {{'resolver-bundle.js', 'segment-proxy.js'}}
    files = {{member.name.rsplit('/', 1)[-1]: member for member in tar.getmembers() if member.isfile() and member.name.rsplit('/', 1)[-1] in expected}}
    if set(files) != expected:
        raise SystemExit('RESOLVER_FILES_MISSING')
    payloads = {{name: tar.extractfile(member).read() for name, member in files.items()}}
folder = '/opt/kaze-resolver'
backup = os.path.join(folder, 'rollback', 'actions-' + run_id)
os.makedirs(backup, exist_ok=True)
targets = {{name: os.path.join(folder, name) for name in payloads}}
for name, target in targets.items():
    shutil.copy2(target, os.path.join(backup, name))
    temporary = target + '.next'
    with open(temporary, 'wb') as output:
        output.write(payloads[name])
    os.chmod(temporary, 0o644)
    os.replace(temporary, target)
def restore():
    for name, target in targets.items():
        shutil.copy2(os.path.join(backup, name), target + '.restore')
        os.replace(target + '.restore', target)
    subprocess.run(['systemctl', 'restart', 'kaze-resolver'], check=False, capture_output=True, timeout=60)
try:
    subprocess.run(['systemctl', 'restart', 'kaze-resolver'], check=True, capture_output=True, timeout=60)
    time.sleep(3)
    subprocess.run(['curl', '-fsS', '-o', '/dev/null', '--max-time', '8', 'http://127.0.0.1:3001/health'], check=True)
except Exception:
    restore()
    raise SystemExit('RESOLVER_HEALTH_FAILED; ROLLBACK_RESTORED')
keys = subprocess.run(['redis-cli', '--scan', '--pattern', 'stream:*'], check=True, capture_output=True, text=True).stdout.splitlines()
for offset in range(0, len(keys), 100):
    if keys[offset:offset + 100]:
        subprocess.run(['redis-cli', 'del', *keys[offset:offset + 100]], check=True, capture_output=True, timeout=30)
print('RESOLVER_BACKUP=' + backup)
print('RESOLVER_CACHE_KEYS_PURGED=' + str(len(keys)))
print('AZURE_RESOLVER_DEPLOY=success')
PY"""
    run_remote("rg-kaze-unificado", "kaze-unified-vm", script, "AZURE_RESOLVER_DEPLOY=success")


if __name__ == "__main__":
    main()
