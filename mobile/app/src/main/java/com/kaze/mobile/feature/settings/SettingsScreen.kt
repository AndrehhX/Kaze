package com.kaze.mobile.feature.settings

import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.activity.ComponentActivity
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.filled.ViewList
import androidx.compose.material.icons.filled.AccountCircle
import androidx.compose.material.icons.filled.CleaningServices
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.EmojiEvents
import androidx.compose.material.icons.filled.GridView
import androidx.compose.material.icons.filled.Insights
import androidx.compose.material.icons.filled.Link
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Palette
import androidx.compose.material.icons.filled.PlayCircle
import androidx.compose.material.icons.filled.PrivacyTip
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material3.Icon
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.kaze.mobile.BuildConfig
import com.kaze.mobile.core.designsystem.components.KazeButton
import com.kaze.mobile.core.designsystem.components.KazeButtonKind
import com.kaze.mobile.core.designsystem.components.KazeIconButton
import com.kaze.mobile.core.designsystem.components.KazeMascot
import com.kaze.mobile.core.designsystem.components.KazeTopBar
import com.kaze.mobile.core.designsystem.components.KazeWindMark
import com.kaze.mobile.core.designsystem.components.MascotPose
import com.kaze.mobile.core.designsystem.components.kazeAmbientLight
import com.kaze.mobile.core.designsystem.components.kazeAtmosphere
import com.kaze.mobile.core.designsystem.components.kazeGlass
import com.kaze.mobile.core.designsystem.haptics.KazeHapticCue
import com.kaze.mobile.core.designsystem.haptics.LocalKazeHaptics
import com.kaze.mobile.core.designsystem.motion.pressScale
import com.kaze.mobile.core.designsystem.motion.staggeredReveal
import com.kaze.mobile.core.designsystem.theme.Kaze
import com.kaze.mobile.core.designsystem.theme.LocalAmbientEffects
import com.kaze.mobile.feature.update.UpdateViewModel
import com.kaze.mobile.notifications.NotificationAccessCard
import kotlinx.coroutines.delay
import java.text.Normalizer
import java.util.Locale
import kotlin.math.abs

/**
 * Ajustes ordenados en tarjetas por tema con vista cuadrícula/lista, búsqueda directa
 * por ajuste y resaltado animado de la opción seleccionada.
 */
@Composable
fun SettingsScreen(
    onBack: () -> Unit,
    onAppearance: () -> Unit,
    onPrivacy: (() -> Unit)?,
    onConnected: (() -> Unit)?,
    onAccount: (() -> Unit)?,
    vm: SettingsViewModel = hiltViewModel(),
) {
    val p by vm.state.collectAsStateWithLifecycle()
    val prefs = p ?: return
    val c = Kaze.colors
    val haptics = LocalKazeHaptics.current
    var cacheCleared by remember { mutableStateOf(false) }

    var sectionName by rememberSaveable { mutableStateOf<String?>(null) }
    var search by rememberSaveable { mutableStateOf("") }
    var highlightedKey by remember { mutableStateOf<String?>(null) }
    val selected = sectionName?.let(SettingsSection::valueOf)

    LaunchedEffect(highlightedKey) {
        if (highlightedKey != null) {
            delay(1600)
            highlightedKey = null
        }
    }

    val back = {
        when {
            selected != null -> sectionName = null
            search.isNotEmpty() -> search = ""
            else -> onBack()
        }
    }
    BackHandler(enabled = selected != null || search.isNotEmpty(), onBack = back)
    Column(Modifier.fillMaxSize().kazeAtmosphere(c.secondary, focus = 0.98f)) {
        KazeTopBar(selected?.title ?: "Ajustes", back)
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            verticalArrangement = Arrangement.spacedBy(20.dp),
            contentPadding = PaddingValues(top = if (selected == null) 0.dp else 16.dp, bottom = 64.dp),
        ) {
            if (selected == null) item(key = "dashboard") {
                SettingsDashboard(
                    theme = prefs.effectiveTheme(androidx.compose.foundation.isSystemInDarkTheme()).label,
                    search = search,
                    gridView = prefs.settingsGridView,
                    onToggleGridView = { grid ->
                        haptics.play(KazeHapticCue.TICK)
                        vm.setSettingsGridView(grid)
                    },
                    onSearch = { search = it },
                    onAppearance = onAppearance,
                    onSection = { sectionName = it.name },
                    onJumpToEntry = { entry ->
                        if (entry.section == null) {
                            onAppearance()
                        } else {
                            sectionName = entry.section.name
                            highlightedKey = entry.key
                        }
                    },
                )
            }

            if (selected == SettingsSection.Account) item(key = SettingsSection.Account.name) {
                SettingsGroup {
                    onAccount?.let { NavItem(Icons.Filled.AccountCircle, "Cuenta", "Sesión, contraseña y seguridad", it, highlighted = highlightedKey == "account") }
                    onConnected?.let { NavItem(Icons.Filled.Link, "Cuentas vinculadas", "AniList", it, highlighted = highlightedKey == "linked") }
                    onPrivacy?.let { NavItem(Icons.Filled.PrivacyTip, "Privacidad", "Quién ve tu perfil y actividad", it, highlighted = highlightedKey == "privacy") }
                }
            }

            if (selected == SettingsSection.Playback) item(key = SettingsSection.Playback.name) {
                SettingsGroup {
                    ChoiceItem(
                        "Audio preferido",
                        listOf("sub" to "Japonés", "latino" to "Latino", "ingles" to "Inglés"),
                        prefs.preferredAudio.ifBlank { "sub" },
                        vm::setPreferredAudio,
                        highlighted = highlightedKey == "preferred_audio",
                    )
                    ChoiceItem(
                        "Servidor preferido",
                        listOf("auto" to "Auto", "fast" to "HLS", "clean" to "MP4 Directo"),
                        prefs.preferredServer.ifBlank { "auto" },
                        vm::setPreferredServer,
                        highlighted = highlightedKey == "preferred_server",
                    )
                    ChoiceItem(
                        "Velocidad por defecto",
                        listOf(1f to "1×", 1.25f to "1.25×", 1.5f to "1.5×", 2f to "2×"),
                        listOf(1f, 1.25f, 1.5f, 2f).minBy { abs(it - prefs.playbackSpeed) },
                        vm::setPlaybackSpeed,
                        highlighted = highlightedKey == "playback_speed",
                    )
                    ChoiceItem(
                        "Ajuste de pantalla",
                        listOf("FIT" to "Ajustar", "FILL" to "Llenar", "ZOOM" to "Zoom"),
                        prefs.playerFitMode.ifBlank { "FIT" },
                        vm::setPlayerFitMode,
                        highlighted = highlightedKey == "player_fit",
                    )
                    SwitchItem("Siguiente episodio automático", "Con una cuenta atrás que puedes cancelar", prefs.autoNext, vm::setAutoNext, highlighted = highlightedKey == "auto_next")
                    SwitchItem("Saltar intro solo", "Cuando el episodio tiene marcas de intro", prefs.skipIntroAutomatically, vm::setSkipIntro, highlighted = highlightedKey == "skip_intro")
                    SwitchItem("Modo cine", "Luz de colores alrededor del video", prefs.ambientMode, vm::setAmbientMode, highlighted = highlightedKey == "ambient_mode")
                    if (prefs.ambientMode) ChoiceItem(
                        "Intensidad del modo cine", listOf(0.3f to "Suave", 0.6f to "Media", 0.9f to "Fuerte"),
                        listOf(0.3f, 0.6f, 0.9f).minBy { abs(it - prefs.ambientIntensity) }, vm::setAmbientIntensity,
                        highlighted = highlightedKey == "ambient_intensity",
                    )
                    SwitchItem("Subtítulos activados", "Mostrar subtítulos al abrir un episodio", prefs.subtitlesEnabled, vm::setSubtitlesEnabled, highlighted = highlightedKey == "subtitles_enabled")
                    ChoiceItem(
                        "Tamaño de subtítulos", listOf(0.8f to "Chico", 1f to "Normal", 1.3f to "Grande", 1.6f to "Enorme"),
                        listOf(0.8f, 1f, 1.3f, 1.6f).minBy { abs(it - prefs.subtitleScale) }, vm::setSubtitleScale,
                        highlighted = highlightedKey == "subtitle_scale",
                    )
                    SwitchItem("Fondo oscuro en subtítulos", "Se leen mejor en escenas claras", prefs.subtitleBackground, vm::setSubtitleBackground, highlighted = highlightedKey == "subtitle_bg")
                }
            }

            if (selected == SettingsSection.Downloads) item(key = SettingsSection.Downloads.name) {
                SettingsGroup {
                    SwitchItem("Solo con Wi-Fi", "No gasta tus datos móviles", prefs.downloadWifiOnly, vm::setDownloadWifiOnly, highlighted = highlightedKey == "wifi_only")
                    ChoiceItem("Calidad de descarga", listOf(480 to "480p", 720 to "720p", 1080 to "1080p"), prefs.downloadQuality, vm::setDownloadQuality, highlighted = highlightedKey == "dl_quality")
                    SwitchItem("Descarga inteligente", "Al terminar un episodio descargado, baja el siguiente y borra el que ya viste", prefs.smartDownloads, vm::setSmartDownloads, highlighted = highlightedKey == "smart_dl")
                }
            }

            if (selected == SettingsSection.Notifications) item(key = SettingsSection.Notifications.name) {
                SettingsGroup {
                    NotificationAccessCard(Modifier.padding(10.dp), showTest = true)
                    SwitchItem("Episodios nuevos", "Cuando sale un capítulo de lo que vas al día", prefs.notifyEpisodes, vm::setNotifyEpisodes, highlighted = highlightedKey == "notify_episodes")
                    SwitchItem("Amigos y respuestas", "Solicitudes, respuestas y reacciones", prefs.notifySocial, vm::setNotifySocial, highlighted = highlightedKey == "notify_social")
                    SwitchItem("Invitaciones a salas", "Cuando te invitan a ver juntos", prefs.notifyParties, vm::setNotifyParties, highlighted = highlightedKey == "notify_parties")
                }
            }

            if (selected == SettingsSection.More) item(key = SettingsSection.More.name) {
                SettingsGroup {
                    SwitchItem("Logros", "Metas opcionales según lo que ves. Sin rachas ni presión.", prefs.gamificationEnabled, vm::setGamification, icon = Icons.Filled.EmojiEvents, highlighted = highlightedKey == "gamification")
                    SwitchItem("Estadísticas anónimas", "Nos ayuda a saber qué se ve más para mejorar KAZE. Sin datos personales.", prefs.analyticsEnabled, vm::setAnalytics, icon = Icons.Filled.Insights, highlighted = highlightedKey == "analytics")
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .background(if (highlightedKey == "cache") c.primary.copy(alpha = 0.14f) else Color.Transparent)
                            .clickable(enabled = !cacheCleared, role = Role.Button) {
                                haptics.play(KazeHapticCue.CONFIRM)
                                vm.clearCache { cacheCleared = true }
                            }
                            .padding(horizontal = 16.dp, vertical = 14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(Icons.Filled.CleaningServices, null, tint = c.primary, modifier = Modifier.size(20.dp))
                        Spacer(Modifier.width(14.dp))
                        Column(Modifier.weight(1f)) {
                            Text("Limpiar caché del catálogo", style = Kaze.type.body, color = c.text)
                            Text(if (cacheCleared) "Listo, se volverá a cargar" else "Si algo se ve desactualizado", style = Kaze.type.bodySmall, color = c.textMuted)
                        }
                    }
                }
            }

            if (selected == null && search.isBlank()) {
                item(key = "switcher") {
                    SettingsViewSwitcher(
                        gridView = prefs.settingsGridView,
                        onChange = { grid ->
                            haptics.play(KazeHapticCue.TICK)
                            vm.setSettingsGridView(grid)
                        },
                    )
                }
            }

            if (selected == null && matchesSetting(search, "KAZE versión actualización descargar información AniList")) {
                item(key = "version") { SettingsVersion() }
            }
        }
    }
}

private enum class SettingsSection(val title: String, val icon: ImageVector, val keywords: String) {
    Playback("Reproducción", Icons.Filled.PlayCircle, "episodio saltar intro subtítulos modo cine audio servidor velocidad pantalla"),
    Account("Tu cuenta", Icons.Filled.AccountCircle, "sesión contraseña privacidad perfil AniList cuentas vinculadas"),
    Downloads("Descargas", Icons.Filled.Download, "wifi datos almacenar almacenamiento offline"),
    Notifications("Notificaciones", Icons.Filled.Notifications, "avisos estreno amigos alertas permisos"),
    More("Más opciones", Icons.Filled.Tune, "logros estadísticas caché limpiar anónimas"),
}

private data class SettingSearchEntry(
    val key: String,
    val title: String,
    val subtitle: String,
    val section: SettingsSection?,
    val sectionLabel: String,
    val keywords: String,
)

private val searchableSettings = listOf(
    SettingSearchEntry("theme", "Tema y colores", "Elige entre los 4 temas de KAZE", null, "Apariencia", "tema colores sakura midnight cyber zen oscuro claro"),
    SettingSearchEntry("haptics", "Respuesta háptica", "Vibración sutil en botones y controles", null, "Apariencia", "haptica vibracion tactil toque"),
    SettingSearchEntry("preferred_audio", "Audio preferido", "Japonés, Latino o Inglés", SettingsSection.Playback, "Reproducción", "audio idioma doblaje latino japones ingles"),
    SettingSearchEntry("preferred_server", "Servidor preferido", "Auto, HLS o MP4 directo", SettingsSection.Playback, "Reproducción", "servidor fuente stream hls mp4 directo rapido limpio"),
    SettingSearchEntry("playback_speed", "Velocidad por defecto", "1×, 1.25×, 1.5× o 2×", SettingsSection.Playback, "Reproducción", "velocidad reproduccion rapido"),
    SettingSearchEntry("player_fit", "Ajuste de pantalla", "Ajustar, llenar o zoom", SettingsSection.Playback, "Reproducción", "ajuste pantalla zoom llenar recortar"),
    SettingSearchEntry("auto_next", "Siguiente episodio automático", "Cuenta atrás antes de pasar al siguiente", SettingsSection.Playback, "Reproducción", "siguiente episodio auto"),
    SettingSearchEntry("skip_intro", "Saltar intro solo", "Usa marcas de opening cuando existen", SettingsSection.Playback, "Reproducción", "saltar intro opening op"),
    SettingSearchEntry("ambient_mode", "Modo cine", "Luz de colores alrededor del video", SettingsSection.Playback, "Reproducción", "modo cine ambiente luz"),
    SettingSearchEntry("subtitles_enabled", "Subtítulos activados", "Mostrar subtítulos al abrir un episodio", SettingsSection.Playback, "Reproducción", "subtitulos sub activar ocultar"),
    SettingSearchEntry("subtitle_scale", "Tamaño de subtítulos", "Chico, normal, grande o enorme", SettingsSection.Playback, "Reproducción", "subtitulos tamano letra fuente"),
    SettingSearchEntry("subtitle_bg", "Fondo oscuro en subtítulos", "Mejora la lectura en escenas claras", SettingsSection.Playback, "Reproducción", "subtitulos fondo negro contraste"),
    SettingSearchEntry("account", "Cuenta", "Sesión, contraseña y seguridad", SettingsSection.Account, "Tu cuenta", "cuenta sesion contrasena seguridad"),
    SettingSearchEntry("linked", "Cuentas vinculadas", "AniList", SettingsSection.Account, "Tu cuenta", "vinculadas anilist sincronizar"),
    SettingSearchEntry("privacy", "Privacidad", "Quién ve tu perfil y actividad", SettingsSection.Account, "Tu cuenta", "privacidad perfil actividad amigos"),
    SettingSearchEntry("wifi_only", "Solo con Wi-Fi", "No gasta tus datos móviles", SettingsSection.Downloads, "Descargas", "wifi datos moviles descarga"),
    SettingSearchEntry("dl_quality", "Calidad de descarga", "480p, 720p o 1080p", SettingsSection.Downloads, "Descargas", "calidad descarga resolucion 720 1080"),
    SettingSearchEntry("smart_dl", "Descarga inteligente", "Baja el siguiente episodio al terminar", SettingsSection.Downloads, "Descargas", "descarga inteligente automatico"),
    SettingSearchEntry("notify_episodes", "Episodios nuevos", "Avisos de capítulos en emisión", SettingsSection.Notifications, "Notificaciones", "episodios nuevos estreno avisos"),
    SettingSearchEntry("notify_social", "Amigos y respuestas", "Solicitudes, respuestas y reacciones", SettingsSection.Notifications, "Notificaciones", "amigos respuestas reacciones avisos"),
    SettingSearchEntry("notify_parties", "Invitaciones a salas", "Cuando te invitan a ver juntos", SettingsSection.Notifications, "Notificaciones", "salas watch party invitaciones"),
    SettingSearchEntry("gamification", "Logros", "Metas opcionales según lo que ves", SettingsSection.More, "Más opciones", "logros metas progreso"),
    SettingSearchEntry("analytics", "Estadísticas anónimas", "Ayuda a mejorar KAZE sin datos personales", SettingsSection.More, "Más opciones", "estadisticas anonimas analitica"),
    SettingSearchEntry("cache", "Limpiar caché del catálogo", "Si algo se ve desactualizado", SettingsSection.More, "Más opciones", "cache limpiar catalogo memoria"),
)

private enum class SettingsArt { ORBIT, PULSE, STACK, SIGNAL, TRAIL }

private val settingsMarks = Regex("\\p{M}+")

private fun matchesSetting(query: String, text: String): Boolean {
    fun searchable(value: String) =
        Normalizer.normalize(value.lowercase(Locale.ROOT), Normalizer.Form.NFD).replace(settingsMarks, "")
    val target = searchable(text)
    val tokens = searchable(query).trim().split(' ').filter { it.isNotEmpty() }
    return tokens.isEmpty() || tokens.all { target.contains(it) }
}

@Composable
private fun SettingsDashboard(
    theme: String,
    search: String,
    gridView: Boolean,
    onToggleGridView: (Boolean) -> Unit,
    onSearch: (String) -> Unit,
    onAppearance: () -> Unit,
    onSection: (SettingsSection) -> Unit,
    onJumpToEntry: (SettingSearchEntry) -> Unit,
) {
    val c = Kaze.colors
    val haptics = LocalKazeHaptics.current
    val keyboard = LocalFocusManager.current
    var searchFocused by remember { mutableStateOf(false) }

    BoxWithConstraints(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 8.dp)) {
        val columns = if (gridView && maxWidth >= 312.dp && LocalDensity.current.fontScale <= 1.35f) 2 else 1
        val sections = SettingsSection.entries.filter { matchesSetting(search, "${it.title} ${it.keywords}") }
        val appearance = matchesSetting(search, "apariencia tema colores movimiento animaciones efectos haptica $theme")
        val directMatches = remember(search) {
            if (search.isBlank()) emptyList()
            else searchableSettings.filter { matchesSetting(search, "${it.title} ${it.subtitle} ${it.keywords} ${it.sectionLabel}") }
        }
        val searchBorder by animateColorAsState(
            targetValue = if (searchFocused) c.primary.copy(alpha = 0.72f) else c.text.copy(alpha = if (c.isLight) 0.12f else 0.10f),
            animationSpec = tween(180),
            label = "settingsSearchBorder",
        )
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 50.dp)
                    .clip(RoundedCornerShape(22.dp))
                    .background(c.surface)
                    .border(1.dp, searchBorder, RoundedCornerShape(22.dp))
                    .padding(start = 16.dp, end = if (search.isNotEmpty()) 4.dp else 16.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Filled.Search, null, tint = if (searchFocused) c.primary else c.textMuted, modifier = Modifier.size(20.dp))
                Spacer(Modifier.width(10.dp))
                Box(Modifier.weight(1f)) {
                    if (search.isEmpty()) Text("Buscar en ajustes", style = Kaze.type.body, color = c.textMuted)
                    BasicTextField(
                        value = search,
                        onValueChange = onSearch,
                        singleLine = true,
                        textStyle = Kaze.type.body.copy(color = c.text),
                        cursorBrush = SolidColor(c.primary),
                        modifier = Modifier
                            .fillMaxWidth()
                            .onFocusChanged { searchFocused = it.isFocused }
                            .semantics { contentDescription = "Buscar en ajustes" },
                    )
                }
                if (search.isNotEmpty()) {
                    KazeIconButton(Icons.Filled.Close, "Limpiar búsqueda", {
                        haptics.play(KazeHapticCue.TICK)
                        onSearch("")
                    }, tint = c.textMuted)
                }
            }

            val heroShape = RoundedCornerShape(26.dp)
            if (appearance) Row(
                Modifier.fillMaxWidth().heightIn(min = 132.dp).kazeGlass(heroShape, c.accent)
                    .kazeAmbientLight(c.accent, if (c.isLight) 0.13f else 0.29f, centerX = 0.90f, centerY = 0.48f)
                    .clickable(role = Role.Button) {
                        haptics.play(KazeHapticCue.TICK)
                        keyboard.clearFocus()
                        onAppearance()
                    }
                    .staggeredReveal(0).padding(start = 16.dp, end = 6.dp, top = 8.dp, bottom = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f).padding(end = 4.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Icon(Icons.Filled.Palette, null, tint = c.primary, modifier = Modifier.size(20.dp))
                    Text("Apariencia", style = Kaze.type.headline, color = c.text)
                    Text(theme, style = Kaze.type.label, color = c.textMuted)
                }
                KazeMascot(size = if (columns == 2) 118.dp else 76.dp, pose = MascotPose.Cheer)
            }

            if (gridView) {
                sections.chunked(columns).forEach { row ->
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        row.forEach { section ->
                            val tint = sectionTint(section)
                            val art = sectionArt(section)
                            val hasPrimary = row.size == 2 && SettingsSection.Playback in row
                            val weight = if (hasPrimary && section == SettingsSection.Playback) 1.28f else 1f
                            SettingsTile(
                                section.title, section.icon, tint, art,
                                onClick = {
                                    haptics.play(KazeHapticCue.TICK)
                                    keyboard.clearFocus()
                                    onSection(section)
                                },
                                modifier = Modifier.weight(weight).staggeredReveal(section.ordinal + 1),
                                prominent = hasPrimary,
                            )
                        }
                    }
                }
            } else if (sections.isNotEmpty()) {
                Column(Modifier.fillMaxWidth().kazeGlass(Kaze.style.cardShape, c.secondary)) {
                    sections.forEachIndexed { idx, section ->
                        if (idx > 0) Divider()
                        NavItem(section.icon, section.title, null, {
                            keyboard.clearFocus()
                            onSection(section)
                        })
                    }
                }
            }

            if (search.isNotBlank() && directMatches.isNotEmpty()) {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(top = 4.dp)) {
                    Text("Opciones encontradas", style = Kaze.type.overline, color = c.textMuted, modifier = Modifier.padding(horizontal = 4.dp))
                    Column(Modifier.fillMaxWidth().kazeGlass(Kaze.style.cardShape, c.primary)) {
                        directMatches.forEachIndexed { idx, entry ->
                            if (idx > 0) Divider()
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .clickable(role = Role.Button) {
                                        haptics.play(KazeHapticCue.TICK)
                                        keyboard.clearFocus()
                                        onJumpToEntry(entry)
                                    }
                                    .padding(horizontal = 16.dp, vertical = 12.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                    Text(entry.title, style = Kaze.type.body, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    Text("${entry.sectionLabel} · ${entry.subtitle}", style = Kaze.type.bodySmall, color = c.textMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                                Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = c.textMuted)
                            }
                        }
                    }
                }
            }

            if (!appearance && sections.isEmpty() && directMatches.isEmpty() && !matchesSetting(search, "KAZE versión actualización descargar información AniList")) {
                Text("No hay ajustes que coincidan.", color = c.textMuted, style = Kaze.type.body)
            }
        }
    }
}

@Composable
private fun SettingsViewSwitcher(gridView: Boolean, onChange: (Boolean) -> Unit) {
    val c = Kaze.colors
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 18.dp),
        horizontalArrangement = Arrangement.Center,
    ) {
        Row(
            Modifier
                .clip(RoundedCornerShape(50))
                .background(c.surface)
                .border(1.dp, c.text.copy(alpha = if (c.isLight) 0.10f else 0.08f), RoundedCornerShape(50))
                .padding(3.dp),
            horizontalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            listOf(
                Triple(true, "Cuadrícula", Icons.Filled.GridView),
                Triple(false, "Lista", Icons.AutoMirrored.Filled.ViewList),
            ).forEach { (isGrid, label, icon) ->
                val selected = gridView == isGrid
                Row(
                    Modifier
                        .clip(RoundedCornerShape(50))
                        .background(if (selected) c.primary.copy(alpha = if (c.isLight) 0.18f else 0.22f) else Color.Transparent)
                        .clickable(role = Role.RadioButton) { onChange(isGrid) }
                        .padding(horizontal = 14.dp, vertical = 7.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Icon(icon, null, tint = if (selected) c.primary else c.textMuted, modifier = Modifier.size(16.dp))
                    Text(label, style = Kaze.type.label, color = if (selected) c.text else c.textMuted)
                }
            }
        }
    }
}

@Composable
private fun sectionTint(section: SettingsSection): Color {
    val c = Kaze.colors
    return when (section) {
        SettingsSection.Account -> c.accent
        SettingsSection.Playback -> c.secondary
        SettingsSection.Downloads -> c.success
        SettingsSection.Notifications -> c.warning
        SettingsSection.More -> c.primary
    }
}

private fun sectionArt(section: SettingsSection): SettingsArt = when (section) {
    SettingsSection.Account -> SettingsArt.ORBIT
    SettingsSection.Playback -> SettingsArt.PULSE
    SettingsSection.Downloads -> SettingsArt.STACK
    SettingsSection.Notifications -> SettingsArt.SIGNAL
    SettingsSection.More -> SettingsArt.TRAIL
}

@Composable
private fun SettingsTile(
    title: String,
    icon: ImageVector,
    tint: Color,
    art: SettingsArt,
    onClick: () -> Unit,
    modifier: Modifier,
    prominent: Boolean,
) {
    val c = Kaze.colors
    val interaction = remember { MutableInteractionSource() }
    val shape = RoundedCornerShape(topStart = 22.dp, topEnd = 22.dp, bottomEnd = 22.dp, bottomStart = 12.dp)
    Box(
        modifier.heightIn(min = if (prominent) 124.dp else if (art == SettingsArt.TRAIL) 84.dp else 105.dp)
            .pressScale(interaction, 0.98f)
            .clip(shape)
            .background(Brush.linearGradient(listOf(lerp(c.surface, tint, 0.04f), lerp(c.surfaceHigh, tint, if (c.isLight) 0.10f else 0.17f))))
            .border(1.dp, tint.copy(alpha = if (c.isLight) 0.27f else 0.23f), shape)
            .clickable(interaction, androidx.compose.material3.ripple(), role = Role.Button, onClick = onClick),
    ) {
        SettingsIllustration(art, tint, Modifier.matchParentSize())
        Column(Modifier.align(Alignment.BottomStart).padding(14.dp), verticalArrangement = Arrangement.spacedBy(7.dp)) {
            Box(
                Modifier.size(30.dp).background(tint.copy(alpha = if (c.isLight) 0.16f else 0.10f), RoundedCornerShape(10.dp)),
                contentAlignment = Alignment.Center,
            ) {
                Icon(icon, null, tint = tint, modifier = Modifier.size(17.dp))
            }
            Text(title, style = Kaze.type.titleSmall, color = c.text)
        }
    }
}

@Composable
private fun SettingsIllustration(art: SettingsArt, tint: Color, modifier: Modifier) {
    val c = Kaze.colors
    Canvas(modifier) {
        val unit = size.height / 100f
        val origin = Offset(size.width * 0.82f, size.height * 0.41f)
        val ink = tint.copy(alpha = if (c.isLight) 0.21f else 0.39f)
        val reflection = c.text.copy(alpha = if (c.isLight) 0.10f else 0.13f)
        drawCircle(
            Brush.radialGradient(listOf(ink, Color.Transparent), center = origin, radius = (56f * unit).coerceAtLeast(1f)),
            radius = 56f * unit, center = origin,
        )
        when (art) {
            SettingsArt.TRAIL -> repeat(3) { index ->
                val slide = (index * 13 - 32) * unit
                drawLine(
                    Brush.linearGradient(listOf(Color.Transparent, ink, reflection), origin, origin + Offset(40f * unit, -38f * unit)),
                    origin + Offset(slide - 14f * unit, 49f * unit), origin + Offset(slide + 31f * unit, -40f * unit),
                    strokeWidth = (if (index % 2 == 0) 7f else 3f) * unit, cap = StrokeCap.Round,
                )
            }
            SettingsArt.ORBIT -> {
                repeat(4) { index ->
                    val radius = (17 + index * 10) * unit
                    drawCircle(if (index % 2 == 0) ink else reflection, radius, origin, style = Stroke(1.1f * unit))
                }
                drawCircle(ink, 7f * unit, origin + Offset(-22f * unit, -10f * unit))
                drawCircle(reflection, 4f * unit, origin + Offset(21f * unit, 15f * unit))
            }
            SettingsArt.SIGNAL -> {
                val source = origin + Offset(-13f * unit, 22f * unit)
                drawCircle(tint.copy(alpha = 0.55f), 5f * unit, source)
                repeat(3) { index ->
                    val radius = (14f + index * 13f) * unit
                    drawArc(
                        color = if (index == 1) reflection else ink,
                        startAngle = -141f, sweepAngle = 111f, useCenter = false,
                        topLeft = source - Offset(radius, radius), size = Size(radius * 2f, radius * 2f),
                        style = Stroke((3.4f - index * 0.5f) * unit, cap = StrokeCap.Round),
                    )
                }
            }
            SettingsArt.PULSE -> {
                val path = Path().apply {
                    moveTo(origin.x - 47f * unit, origin.y + 22f * unit)
                    relativeCubicTo(18f * unit, 0f, 19f * unit, -26f * unit, 31f * unit, -26f * unit)
                    relativeCubicTo(6f * unit, 0f, 7f * unit, 31f * unit, 18f * unit, 31f * unit)
                    relativeCubicTo(13f * unit, 0f, 10f * unit, -43f * unit, 28f * unit, -43f * unit)
                }
                drawPath(path, ink, style = Stroke(5f * unit, cap = StrokeCap.Round))
                drawPath(path, reflection, style = Stroke(1f * unit, cap = StrokeCap.Round))
            }
            SettingsArt.STACK -> repeat(4) { index ->
                drawOval(if (index % 2 == 0) ink else reflection,
                    topLeft = origin + Offset(-35f * unit, (index * 11 - 14) * unit),
                    size = Size(70f * unit, 18f * unit), style = Stroke(1.4f * unit))
            }
        }
    }
}

@Composable
private fun SettingsVersion() {
    val c = Kaze.colors
    val ambient = LocalAmbientEffects.current
    val owner = LocalActivity.current as? ComponentActivity
    val updates: UpdateViewModel = if (owner != null) hiltViewModel(owner) else hiltViewModel()
    val status by updates.status.collectAsStateWithLifecycle()
    val latest = status.latest
    Box(
        Modifier.padding(horizontal = 20.dp).fillMaxWidth()
            .clip(Kaze.style.cardShape)
            .background(c.surface)
            .then(if (ambient) Modifier.kazeAmbientLight(c.primary, if (c.isLight) 0.08f else 0.16f) else Modifier),
    ) {
        KazeWindMark(Modifier.align(Alignment.TopEnd).offset(x = 16.dp, y = (-9).dp).size(88.dp))
        Column(Modifier.fillMaxWidth().padding(18.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("KAZE", style = Kaze.type.overline, color = c.textMuted)
            Text(BuildConfig.VERSION_NAME, style = Kaze.type.headline, color = c.text, modifier = Modifier.fillMaxWidth(0.77f))
            val label = when {
                status.checking -> "Buscando actualización…"
                latest != null -> "Disponible ${latest.versionName.ifBlank { latest.versionCode.toString() }}"
                status.failed -> "No se pudo comprobar la actualización"
                status.checked -> "Al día"
                else -> null
            }
            label?.let { Text(it, style = Kaze.type.bodySmall, color = c.textMuted) }
            KazeButton(
                if (latest != null) "Ver actualización" else "Buscar actualización",
                onClick = { if (latest != null) updates.openAvailable() else updates.refresh(force = true) },
                kind = KazeButtonKind.Secondary, enabled = !status.checking,
            )
            Text("Datos de anime de AniList", style = Kaze.type.bodySmall, color = c.textMuted)
        }
    }
}

/** Grupo de ajustes: título con icono y una tarjeta con sus filas separadas por líneas finas. */
@Composable
private fun SettingsGroup(content: @Composable ColumnScope.() -> Unit) {
    val c = Kaze.colors
    Column(Modifier.padding(horizontal = 20.dp).fillMaxWidth().kazeGlass(Kaze.style.cardShape, c.secondary)) {
        content()
    }
}

@Composable
private fun Divider() = Box(Modifier.padding(start = 16.dp).fillMaxWidth().height(1.dp).background(Kaze.colors.text.copy(alpha = 0.06f)))

@Composable
private fun NavItem(icon: ImageVector, title: String, subtitle: String?, onClick: () -> Unit, highlighted: Boolean = false) {
    val c = Kaze.colors
    val haptics = LocalKazeHaptics.current
    val highlightBg by animateColorAsState(if (highlighted) c.primary.copy(alpha = 0.14f) else Color.Transparent, tween(280), label = "navHl")
    Row(
        Modifier
            .fillMaxWidth()
            .background(highlightBg)
            .clickable(role = Role.Button, onClickLabel = title) {
                haptics.play(KazeHapticCue.TICK)
                onClick()
            }
            .padding(horizontal = 16.dp, vertical = 13.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, tint = c.primary, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(title, style = Kaze.type.body, color = c.text)
            if (!subtitle.isNullOrBlank()) Text(subtitle, style = Kaze.type.bodySmall, color = c.textMuted)
        }
        Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = c.textMuted)
    }
}

@Composable
private fun SwitchItem(title: String, subtitle: String?, checked: Boolean, onChange: (Boolean) -> Unit, icon: ImageVector? = null, highlighted: Boolean = false) {
    val c = Kaze.colors
    val haptics = LocalKazeHaptics.current
    val highlightBg by animateColorAsState(if (highlighted) c.primary.copy(alpha = 0.14f) else Color.Transparent, tween(280), label = "swHl")
    Row(
        Modifier
            .fillMaxWidth()
            .background(highlightBg)
            .toggleable(value = checked, role = Role.Switch) { next ->
                haptics.play(if (next) KazeHapticCue.TOGGLE_ON else KazeHapticCue.TOGGLE_OFF)
                onChange(next)
            }
            .padding(horizontal = 16.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) { Icon(icon, null, tint = c.primary, modifier = Modifier.size(20.dp)); Spacer(Modifier.width(14.dp)) }
        Column(Modifier.weight(1f)) {
            Text(title, style = Kaze.type.body, color = c.text)
            if (subtitle != null) Text(subtitle, style = Kaze.type.bodySmall, color = c.textMuted)
        }
        Spacer(Modifier.width(12.dp))
        Switch(checked, null, colors = SwitchDefaults.colors(checkedThumbColor = c.onPrimary, checkedTrackColor = c.primary, uncheckedBorderColor = c.textMuted.copy(alpha = 0.4f)))
    }
}

/** Pocas opciones claras en una pastilla (en vez de un deslizador). */
@Composable
private fun <T> ChoiceItem(title: String, options: List<Pair<T, String>>, selected: T, onSelect: (T) -> Unit, highlighted: Boolean = false) {
    val c = Kaze.colors
    val haptics = LocalKazeHaptics.current
    val highlightBg by animateColorAsState(if (highlighted) c.primary.copy(alpha = 0.14f) else Color.Transparent, tween(280), label = "chHl")
    Column(Modifier.fillMaxWidth().background(highlightBg).padding(horizontal = 16.dp, vertical = 11.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title, style = Kaze.type.body, color = c.text)
        Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(50)).background(c.surface).padding(3.dp)) {
            options.forEach { (value, label) ->
                val sel = value == selected
                Text(
                    label, style = Kaze.type.label, color = if (sel) c.onPrimary else c.text, textAlign = TextAlign.Center,
                    modifier = Modifier.weight(1f).clip(RoundedCornerShape(50)).background(if (sel) c.primary else Color.Transparent)
                        .clickable(role = Role.RadioButton, onClickLabel = label) {
                            if (!sel) haptics.play(KazeHapticCue.TICK)
                            onSelect(value)
                        }.padding(vertical = 8.dp),
                )
            }
        }
    }
}

// Se mantienen para otras pantallas (Apariencia, Privacidad…) que los usan.
@Composable
fun NavRow(icon: ImageVector, title: String, subtitle: String?, onClick: () -> Unit) = NavItem(icon, title, subtitle, onClick)
