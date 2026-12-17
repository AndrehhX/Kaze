"""Prueba de instalación de la APK release en un emulador Android limpio."""

import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path

PACKAGE = "com.kaze.mobile"
EVIDENCE = Path(sys.argv[1])
EVIDENCE.mkdir(parents=True, exist_ok=True)


def adb(*args, capture=False):
    return subprocess.run(["adb", *args], capture_output=capture, check=True, timeout=35).stdout


def screenshot(name):
    (EVIDENCE / f"{name}.png").write_bytes(adb("exec-out", "screencap", "-p", capture=True))


def tap_node(el):
    left, top, right, bottom = map(int, re.findall(r"\d+", el.get("bounds", "")))
    assert right > left and bottom > top, "Control fuera de pantalla"
    adb("shell", "input", "tap", str((left + right) // 2), str((top + bottom) // 2))


def find(labels, timeout=22, required=True):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        adb("shell", "uiautomator", "dump", "/sdcard/kaze-window.xml", capture=True)
        xml = adb("exec-out", "cat", "/sdcard/kaze-window.xml", capture=True)
        nodes = list(ET.fromstring(xml).iter("node"))
        if any("Pixel Launcher" in el.get("text", "") and "responding" in el.get("text", "") for el in nodes):
            close = next((el for el in nodes if el.get("text") == "Close app"), None)
            if close is not None:
                tap_node(close)
                continue
        for el in nodes:
            if any(el.get(key) in labels for key in ("text", "content-desc", "resource-id")):
                return el
        time.sleep(0.35)
    if required:
        raise AssertionError(f"No se encontró en pantalla: {', '.join(labels)}")
    return None


def tap(*labels):
    el = find(labels)
    assert el.get("enabled") == "true", f"Control desactivado: {labels[0]}"
    tap_node(el)


def launch():
    adb("shell", "am", "start", "-W", "-a", "android.intent.action.MAIN",
        "-c", "android.intent.category.LAUNCHER", "-n", f"{PACKAGE}/.MainActivity")


def record_launch():
    adb("shell", "input", "keyevent", "KEYCODE_HOME")
    adb("shell", "am", "force-stop", PACKAGE)
    with subprocess.Popen(["adb", "shell", "screenrecord", "--size", "720x1600",
                           "--time-limit", "18", "/sdcard/kaze-start.mp4"]) as recorder:
        time.sleep(0.75)
        launch()
        recorder.wait(timeout=35)
        assert recorder.returncode == 0, "Falló la grabación de arranque"
    adb("pull", "/sdcard/kaze-start.mp4", str(EVIDENCE / "01-arranque.mp4"))


def verify():
    adb("shell", "cmd", "uimode", "night", "yes")
    adb("shell", "cmd", "connectivity", "airplane-mode", "enable")
    launch()
    for _ in range(2):
        tap("Continuar")
    tap("Entrar a KAZE", "Omitir")
    find(("Inicio",))
    record_launch()
    find(("Inicio",))
    find(("Sin conexión",))
    find(("Reintentar",))
    screenshot("02-inicio")

    tap("Mis listas")
    tap("Descargas")
    find(("Aún no tienes descargas",))
    screenshot("07-descargas")
    tap("Perfil")
    find(("Ajustes",))
    screenshot("03-perfil-invitado")
    tap("Ajustes")
    find(("Notificaciones",))
    screenshot("04-ajustes")
    tap("Notificaciones")
    find(("Avisos apagados en Android",))
    tap("Activar")
    tap("Allow", "Permitir", "com.android.permissioncontroller:id/permission_allow_button",
        "com.google.android.permissioncontroller:id/permission_allow_button")
    tap("Probar aviso")
    find(("Aviso enviado. Abre el panel de notificaciones.",))
    adb("shell", "cmd", "statusbar", "expand-notifications")
    find(("Aviso de prueba de KAZE",))
    screenshot("05-aviso-android")
    tap("Aviso de prueba de KAZE")
    find(("Iniciar sesión",))
    tap("Iniciar sesión")
    google = find(("Continuar con Google",))
    assert google.get("enabled") == "true", "La opción de Google aparece desactivada"
    screenshot("06-acceso-google")
    print("Verificados el arranque, el perfil de invitado, ajustes, el permiso de Android, "
          "la aparición y apertura del aviso de prueba y el acceso visible a Google.")


try:
    verify()
except (AssertionError, subprocess.SubprocessError, ET.ParseError):
    screenshot("error")
    raise
