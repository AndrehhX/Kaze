# Ideas de crecimiento (investigación pendiente)

> Guardado el 21/12/2026 a partir de lo que pide la gente en Reddit, foros y guías de
> sitios de anime (AnimeFLV, JKanime, AniWatch, AniKai, Crunchyroll…).
> **Estado: pendiente.** Nada de esto está implementado salvo lo marcado como ✅.

## Lo que la gente pide (y KAZE ya tiene)

| Lo que piden los usuarios | KAZE |
| --- | --- |
| Sin anuncios intrusivos / popups | Parcial (solo un banner propio) |
| App móvil dedicada | ✅ APK propia |
| Subtítulos y doblaje (sub / latino) | ✅ |
| Continuar viendo / historial sincronizado | ✅ (con cuenta) |
| Notificaciones de episodios nuevos | ✅ |
| Biblioteca, listas y progreso | ✅ (AniList) |
| Salas para ver en grupo | ✅ watch parties |
| Comentarios, reseñas, debates | ✅ |
| Descargas offline | ✅ en la APK |
| Mapa anime → manga (qué capítulo sigue) | ✅ puente en la ficha |

## Huecos frente a la competencia (pendientes)

1. **Sincronización con MyAnimeList (MAL)** — muchísima gente usa MAL, no AniList.
   Opciones: OAuth de MAL + sync de lista, o al menos import de XML de export.
2. **Exportar / importar tu lista** (backup cuando un sitio muere: "¿cómo paso mi
   historial a otro sitio?").
3. **Saltar opening/ending automático** — hoy hay marcas (AniSkip) por episodio.
4. **Selector de calidad de vídeo** en la web (queja típica de Crunchyroll).
5. **Subtítulos en varios idiomas / captions reales**.
6. **Chromecast / TV** para ver en pantalla grande.
7. **Catálogo clásico amplio** ("la biblioteca es lo que peor duele cuando
   desaparece un sitio").
8. **Descargas con mejor flujo** ("todos lo hacen mal, saltos entre redirects").

## Recomendación por impacto vs esfuerzo

1. **MAL** (sync o import) → atrae al público que hoy no puede usar KAZE.
2. **Export/import de lista** → confianza: tu historial no se pierde.
3. **Chromecast en la web** → mucha gente ve anime en TV.
4. **Selector de calidad** en el reproductor web.

## Notas de viabilidad (a investigar cuando se retome)

- MAL: API oficial v2 con OAuth2; el token va al servidor (como el de AniList).
  Revisar límites (MAL limita por cliente/usuario) y mapeo de estados.
- Export/import: AniList y MAL exportan XML/JSON; la app ya tiene librería local
  (Room), así que un importador cabría como pantalla nueva en Ajustes → Bibliotecas.
- Chromecast: el estándar es Cast SDK (Google) en la web; requiere HTTPS y un
  Cast app id propio (se pide en el Cast Developer Console).
- Calidad: el reproductor web usa hls.js, que ya expone niveles de calidad
  (`hls.levels`); sería un menú pequeño sobre la UI del player.
