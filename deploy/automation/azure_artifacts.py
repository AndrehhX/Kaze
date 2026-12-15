"""Short-lived GitHub artifact access and safe Azure Run Command invocation."""

from __future__ import annotations

import json
import os
import re
import subprocess
import urllib.error
import urllib.request


class NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def safe_diagnostic(detail: str) -> str:
    detail = re.sub(r"https?://\S+", "[URL oculta]", detail)
    detail = re.sub(r"\b(?:\d{1,3}\.){3}\d{1,3}\b", "[IP oculta]", detail)
    detail = re.sub(r"\b[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}\b", "[ID oculto]", detail)
    detail = re.sub(r"(?i)(token|password|secret|sig)=([^\s&]+)", r"\1=[oculto]", detail)
    return detail[-1200:] or "Azure no devolvió detalles"


def artifact_download_url(artifact_name: str) -> str:
    repository = os.environ["GITHUB_REPOSITORY"]
    run_id = os.environ["GITHUB_RUN_ID"]
    token = os.environ["GH_TOKEN"]
    api = f"https://api.github.com/repos/{repository}/actions/runs/{run_id}/artifacts"
    request = urllib.request.Request(
        api,
        headers={"Accept": "application/vnd.github+json", "Authorization": f"Bearer {token}"},
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        artifacts = json.load(response)["artifacts"]
    artifact = next((item for item in artifacts if item["name"] == artifact_name and not item["expired"]), None)
    if artifact is None:
        raise RuntimeError(f"No se encontró el artefacto {artifact_name} de esta ejecución")

    request = urllib.request.Request(
        f"https://api.github.com/repos/{repository}/actions/artifacts/{artifact['id']}/zip",
        headers={"Accept": "application/vnd.github+json", "Authorization": f"Bearer {token}"},
    )
    opener = urllib.request.build_opener(NoRedirectHandler)
    try:
        opener.open(request, timeout=30)
    except urllib.error.HTTPError as response:
        if response.code == 302 and response.headers.get("Location"):
            return response.headers["Location"]
        raise
    raise RuntimeError("GitHub no devolvió el enlace temporal del artefacto")


def run_remote(resource_group: str, vm_name: str, script: str, marker: str) -> None:
    result = subprocess.run(
        [
            "az", "vm", "run-command", "invoke",
            "--resource-group", resource_group,
            "--name", vm_name,
            "--command-id", "RunShellScript",
            "--scripts", script,
            "--output", "json",
        ],
        check=False,
        capture_output=True,
        text=True,
        timeout=600,
    )
    if result.returncode:
        detail = result.stderr.strip()
        try:
            response = json.loads(result.stdout)
            detail = "\n".join(item.get("message", "") for item in response.get("value", [])) or detail
        except (json.JSONDecodeError, AttributeError):
            detail = result.stdout.strip() or detail
        raise RuntimeError(
            f"Azure Run Command falló para {vm_name} (código {result.returncode}):\n{safe_diagnostic(detail)}"
        )
    response = json.loads(result.stdout)
    message = "\n".join(item.get("message", "") for item in response.get("value", []))
    if marker not in message:
        raise RuntimeError(f"La VM {vm_name} no confirmó {marker}:\n{safe_diagnostic(message)}")
    print(f"{vm_name}: {marker}")
