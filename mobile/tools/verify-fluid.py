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


def settings():
    with record("10-ajustes", 18):
        tap("Ajustes")
        find(("Apariencia",))
        screenshot("10-ajustes")
        tap("Reproducción")
        find(("Tamaño de subtítulos",))
        screenshot("11-categoria")
        tap("Atrás")
    field = find(("Buscar en ajustes",), timeout=8, required=False)
    if field is not None:
        qa["tap_node"](field)
        adb("shell", "input", "text", "subtitulos")
        find(("Reproducción",))
        assert find(("Descargas",), timeout=3, required=False) is None, "La búsqueda dejó visibles categorías ajenas"
        screenshot("11b-busqueda-ajustes")
        adb("shell", "input", "keyevent", "KEYCODE_BACK")
        tap("Atrás")
    tap("Atrás")


def catalog():
    tap("Inicio")
    find(("Ver ficha",), timeout=55)
    time.sleep(0.7)
    screenshot("02-inicio")
    with record("03-scroll-inicio"):
        gesture()
        time.sleep(0.7)
        screenshot("03-scroll-inicio")
        gesture(False)
    with record("04-ficha", 15):
        tap("Ver ficha")
        find(("Empezar a ver EP 1", "Episodios"), timeout=40)
        screenshot("04-ficha")
        tap("Atrás")
    tap("Buscar anime")
    with record("12-busqueda", 12):
        find(("Atrás",))
        adb("shell", "input", "text", "Frieren")
        find(("Borrar búsqueda",))
        time.sleep(2)
        screenshot("12-busqueda")
        adb("shell", "input", "keyevent", "KEYCODE_BACK")
        tap("Atrás")


def roulette():
    tap("Explorar")
    tap("Ruleta de anime")
    with record("13-ruleta", 24):
        tap("Girar")
        find(("Resultado del sorteo",), timeout=56)
        screenshot("13-ruleta")
        tap("Atrás")


def local_party():
    adb("shell", "am", "start", "-W", "-a", "android.intent.action.VIEW",
        "-d", "kaze://party/LOCAL", qa["PACKAGE"])
    with record("14-sala-de-prueba", 24):
        find(("Subtitulado",))
        tap("Reproducir para todos")
        find(("Pausar para todos",))
        tap("Adelantar 10 segundos para todos")
        time.sleep(2.5)
        screenshot("14-sala-de-prueba")


def run():
    screenshot("00-emulador")
    qa["start_guest"]()
    tap("Perfil")
    tap("Ajustes")
    qa["disable_analytics"]()
    tap("Atrás")
    tap("Atrás")
    adb("shell", "cmd", "connectivity", "airplane-mode", "disable")
    adb("shell", "input", "keyevent", "KEYCODE_HOME")
    adb("shell", "am", "force-stop", qa["PACKAGE"])
    with record("01-arranque", 14):
        launch()
        find(("Inicio",))
    with record("05-navegacion", 25):
        tap("Mis listas")
        find(("Siguiendo",))
        screenshot("06-biblioteca")
        tap("Explorar")
        find(("Ruleta de anime",))
        screenshot("07-explorar")
        tap("Comunidad")
        find(("Amigos",))
        screenshot("07b-comunidad")
        tap("Perfil")
        find(("Editar perfil",))
    screenshot("08-perfil")
    with record("08-perfil"):
        gesture()
        time.sleep(0.6)
        screenshot("09-perfil-desplazado")
        gesture(False)
    failures = []
    scenarios = [
        ("ajustes", settings),
        ("biblioteca", library),
        ("catalogo", catalog),
        ("ruleta", roulette),
        ("sala", local_party),
    ]
    for name, scenario in scenarios:
        try:
            scenario()
        except (AssertionError, subprocess.SubprocessError) as error:
            failures.append(f"{name}: {error}")
            screenshot(f"error-{name}")
            print(f"Recorrido incompleto: {failures[-1]}", flush=True)
            adb("shell", "am", "force-stop", qa["PACKAGE"])
            launch()
            find(("Inicio",))
    (evidence / "recorridos.txt").write_text("\n".join(failures) if failures else "Recorridos correctos.\n", encoding="utf-8")
    assert not failures, "\n".join(failures)
    print("Recorridos de Project Fluid completados.")


def library():
    with record("06-biblioteca", 16):
        tap("Mis listas")
        tap("Descargas")
        time.sleep(0.8)
        screenshot("06b-descargas")
        tap("Historial")
        time.sleep(0.6)
        screenshot("06c-historial")


try:
    run()
except Exception:
    screenshot("error")
    raise
