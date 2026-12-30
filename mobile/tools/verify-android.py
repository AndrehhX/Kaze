"""Prueba de instalación de la APK release en un emulador Android limpio."""

import os
import re
import struct
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path

PACKAGE = "com.kaze.mobile"
EVIDENCE = Path(sys.argv[1])
EVIDENCE.mkdir(parents=True, exist_ok=True)
VERIFY_LIVE = os.getenv("VERIFY_LIVE") == "true"
VERIFY_UPDATE_CODE = os.getenv("VERIFY_UPDATE_CODE")
DUMP_ERROR = ""


def adb(*args, capture=False):
    return subprocess.run(["adb", *args], capture_output=capture, check=True, timeout=35).stdout


def set_animations(scale):
    for setting in ("animator_duration_scale", "transition_animation_scale", "window_animation_scale"):
        adb("shell", "settings", "put", "global", setting, str(scale))


def restart_without_animations():
    # En el emulador sin GPU la animación del fondo consume la CPU y hace que
    # `uiautomator` agote el tiempo esperando una ventana accesible. Tras grabar
    # el arranque con animaciones, el resto del recorrido corre sin ellas.
    set_animations(0)
    adb("shell", "am", "force-stop", PACKAGE)
    launch()


def screenshot(name):
    (EVIDENCE / f"{name}.png").write_bytes(adb("exec-out", "screencap", "-p", capture=True))


def bounds(el):
    return tuple(map(int, re.findall(r"\d+", el.get("bounds", ""))))


def tap_node(el):
    left, top, right, bottom = bounds(el)
    assert right > left and bottom > top, "Control fuera de pantalla"
    adb("shell", "input", "tap", str((left + right) // 2), str((top + bottom) // 2))


def ui_nodes():
    global DUMP_ERROR
    path = "/data/local/tmp/kaze-window.xml"
    for _ in range(5):
        try:
            result = adb("shell", "uiautomator", "dump", "--compressed", path, capture=True)
            if b"dumped to" in result:
                xml = adb("exec-out", "cat", path, capture=True)
                root = ET.fromstring(xml)
                if root.tag == "hierarchy":
                    DUMP_ERROR = ""
                    return list(root.iter("node"))
                DUMP_ERROR = f"raíz inesperada: {root.tag}"
            else:
                DUMP_ERROR = result.decode(errors="replace").strip()[-300:]
        except (ET.ParseError, subprocess.SubprocessError) as exc:
            DUMP_ERROR = repr(exc)
        time.sleep(0.55)
    return []


def find(labels, timeout=22, required=True):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        nodes = ui_nodes()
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
        seen = sorted({el.get("text") or el.get("content-desc") for el in ui_nodes() if el.get("text") or el.get("content-desc")})
        print(f"Textos visibles al fallar: {seen[:40]}")
        if DUMP_ERROR:
            print(f"Último error de uiautomator: {DUMP_ERROR}")
        raise AssertionError(f"No se encontró en pantalla: {', '.join(labels)}")
    return None


def tap(*labels):
    el = find(labels)
    assert el.get("enabled") == "true", f"Control desactivado: {labels[0]}"
    tap_node(el)


def launch():
    adb("shell", "am", "start", "-W", "-f", "0x10200000", "-a", "android.intent.action.MAIN",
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


def analytics_switch():
    label = find(("Estadísticas anónimas",))
    _, top, _, bottom = bounds(label)
    # El texto se alinea arriba con la descripción; el interruptor se centra en toda la fila.
    switches = [(node, bounds(node)) for node in ui_nodes() if node.get("checkable") == "true"]
    matching = [(node, start) for node, (_, start, _, end) in switches
                if start <= bottom + (bottom - top) and end >= top]
    return min(matching, key=lambda match: abs(match[1] - top))[0] if matching else None


def analytics_track_active():
    # Algunos builds de Compose sólo exponen la fila. La pista activa es violeta
    # en el tema Midnight Neon de esta instalación limpia.
    _, top, _, bottom = bounds(find(("Estadísticas anónimas",)))
    screen = adb("exec-out", "screencap", capture=True)
    width, height, pixel_format = struct.unpack_from("<III", screen)
    header = len(screen) - width * height * 4
    assert pixel_format in (1, 2) and header in (12, 16), "Formato de captura inesperado"
    violet = 0
    for y in range(top, min(height, bottom + 2 * (bottom - top)), 4):
        for x in range(int(width * 0.79), int(width * 0.91), 4):
            index = header + (y * width + x) * 4
            red, green, blue = screen[index:index + 3]
            violet += red > 110 and blue > 155 and blue - green > 55 and red - green > 30
    return violet > 35


def disable_analytics():
    tap("Más opciones")
    switch = analytics_switch()
    if switch is not None:
        if switch.get("checked") == "true":
            tap_node(switch)
        assert analytics_switch().get("checked") == "false", "Las estadísticas siguen activadas"
    else:
        assert analytics_track_active(), "No se identificó la pista violeta de estadísticas"
        tap("Estadísticas anónimas")
        assert not analytics_track_active(), "Las estadísticas siguen activadas"
    print("Estadísticas anónimas desactivadas antes de habilitar la red.")


def verify_google_browser(google):
    resolved = adb("shell", "cmd", "package", "resolve-activity", "--brief",
                   "-a", "android.intent.action.VIEW", "-d", "https://example.invalid", capture=True).decode()
    browser = re.search(r"(?m)^([\w.]+)/[\w.$]+\s*$", resolved)
    assert browser, "El emulador no tiene un navegador para OAuth"
    tap_node(google)
    deadline = time.monotonic() + 28
    while time.monotonic() < deadline:
        if any(node.get("package") == browser.group(1) for node in ui_nodes()):
            screenshot("08-navegador-sin-conexion")
            print("Google entregó el control al navegador con Android en modo avión.")
            break
        time.sleep(0.7)
    else:
        raise AssertionError("El botón de Google no abrió el navegador")
    adb("shell", "am", "start", "-W", "-a", "android.intent.action.VIEW",
        "-d", "kaze://auth-callback?error=access_denied", PACKAGE)
    find(("Se canceló el acceso o el enlace dejó de ser válido. Inténtalo de nuevo.",), timeout=12)
    find(("Continuar con Google",))
    print("El retorno de cancelación muestra un mensaje y permite intentarlo otra vez.")


def verify_roulette():
    adb("shell", "am", "force-stop", PACKAGE)
    adb("shell", "cmd", "connectivity", "airplane-mode", "disable")
    launch()
    tap("Explorar")
    tap("Ruleta de anime")
    spin = find(("Girar",))
    with subprocess.Popen(["adb", "shell", "screenrecord", "--size", "720x1600",
                           "--time-limit", "15", "/sdcard/kaze-roulette.mp4"]) as recorder:
        time.sleep(0.75)
        tap_node(spin)
        try:
            find(("Resultado del sorteo",), timeout=70)
            screenshot("09-ruleta")
        finally:
            recorder.wait(timeout=23)
            if recorder.returncode == 0:
                adb("pull", "/sdcard/kaze-roulette.mp4", str(EVIDENCE / "09-ruleta.mp4"))
    print("La Ruleta completó el sorteo con el catálogo público de AniList.")


def start_guest():
    print("start_guest: configurando noche sin conexión", flush=True)
    adb("shell", "cmd", "uimode", "night", "yes")
    adb("shell", "cmd", "connectivity", "airplane-mode", "enable")
    launch()
    for step in range(2):
        print(f"start_guest: Continuar {step + 1}/2", flush=True)
        tap("Continuar")
    print("start_guest: Entrar a KAZE", flush=True)
    tap("Entrar a KAZE", "Omitir")
    find(("Inicio",))
    print("start_guest: Inicio visible", flush=True)


def enable_gesture_navigation():
    adb("shell", "cmd", "overlay", "enable", "com.android.internal.systemui.navbar.gestural")
    adb("shell", "cmd", "overlay", "disable", "com.android.internal.systemui.navbar.threebutton")
    time.sleep(2)


def verify_live_paths():
    set_animations(0)
    enable_gesture_navigation()
    start_guest()
    tap("Perfil")
    tap("Ajustes")
    disable_analytics()
    tap("Atrás")
    tap("Atrás")
    tap("Inicio")
    tap("Notificaciones")
    tap("Iniciar sesión")
    google = find(("Continuar con Google",))
    screenshot("06-acceso-google")
    verify_google_browser(google)
    verify_roulette()
    tap("Atrás")
    tap("Inicio")
    # Diagnóstico: repetir la vuelta desde la ficha con animaciones activas
    # (reduce=false, ambient=true y blur real sobre RenderNode) en lugar de
    # animaciones desactivadas, que desactivan el cristal en vivo. Con animaciones
    # uiautomator no ve la jerarquía, así que se pulsa por coordenadas medidas antes.
    ver_ficha = find(("Ver ficha",))
    left, top, right, bottom = bounds(ver_ficha)
    fabx, faby = (left + right) // 2, (top + bottom) // 2
    set_animations(1)
    adb("shell", "am", "force-stop", PACKAGE)
    launch()
    time.sleep(6)
    adb("shell", "input", "tap", str(fabx), str(faby))
    time.sleep(5)
    screenshot("12c-ficha-animada")
    adb("shell", "input", "keyevent", "KEYCODE_BACK")
    time.sleep(4)
    activities = adb("shell", "dumpsys", "activity", "activities", capture=True).decode()
    resumed = next((line for line in activities.splitlines() if "topResumedActivity" in line), "")
    print(f"Diagnóstico tras Atrás animado: {resumed}", flush=True)
    assert "MainActivity" in resumed, "Atrás animado desde la ficha cerró la app"
    screenshot("12d-vuelta-a-inicio-animada")
    set_animations(0)
    adb("shell", "am", "force-stop", PACKAGE)
    launch()
    find(("Inicio",), timeout=35)
    tap("Ver ficha")
    find(("Atrás",))
    activities = adb("shell", "dumpsys", "activity", "activities", capture=True).decode()
    resumed = next((line for line in activities.splitlines() if "topResumedActivity" in line), "")
    assert "MainActivity" in resumed, "La portada abrió directamente el reproductor"
    screenshot("12-ficha-desde-inicio")
    adb("shell", "input", "keyevent", "KEYCODE_BACK")
    find(("Inicio",))
    activities = adb("shell", "dumpsys", "activity", "activities", capture=True).decode()
    resumed = next((line for line in activities.splitlines() if "topResumedActivity" in line), "")
    assert "MainActivity" in resumed, "Atrás desde la ficha cerró la app"
    screenshot("12b-vuelta-a-inicio")
    tap("Ver ficha")
    find(("Atrás",))
    tap("Atrás")
    find(("Inicio",))
    tap("Ver ficha")
    find(("Atrás",))
    adb("shell", "input", "swipe", "2", "1200", "760", "1200", "300")
    find(("Inicio",))
    activities = adb("shell", "dumpsys", "activity", "activities", capture=True).decode()
    resumed = next((line for line in activities.splitlines() if "topResumedActivity" in line), "")
    assert "MainActivity" in resumed, "El gesto de atrás desde la ficha cerró la app"
    print("Volver atrás desde la ficha regresa a Inicio con botón, tecla y gesto predictivo.", flush=True)
    tap("Ver ficha")
    find(("Atrás",))
    adb("shell", "input", "keyevent", "KEYCODE_HOME")
    launch()
    find(("Inicio",))
    adb("shell", "cmd", "connectivity", "airplane-mode", "enable")
    adb("shell", "am", "force-stop", PACKAGE)
    launch()
    find(("Sin conexión",))
    assert not any(node.get("text") in ("Ver ficha", "Estrenos recientes", "Continuar viendo") for node in ui_nodes())
    screenshot("13-inicio-invitado-sin-cache")


def verify_update():
    banner = "Tu próxima versión está lista"
    set_animations(0)
    start_guest()
    if find((banner,), timeout=4, required=False) is None:
        tap("Perfil")
        settings = find(("Ajustes", banner))
        if settings.get("text") != banner:
            tap_node(settings)
            disable_analytics()
            adb("shell", "am", "force-stop", PACKAGE)
            adb("shell", "cmd", "connectivity", "airplane-mode", "disable")
            launch()
    find((banner,), timeout=90)
    assert find(("Descargar APK",)).get("enabled") == "true"
    installed = adb("shell", "dumpsys", "package", PACKAGE, capture=True).decode()
    assert int(re.search(r"versionCode=(\d+)", installed).group(1)) < int(VERIFY_UPDATE_CODE)
    screenshot("10-aviso-actualizacion-publica")
    tap("Más tarde")
    find(("Inicio",))
    print("La APK instalada detectó la actualización global y mostró la descarga.")


def verify():
    start_guest()
    record_launch()
    find(("Inicio",))
    find(("Sin conexión",))
    find(("Reintentar",))
    screenshot("02-inicio")
    restart_without_animations()
    find(("Inicio",))
    find(("Sin conexión",))
    find(("Reintentar",))

    adb("shell", "am", "start", "-W", "-a", "android.intent.action.VIEW",
        "-d", "kaze://party/LOCAL", PACKAGE)
    find(("Subtitulado",))
    tap("Español latino")
    find(("Este episodio aún no está disponible en español latino.",))
    tap("Subtitulado")
    screenshot("11-audio-sala-local")
    print("Sala local: audio alternativo muestra el aviso esperado.", flush=True)
    launch()
    find(("Inicio",))

    tap("Mis listas")
    tap("Descargas")
    find(("Aún no tienes descargas",))
    screenshot("07-descargas")
    tap("Perfil")
    find(("Ajustes",))
    screenshot("03-perfil-invitado")
    print("Perfil de invitado y descargas verificados.", flush=True)
    tap("Ajustes")
    find(("Notificaciones",))
    assert not any(node.get("text") in ("Estadísticas anónimas", "Episodios nuevos", "Solo con Wi-Fi")
                   for node in ui_nodes()), "Los controles de las secciones siguen duplicados"
    screenshot("04-ajustes")
    tap("Notificaciones")
    find(("Episodios nuevos",))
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
    print("Ajustes, permiso de Android y aviso de prueba verificados.", flush=True)
    tap("Iniciar sesión")
    google = find(("Continuar con Google",))
    assert google.get("enabled") == "true", "La opción de Google aparece desactivada"
    screenshot("06-acceso-google")
    print("Verificados el arranque, el perfil de invitado, ajustes, el permiso de Android, "
          "la aparición y apertura del aviso de prueba y el acceso visible a Google.")


if __name__ == "__main__":
    logcat_file = open(EVIDENCE / "logcat.txt", "wb")
    logcat = subprocess.Popen(["adb", "logcat", "-v", "time"], stdout=logcat_file, stderr=subprocess.STDOUT)
    try:
        if VERIFY_UPDATE_CODE:
            verify_update()
        elif VERIFY_LIVE:
            verify_live_paths()
        else:
            verify()
    except (AssertionError, subprocess.SubprocessError, ET.ParseError):
        for step in (
            lambda: screenshot("error"),
            lambda: adb("shell", "uiautomator", "dump", "/sdcard/kaze-window.xml", capture=True),
            lambda: adb("pull", "/sdcard/kaze-window.xml", str(EVIDENCE / "error.xml")),
        ):
            try:
                step()
            except subprocess.SubprocessError as e:
                print(f"Diagnóstico fallido: {e}")
        try:
            print(subprocess.run(["adb", "devices", "-l"], capture_output=True, text=True, timeout=15).stdout)
        except subprocess.SubprocessError:
            pass
        raise
    finally:
        logcat.terminate()
        logcat_file.close()
