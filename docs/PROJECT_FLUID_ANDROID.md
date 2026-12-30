# KAZE 風 · Project Fluid

> **Nota histórica (fase 0.6.0-rc.2 · código 16):** Este documento registra la investigación inicial con Mochy Music 10.3.2 y la validación temprana de Project Fluid. Desde entonces la app evolucionó hacia la arquitectura actual (`7.0.2`, código `23`: `OruneiMediaProvider` con servidores HLS/MP4 e inglés independiente, botón rápido de subtítulos, descargas offline, sistema de actualización y verificación en emulador Android 15 con `-gpu swangle_indirect`). Consulta [`mobile/README.md`](../mobile/README.md).

## Investigación visual

Se usaron las tres grabaciones aportadas, la APK oficial de Mochy Music y la versión global 0.5.9 de KAZE. Las grabaciones se estudiaron mediante hojas de contacto de 100 ms en las transiciones. Las capturas del emulador son una fuente separada. Los tiempos de las grabaciones se cuentan desde el inicio de cada archivo. [Mochy 10.3.2](https://github.com/realidkroo/Mochy-Music/releases/tag/mochy-10.3.2)

| Evidencia | Observación |
| --- | --- |
| Mochy, 4.10–5.50 s | El personaje pierde nitidez y la marca ocupa su lugar. La marca permanece visible mientras se desplaza hacia su posición en Inicio. La forma exacta de interpolación del video no se deduce de estos fotogramas. |
| Mochy, 9.30–11.80 s | Una tarjeta pequeña conduce a una vista de perfil. La tarjeta de identidad precede a las acciones y al contenido secundario. |
| Mochy, 20.00–23.40 s | Buscador arriba, accesos agrupados por tarea, adornos de baja opacidad y una barra de navegación persistente. |
| Mochy, 34.90–37.20 s | Al entrar en una colección, un fondo petróleo ocupa la pantalla. El gradiente mantiene continuidad hacia la lista mientras cambia la cantidad de arte visible. |
| KAZE, Inicio 1.00–4.30 s | El carrusel ya cede espacio al arte. Los focos de color de la app y los controles morados competían con las portadas. |
| KAZE, Ruleta 11.00–14.30 s | Al empezar el giro se ven bloques de color. Las portadas aparecen por tandas durante el movimiento. La variante global ya incluía precarga y fallback con título. |
| KAZE, Perfil 26.40–28.50 s | El perfil con cuenta muestra arte personal, números y favoritos. Los bloques de acción y estadísticas se concentran en poco espacio bajo el encabezado. |
| KAZE, reproductor 41.00–43.70 s | La hoja de preferencias ya ofrece audio, subtítulos, calidad y velocidad. El pulido se centró en contraste y jerarquía de controles. |
| KAZE web, 8–12 s, 34–46 s y 82–124 s | El selector de temas, las estadísticas de perfil y la ficha ofrecen referencias internas de identidad y densidad. Android conserva su navegación y controles nativos. |

### Hallazgos estáticos de la referencia

- Kotlin, Jetpack Compose y Material 3 se observan en los archivos públicos de interfaz. Los ajustes usan una cuadrícula de categorías, búsqueda y transiciones de apertura. Las dimensiones de la cuadrícula del código público no se asumieron como mediciones del video. [Ajustes de Mochy, etiqueta 10.3.2](https://github.com/realidkroo/Mochy-Music/blob/mochy-10.3.2/app/src/main/kotlin/com/mochyy/mochymusic/ui/screens/settings/MochySettingsScreen.kt)
- La fuente pública confirma Coil, una copia pequeña apta para CPU, `androidx.palette.graphics.Palette`, una caché acotada y un pincel vertical reutilizado. La saturación y luminosidad se atenúan en algunos fondos. [Degradado del álbum](https://github.com/realidkroo/Mochy-Music/blob/mochy-10.3.2/app/src/main/kotlin/com/mochyy/mochymusic/ui/component/AlbumGradient.kt) · [Extracción de color](https://github.com/realidkroo/Mochy-Music/blob/mochy-10.3.2/app/src/main/kotlin/com/mochyy/mochymusic/ui/theme/PlayerColorExtractor.kt)
- El código público enlaza el splash del sistema mediante una transición de opacidad. El desplazamiento y la pérdida de nitidez se registraron por separado a partir del clip. [Salida del splash](https://github.com/realidkroo/Mochy-Music/blob/mochy-10.3.2/app/src/main/kotlin/com/mochyy/mochymusic/ui/utils/SplashScreenExit.kt)
- La combinación de tono localizado, base oscura y un punto de luz por módulo explica parte de la jerarquía percibida. La contribución exacta de cada capa en un fotograma comprimido, el rendimiento en el teléfono de origen y los efectos por dispositivo quedan sin medición.

## Decisiones de KAZE

- **Color y material.** Carbón azulado para Midnight Neon, reflejo petróleo y color rosa o lavanda reservado a acciones y marca. Cada pantalla puede desplazar el origen del gradiente. Inicio, Perfil y Ficha aprovechan el color del catálogo o muestrean el arte visible en una copia de 48 px. Se filtran píxeles transparentes, grises y extremos de luminancia. Una caché de 48 colores evita repetir muestreos. La legibilidad se apoya en velos de contraste y tarjetas casi opacas.
- **Arranque.** Chibi sentado de KAZE sobre dos luces radiales. Una máscara diagonal lo recoge mientras se dibujan progresivamente los tres trazos de viento. El mismo símbolo viaja hacia la posición del encabezado medida por Compose, con salida anticipada para movimiento reducido.
- **Perfil y Ajustes.** Banner personal o arte de anime, collage al disponer de favoritos, marco de avatar multicolor y encabezado compacto al desplazar. Ajustes usa un acceso ancho de Apariencia con la pose alegre, tarjetas ilustradas por categoría, búsqueda que admite palabras sin tilde y una tarjeta de versión conectada al verificador existente.
- **Navegación y pantallas.** Indicador inferior con desplazamiento y elevación leve del icono, más área fotográfica en Inicio y Ficha, escenario separado en Ruleta y luz distinta en Explorar, Mis listas y Comunidad. La revisión del reproductor afecta a los controles y la hoja de preferencias. Los resultados de sorteos, el acceso a pantallas y la reproducción usan las rutas originales.
- **Accesibilidad y coste.** El interruptor expone su valor semántico. La cuadrícula de Ajustes usa una columna con texto grande. El movimiento reducido omite el splash y las transiciones dependientes de él. La extracción de color usa una tarea cancelable fuera del hilo de interfaz, con una caché acotada y sin desenfoque de fondo de pantalla completa.

El cálculo sobre colores sólidos de Midnight Neon dio 15,24:1 para texto principal sobre superficie, 7,66:1 para texto secundario sobre superficie elevada y 8,99:1 para texto sobre el color primario. El contraste sobre ilustraciones depende del velo y se revisó en las capturas.

## Paquetes de referencia

| APK | Tamaño exacto | Firma v2 SHA-256 | Archivo SHA-256 |
| --- | ---: | --- | --- |
| Mochy Music 10.3.2 build#1325 · `com.mochy.mochymusic` · código 85 · universal FOSS · 17 de diciembre de 2026 | 55 361 309 bytes | `76660fe9afde54a5850c1ea32753d3d49e9f5667dc7af09feaa1fd823de7da6a` | `d30607ac4c9a5f9932ee0401601d61380e66283e4e0a1682a41a5985f688a8ea` |
| KAZE 0.5.9 · `com.kaze.mobile` · código 14 | 4 035 578 bytes | `ce2850c422ae2657190aaa6357d18ed0655ef141c4f35830d4bed84d725ddfbf` | `6d7300292b07ef2caeb2f7c4fb462d1fe00549869a78f3ee449145186671067d` |

Se verificó la firma v2 sobre el contenido de ambos paquetes. La investigación de Mochy se limita a código público de interfaz, metadatos del paquete y la grabación aportada. [APK oficial de Mochy](https://github.com/realidkroo/Mochy-Music/releases/tag/mochy-10.3.2) · [Compilación global de KAZE](https://github.com/AndrehhX/Kaze/actions/runs/50150935152)

REA 7.2.0 se instaló de forma portátil en `%LOCALAPPDATA%\KazeProjectFluid\rea-standalone`. La CLI respondió, se verificó el paquete npm por integridad SHA-512 y se configuró el proveedor local con Temurin 21 y el JAR de JADX 0.8.0 fijado por REA. En Windows, la comprobación de módulos Java de REA agotó su límite de 10 segundos. La identificación y firma de la APK se contrastaron con un lector independiente del manifiesto binario y del bloque de firma. El workflow de investigación permite repetir REA, JADX y Apktool en Linux con los archivos oficiales verificados. La instalación portátil usa la CLI y no modifica la configuración global de clientes MCP. [REA](https://github.com/morluto/rea) · [Proveedor Android](https://github.com/morluto/rea/blob/main/docs/guides/android/android-analysis.md) · [Apktool](https://apktool.org/docs/cli-parameters/)

El inventario local de REA clasificó el archivo de Mochy como APK y registró 628 entradas de archivo. La evidencia de contenedor es `agm_bf2a6a4ba287b3fe4c5e794f5e058dc3397508bcd6fb75a75769983f8581b9e0`. Permite confirmar la estructura del paquete y su huella, con independencia del análisis de código público y de la verificación de firma.

En Linux, REA 7.2.0 validó el motor JADX y leyó el manifiesto. Una página de 24 clases de interfaz mostró nombres conservados como `CanvasLookupStore.Entry` y numerosos nombres de una o dos letras. Apktool confirmó el identificador `com.mochy.mochymusic`. La versión y el SDK de la tabla se leyeron directamente del manifiesto binario. Los detalles de degradados, búsqueda y animación se contrastaron con el código de interfaz de la etiqueta pública. [Artefactos de la investigación](https://github.com/AndrehhX/Kaze/actions/runs/50249069666)

## Validación

| Revisión | Resultado |
| --- | --- |
| Referencia | Se inspeccionaron las grabaciones y capturas de la versión global. La ejecución automática de comparación inicial se canceló al subir la primera revisión. |
| Composición inicial | La compilación identificó un acceso a las medidas del collage desde un ámbito incorrecto de Compose. El cálculo se movió al contenedor que posee esas medidas. [Log](https://github.com/AndrehhX/Kaze/actions/runs/50217008784) |
| Release inicial | Contratos de Android y firma aprobados. Instalación y primera pantalla visibles. La automatización falló al recibir XML incompleto durante la bienvenida. Se añadió reintento de lectura con un archivo de trabajo accesible al proceso de shell. [Log](https://github.com/AndrehhX/Kaze/actions/runs/50218057348) |
| Release verificada | Compilación Release, contratos de Android, verificación del certificado y recorridos en emulador API 35 completados. El recorrido cubre arranque, Inicio, desplazamiento, navegación, Explorar, Comunidad, Mis listas, Descargas, Historial, Perfil de invitado, Ajustes, búsqueda, ficha, ruleta y sala local. [Ejecución y artefactos](https://github.com/AndrehhX/Kaze/actions/runs/50243307187) |
| Pulido tras ver las capturas | El borde del destacado marcaba el paso al catálogo y se veía texto del contenido detrás de la navegación. Se unificó el color de fondo en Inicio, se protegió la marca sobre portadas claras y se dio cuerpo opaco a la barra. La captura de Perfil se adelantaba a la transición. Cada captura de navegación espera ahora un control propio de su pantalla. La sala local recibió etiquetas en español y un recorrido de reproducción ampliado. [Cambios](https://github.com/AndrehhX/Kaze/commit/60a557b) |
| Candidata 0.6.0-rc.2 | Compilación y firma aprobadas. El recorrido completo pasó en el emulador, incluidos el arranque en frío, la búsqueda de ajustes, el sorteo y los controles de reproducción y avance de la sala local con contenido de prueba. [Ejecución y capturas](https://github.com/AndrehhX/Kaze/actions/runs/50249069615) |

Las capturas finales muestran el paso de Inicio al catálogo sobre el mismo fondo, los cinco destinos legibles en la barra, el perfil de invitado con sus opciones disponibles y la tarjeta de actualización en estado «Al día». En la sala local se vio un fotograma de *Tears of Steel* a los 30 segundos con el control de pausa visible.

La navegación de prueba se hizo como invitado. No se usaron cuentas de usuarios reales. Quedan por validar en un teléfono físico la identidad con cuenta y sus favoritos, los flujos de sesión, la reproducción de un episodio autorizado en el reproductor independiente, la rotación durante esa reproducción y el aviso con una versión global posterior a la candidata. La sala local solo cubre su propia interfaz. Los resultados del emulador con renderizado por software sirven para inspeccionar composición y continuidad. La fluidez, el consumo de batería y los gestos del teléfono requieren una prueba física.

La captura de la sala local aún muestra en inglés dos mensajes heredados de la demo. Los títulos y las sinopsis del catálogo conservan el idioma recibido de AniList.

La candidata final registró 8 minutos 26 segundos en compilación y 8 minutos 57 segundos en el emulador. El workflow tiene límites de 24 y 18 minutos, caché de Gradle y artefactos de 7 días para la APK y 4 días para capturas. La investigación tiene un límite de 10 minutos. Los jobs de este repositorio público usan runners estándar. [Condiciones de GitHub Actions](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)

La candidata es Android `release`, `com.kaze.mobile`, `0.6.0-rc.2` y código `16`, con Android 8.0 como mínimo y API 35 como objetivo. El código 16 permite instalarla sobre la versión global y sobre la primera candidata. Se instala abriendo la APK en Android y aceptando, si el sistema lo pide, la instalación desde el gestor de archivos. Su certificado coincide con el de 0.5.9.

La copia del escritorio mide 4 068 358 bytes. SHA-256 `75ec7175e525d0645d3194de49ca66b4d00f6dc6e3a17b3abbc5ac1a87c3af8d`. [Compilación y pruebas de la candidata](https://github.com/AndrehhX/Kaze/actions/runs/50249069615)
