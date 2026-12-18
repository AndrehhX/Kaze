"""Recorre la interfaz real con un emulador limpio y guarda pruebas visuales."""

from contextlib import contextmanager
from pathlib import Path
import runpy
import subprocess
import time

qa = runpy.run_path(str(Path(__file__).with_name("verify-android.py")))
adb, tap, find, screenshot = (qa[name] for name in ("adb", "tap", "find", "screenshot"))
launch = qa["launch"]
evidence = qa["EVIDENCE"]


@contextmanager
def record(name, seconds=9):
    target = f"/sdcard/{name}.mp4"
    with subprocess.Popen(["adb", "shell", "screenrecord", "--size", "720x1600",
                           "--time-limit", str(seconds), target]) as recorder:
        time.sleep(0.6)
        try:
            yield
        finally:
            recorder.wait(timeout=seconds + 8)
            if recorder.returncode == 0:
                adb("pull", target, str(evidence / f"{name}.mp4"))


def gesture(up=True):
    start, end = ("1660", "700") if up else ("700", "1660")
    adb("shell", "input", "swipe", "540", start, "540", end, "510")


def run():
    qa["start_guest"]()
    tap("Perfil")
    tap("Ajustes")
    qa["disable_analytics"]()
    tap("Atrás")
    tap("Atrás")
    adb("shell", "cmd", "connectivity", "airplane-mode", "disable")
    adb("shell", "am", "force-stop", qa["PACKAGE"])
    with record("01-arranque", 14):
        launch()
        find(("Inicio",))
    find(("Ver ficha",), timeout=52)
    screenshot("02-inicio")
    with record("03-scroll-inicio"):
        gesture()
        time.sleep(0.6)
        screenshot("03-scroll-inicio")
        gesture(False)
    with record("04-ficha"):
        tap("Ver ficha")
        find(("Atrás",))
        time.sleep(1)
        screenshot("04-ficha")
        tap("Atrás")
    with record("05-navegacion", 14):
        tap("Mis listas")
        screenshot("06-biblioteca")
        tap("Explorar")
        screenshot("07-explorar")
        tap("Perfil")
    screenshot("08-perfil")
    with record("08-perfil"):
        gesture()
        time.sleep(0.6)
        screenshot("09-perfil-desplazado")
        gesture(False)
    with record("10-ajustes", 12):
        tap("Ajustes")
        find(("Apariencia",))
        screenshot("10-ajustes")
        tap("Reproducción")
        find(("Tamaño de subtítulos",))
        screenshot("11-categoria")
        tap("Atrás")
    tap("Atrás")
    tap("Inicio")
    tap("Buscar anime")
    with record("12-busqueda"):
        adb("shell", "input", "text", "Frieren")
        time.sleep(2)
        screenshot("12-busqueda")
    launch()
    tap("Explorar")
    tap("Ruleta de anime")
    with record("13-ruleta", 16):
        tap("Girar")
        find(("Resultado del sorteo",), timeout=72)
        screenshot("13-ruleta")
    adb("shell", "am", "start", "-W", "-a", "android.intent.action.VIEW",
        "-d", "kaze://party/LOCAL", qa["PACKAGE"])
    with record("14-sala-de-prueba", 12):
        find(("Subtitulado",))
        screenshot("14-sala-de-prueba")
    print("Recorridos de Project Fluid completados.")


try:
    run()
except Exception:
    screenshot("error")
    raise
