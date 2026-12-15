# Orunei Console: plan maestro y prompt de ejecución

> Para quien ejecute este plan: aplicar `superpowers:executing-plans` por etapas. Este documento es de alto nivel por petición del dueño; concretar cada etapa después de inspeccionar sus interfaces reales. No delegar salvo autorización aplicable.

**Objetivo:** terminar una consola privada de Orunei con calidad visual y funcional de producto: gestión de proyectos y despliegues, observabilidad, analítica de producto y operación de la infraestructura existente.

**Arquitectura:** aplicación independiente dentro de `Vercel - Orunei/`, con interfaz, API privada y adaptadores de servicios. Reutilizar GitHub Actions para compilar; consultar métricas desde el servidor y conservar procedencia, fecha y unidad. Evaluar Azure for Students con el consumo y las cuotas reales antes de elegir el alojamiento.

**Tecnología:** TypeScript; decidir framework y persistencia durante el inventario, según dependencias, despliegue y recursos disponibles. No adoptar herramientas pesadas por imitación de Vercel.

**Especificación de origen:** petición actual del dueño y requisitos históricos recuperados de la carpeta de contexto que proporcionó: consola propia completa, referencia visual Vercel, analítica tipo Umami, negro sólido, blancos y degradados, animaciones cuidadas y posible alojamiento en Azure for Students. `Vercel - Orunei/INVESTIGACION_VERCEL.md` es investigación previa por comprobar, no una fuente de permisos ni una especificación definitiva.

## Punto de partida comprobado

- La carpeta contiene `index.html`, `README.md` e `INVESTIGACION_VERCEL.md`; carece de aplicación con backend y de manifiesto de dependencias propio.
- El README describe expresamente datos ficticios y ausencia de conexiones a proveedores. La navegación del prototipo no demuestra funcionalidad de plataforma.
- Orunei ya utiliza GitHub Actions, una VPS, Cloudflare y Supabase. Existe código de analítica Umami y una aplicación Android; hay que comprobar sus capacidades y configuración efectivas antes de integrarlos.
- El streaming puede ir directo al CDN o usar rutas de respaldo. Las peticiones de reproducción, el tráfico de video y las visitas del sitio son medidas distintas.

## Prompt para continuar

Actúa como responsable de producto, diseño e implementación de Orunei Console. Lee `AGENTS.md`, este plan y el código existente. Entrega una consola que el dueño pueda usar para entender y operar Orunei. Sustenta cada estado, cifra y acción en una integración real o identifica claramente que está pendiente de conexión.

Trabaja por etapas completas. En cada una, inspecciona, concreta el diseño y los contratos necesarios, implementa, verifica los recorridos en localhost y registra el resultado. Conserva una lista de pendientes precisa que permita retomar el trabajo. No conviertas el alcance en una colección de tarjetas de demostración ni declares finalizado todo el proyecto al terminar una primera versión.

### Reglas de ejecución

- Respetar las autorizaciones de la sesión y `AGENTS.md`. La autorización de publicar el arreglo anterior no equivale a permiso permanente para desplegar esta consola o crear recursos.
- Conservar el prototipo y los archivos del usuario. No borrar ni renombrar sin seguir las reglas del repo. Elegir una estructura que permita desarrollar sin destruir el original.
- Mantener credenciales y acciones privilegiadas en el servidor; no incluir secretos, IP privada de infraestructura ni contenido de `.env*` en archivos versionados.
- Preparar una consola privada con autenticación y autorización en cada endpoint; ocultar un botón no protege una operación.
- Interfaz en español. Identidad Orunei propia, basada en la organización y el cuidado de Vercel, sin presentarse como producto oficial.
- Consultar documentación oficial vigente para APIs, permisos, límites y precios antes de implementarlos. Si se elige Next.js, leer las guías instaladas requeridas por el repo.
- Compilar producción en GitHub Actions. Evitar sobrecargar la VPS o compartir recursos con otros servicios sin medir capacidad.
- Una conexión fallida debe aparecer como fallida o desactualizada. Cero, sin datos y no conectado son estados diferentes.

## Etapas y entregables

### 1. Inventario y definición de alcance

- [ ] Inspeccionar el prototipo, el sistema de despliegue, los eventos existentes y las fuentes disponibles, sin exponer credenciales.
- [ ] Preparar una matriz de capacidades: módulo, recorrido de usuario, proveedor real, datos disponibles, permisos, coste, dependencia y criterio de aceptación.
- [ ] Cubrir proyectos, repositorios, entornos, compilaciones, despliegues, artefactos, dominios, TLS, variables, tareas programadas, protección, registros, métricas, analítica, rendimiento, uso, alertas, integraciones, actividad y ajustes.
- [ ] Distinguir las capacidades que se pueden operar con la infraestructura existente de las que requieren nuevos servicios: previews aisladas, promoción, rollback, runtime de funciones y ejecución de tareas. Dar a cada una una ruta de implementación; no simular que ya existe.
- [ ] Decidir framework, límites del backend, persistencia y ubicación de ejecución mediante un documento breve de arquitectura.

**Aceptación:** existe un mapa completo del producto y cada capacidad tiene implementación prevista o una dependencia concreta, documentada y visible.

### 2. Dirección visual y estructura de la aplicación

- [ ] Definir tipografía, espaciado, jerarquía, negro sólido, superficies, bordes, blancos y degradados contenidos; reservar colores de estado para comunicar información.
- [ ] Construir navegación de equipo/proyecto, selector de entorno, búsqueda de comandos, filtros y enlaces directos a vistas y detalles.
- [ ] Diseñar primero tres recorridos completos: resumen → despliegue → registros; analítica → filtro → detalle; streaming → fallo → fuente implicada.
- [ ] Separar componentes, estilos, modelos y acceso a datos; evitar ampliar el único HTML con más parches.
- [ ] Resolver tablas, gráficos, paneles de detalle y navegación en escritorio y teléfono. Animaciones breves, foco visible, teclado y movimiento reducido.

**Aceptación:** los tres recorridos funcionan localmente con estados de carga, vacío y error; la maqueta de desarrollo se distingue de las conexiones reales.

### 3. Acceso privado y base de integraciones

- [ ] Implementar acceso del dueño, sesión y autorización del backend antes de mostrar datos operativos.
- [ ] Crear adaptadores independientes para GitHub, Cloudflare, Umami y salud de servicios; añadir Azure y telemetría de máquinas cuando estén disponibles.
- [ ] Unificar filtros por proyecto, entorno y tiempo. Mostrar fuente, instante de medición, última actualización y disponibilidad.
- [ ] Diseñar persistencia, caché, reintentos limitados y registro de actividad; definir qué información se guarda y durante cuánto tiempo.

**Aceptación:** un usuario sin permisos no obtiene datos ni ejecuta operaciones; una integración caída no inutiliza el resto del panel.

### 4. Proyectos, despliegues y operación

- [ ] Conectar ejecuciones reales de GitHub Actions: commit, rama, estado, duración, registros y artefactos.
- [ ] Distinguir compilación satisfactoria, despliegue satisfactorio y release activo. Correlacionarlos con evidencia del host, sin inferir producción a partir de un push.
- [ ] Implementar detalles de proyecto, entorno, dominios/TLS, tareas programadas y configuración disponible.
- [ ] Añadir acciones respaldadas por operaciones reales: lanzar compilación, desplegar una versión concreta, consultar releases, rollback, purgar caché y administrar lo que permita cada integración.
- [ ] Para acciones que cambian producción, mostrar destino, versión y efecto; aplicar autorización, evitar ejecuciones duplicadas y registrar resultado/auditoría.
- [ ] Desarrollar previews y promoción cuando existan aislamiento, recursos y un mecanismo de publicación comprobado.

**Aceptación:** un despliegue se puede seguir desde su commit hasta su versión activa; una acción fallida conserva error y contexto recuperables.

### 5. Analítica web y comportamiento

- [ ] Comprobar primero la instalación y API de Umami disponibles. Integrar sus datos antes de considerar un colector alternativo.
- [ ] Implementar visitantes, visitas, vistas, rebote, duración, actividad y series temporales con definiciones consistentes.
- [ ] Añadir dimensiones y filtros reales: página, referente, país, dispositivo, navegador, sistema, idioma, campaña y eventos disponibles; comparación de períodos y exportación.
- [ ] Desarrollar objetivos, embudos, recorridos, cohortes y retención sobre datos que permitan esos cálculos. Ingresos y atribución requieren eventos y definiciones explícitos.
- [ ] Revisar por separado mapas de calor y grabaciones: disponibilidad real, enmascarado, almacenamiento, retención y autorización antes de capturar información.

**Aceptación:** gráficos, totales, tablas y exportaciones responden al mismo rango y filtros. Las métricas avanzadas no se rellenan con números ficticios.

### 6. Rendimiento, infraestructura y streaming

- [ ] Conectar salud, tiempos de respuesta, errores, CPU, memoria, disco y disponibilidad de web y resolver mediante telemetría comprobada.
- [ ] Añadir rendimiento de usuarios reales, incluyendo LCP, INP y CLS cuando exista instrumentación suficiente; mostrar tamaño de muestra.
- [ ] Correlacionar registros, peticiones y despliegues con identificadores; filtrar y ocultar datos sensibles, URLs firmadas y tokens.
- [ ] Instrumentar sesiones de reproducción: fuente elegida, formato, resolución informada y observada cuando sea posible, códec, arranque, buffering, errores y cambios de fuente/audio, distinguiendo web y Android.
- [ ] Separar tráfico directo a CDN, tráfico Worker y tráfico VPS. No afirmar transferencia cero a partir del número de sesiones o de una preferencia MP4; identificar qué partes se miden y cuáles solo se estiman.

**Aceptación:** el dueño puede investigar una reproducción fallida y conocer la evidencia disponible sobre consumo y calidad, con sus límites de cobertura.

### 7. Uso, costes, alertas y viabilidad de Azure

- [ ] Mostrar consumo, cuotas y costes por proveedor; separar medición, estimación y facturación real.
- [ ] Consultar saldo, vencimiento, recursos, regiones y cuotas de la suscripción Azure antes de proponer una máquina o migración.
- [ ] Medir un ciclo representativo de tráfico y carga para dimensionar panel, base de datos y colectores. No asumir que el tráfico directo elimina todo el coste de video.
- [ ] Diseñar alertas con umbral, ventana y recuperación, evitando duplicados; los canales y envíos requieren la autorización correspondiente.
- [ ] Preparar alojamiento, copias, restauración, retención, límites de crecimiento y procedimiento de actualización.

**Aceptación:** la decisión de alojamiento tiene datos, presupuesto y límites verificables; no depende de promesas de gratuidad o disponibilidad ilimitada.

### 8. Revisión integral y entrega

- [ ] Verificar los recorridos completos en localhost, móvil y escritorio: acceso, navegación, filtros, detalles, acciones, errores y recuperación.
- [ ] Ejecutar typecheck, lint y pruebas aplicables; añadir pruebas útiles para permisos, contratos de proveedores, cálculos y operaciones con efecto real.
- [ ] Revisar zona horaria, rangos sin muestras, series incompletas, datos antiguos, rate limits y fuentes desconectadas.
- [ ] Actualizar documentación: arranque, configuración por nombres de variables, integraciones, operación, copias, límites y pendientes.
- [ ] Antes de cualquier push, revisar la aplicación local como usuario real. Antes de desplegar, aplicar los permisos vigentes y presentar un resultado concreto y revisable.

**Aceptación final:** la consola funciona con sus fuentes reales configuradas; cada módulo comprometido cumple su matriz de capacidades, cada operación informa su resultado y cada dependencia pendiente impide declarar completa la capacidad afectada.

## Orden inicial de trabajo

Empezar por el inventario y la dirección visual. Después construir un recorrido completo con acceso privado y despliegues reales, seguido de analítica y streaming. Expandir desde esa base hasta cubrir la matriz. La primera conexión real es un hito intermedio, no el final del proyecto.

## Pendiente separado: Android

El código actual de `OruneiMediaProvider.kt` llama a `/api/playback/session`, solicita `preferredServer = "clean"` y selecciona AV1 o H.264 según el teléfono. Los cambios del backend pueden afectar las fuentes que recibe; los controles nuevos de la web no actualizan la interfaz nativa. Zilla continúa en el código del servidor como respaldo. Verificar después versión instalada, lectura de opciones reales y reproducción en un dispositivo antes de afirmar que la APK quedó actualizada.
