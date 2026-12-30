package com.kaze.mobile.feature.profile

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.Image
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Biotech
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.ChatBubbleOutline
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.EmojiEvents
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.FavoriteBorder
import androidx.compose.material.icons.filled.Group
import androidx.compose.material.icons.filled.Insights
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.Theaters
import androidx.compose.material3.Icon
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.kaze.mobile.BuildConfig
import com.kaze.mobile.R
import com.kaze.mobile.core.designsystem.components.AnimeImage
import com.kaze.mobile.core.designsystem.components.EmptyState
import com.kaze.mobile.core.designsystem.components.KazeButton
import com.kaze.mobile.core.designsystem.components.KazeButtonKind
import com.kaze.mobile.core.designsystem.components.KazeCard
import com.kaze.mobile.core.designsystem.components.KazeChip
import com.kaze.mobile.core.designsystem.components.KazeIconButton
import com.kaze.mobile.core.designsystem.components.KazeMascot
import com.kaze.mobile.core.designsystem.components.KazeTopBar
import com.kaze.mobile.core.designsystem.components.KazeWindMark
import com.kaze.mobile.core.designsystem.components.MascotPose
import com.kaze.mobile.core.designsystem.components.ProgressLine
import com.kaze.mobile.core.designsystem.components.ProgressiveTopBlur
import com.kaze.mobile.core.designsystem.components.SectionHeader
import com.kaze.mobile.core.designsystem.components.SkeletonBlock
import com.kaze.mobile.core.designsystem.components.damageBoundary
import com.kaze.mobile.core.designsystem.components.parseHexColor
import com.kaze.mobile.core.designsystem.components.rememberCollapseProgress
import com.kaze.mobile.core.designsystem.components.artworkLight
import com.kaze.mobile.core.designsystem.components.kazeAmbientLight
import com.kaze.mobile.core.designsystem.components.kazeAtmosphere
import com.kaze.mobile.core.designsystem.components.kazeGlass
import com.kaze.mobile.core.designsystem.haptics.KazeHapticCue
import com.kaze.mobile.core.designsystem.haptics.LocalKazeHaptics
import com.kaze.mobile.core.designsystem.motion.KazeMotion
import com.kaze.mobile.core.designsystem.motion.KazeSpringTokens
import com.kaze.mobile.core.designsystem.motion.pressScale
import com.kaze.mobile.core.designsystem.motion.rememberDeviceTilt
import com.kaze.mobile.core.designsystem.motion.staggeredReveal
import com.kaze.mobile.core.designsystem.theme.Kaze
import com.kaze.mobile.core.designsystem.theme.KazePalettes
import com.kaze.mobile.core.designsystem.theme.KazeThemeId
import com.kaze.mobile.core.designsystem.theme.LocalAmbientEffects
import com.kaze.mobile.data.library.AchievementProgress
import com.kaze.mobile.domain.model.AniListCatalog
import com.kaze.mobile.domain.model.Anime
import com.kaze.mobile.domain.model.LibraryEntry
import com.kaze.mobile.domain.model.LibraryStatus
import com.kaze.mobile.domain.recommendation.AnimeDna
import com.kaze.mobile.feature.library.DnaContent
import com.kaze.mobile.feature.library.Field
import com.kaze.mobile.feature.update.UpdateViewModel
import com.kaze.mobile.ui.components.PosterCard
import com.kaze.mobile.ui.shared.sharedPoster
import kotlinx.coroutines.launch
import java.text.DateFormat
import java.text.NumberFormat
import java.util.Calendar
import java.util.Date
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/** Identity shown in the header — local guest data or a signed-in backend profile. */
data class ProfileIdentity(
    val displayName: String,
    val username: String?,
    val bio: String,
    val avatarUrl: String?,
    val bannerUrl: String?,
    val theme: KazeThemeId?,
    val isGuest: Boolean,
)

@Composable
fun ProfileScreen(
    identity: ProfileIdentity?,
    onSettings: () -> Unit,
    onEdit: () -> Unit,
    onAchievements: () -> Unit,
    onStats: () -> Unit,
    onFriends: (() -> Unit)?,
    onOpenAnime: (Anime, String?) -> Unit,
    accountCard: @Composable () -> Unit,
    vm: ProfileViewModel = hiltViewModel(),
) {
    val prefs by vm.prefs.collectAsStateWithLifecycle()
    val localLibrary by vm.library.collectAsStateWithLifecycle()
    val localDna by vm.dna.collectAsStateWithLifecycle()
    val localAchievements by vm.achievements.collectAsStateWithLifecycle()
    val localActivity by vm.activity.collectAsStateWithLifecycle()
    val c = Kaze.colors
    val p = prefs ?: return
    val id = identity ?: ProfileIdentity(p.localDisplayName.ifBlank { "Invitado" }, null, p.localBio, null, null, p.profileTheme, isGuest = true)
    val library = if (id.isGuest) emptyList() else localLibrary
    val dna = localDna.takeUnless { id.isGuest }
    val achievements = if (id.isGuest) emptyList() else localAchievements
    val activity = if (id.isGuest) emptyList() else localActivity
    val favoriteGenres = if (id.isGuest) emptySet() else p.favoriteGenres
    val favorites = remember(library) { library.orEmpty().filter { it.isFavorite } }
    val featured = remember(favorites, library) {
        favorites.firstOrNull { !it.bannerUrl.isNullOrBlank() }
            ?: favorites.firstOrNull { !it.coverUrl.isNullOrBlank() }
            ?: library.orEmpty().firstOrNull { !it.bannerUrl.isNullOrBlank() }
    }
    val collage = remember(favorites) { favorites.mapNotNull { it.coverUrl }.filter(String::isNotBlank).distinct().take(3) }
    val customBanner = id.bannerUrl?.takeIf(String::isNotBlank)
    val art = customBanner ?: featured?.bannerUrl?.takeIf(String::isNotBlank) ?: featured?.coverUrl
    val palette = id.theme?.let(KazePalettes::of) ?: c
    val tint by artworkLight(
        art ?: id.avatarUrl,
        parseHexColor(featured?.color).takeIf { customBanner == null },
        palette.primary,
    )

    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val density = LocalDensity.current
    val collapse by rememberCollapseProgress(listState, enterDp = 210.dp, exitDp = 150.dp)
    val compact by remember { derivedStateOf { collapse > 0.5f } }
    val reduced = Kaze.reducedMotion
    val haptics = LocalKazeHaptics.current
    var cardFlipped by rememberSaveable { mutableStateOf(false) }
    var passportOpen by rememberSaveable { mutableStateOf(false) }
    val pullExpand = remember { Animatable(0f) }
    val pullRangePx = with(density) { 260.dp.toPx() }
    val coverRangePx = with(density) { 260.dp.toPx() }
    val scrollCover by remember(listState, coverRangePx) {
        derivedStateOf {
            if (listState.firstVisibleItemIndex > 0) 1f
            else (listState.firstVisibleItemScrollOffset / coverRangePx).coerceIn(0f, 1f)
        }
    }

    val pullConnection = remember(listState, pullRangePx, reduced) {
        object : NestedScrollConnection {
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                if (pullExpand.value <= 0f || available.y >= 0f) return Offset.Zero
                val before = pullExpand.value
                val next = (before + available.y / pullRangePx).coerceIn(0f, 1f)
                scope.launch { pullExpand.snapTo(next) }
                return Offset(0f, (next - before) * pullRangePx)
            }

            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
                val atTop = listState.firstVisibleItemIndex == 0 && listState.firstVisibleItemScrollOffset == 0
                if (!atTop || source != NestedScrollSource.UserInput || available.y <= 0f || passportOpen) return Offset.Zero
                val next = (pullExpand.value + available.y * 0.65f / pullRangePx).coerceIn(0f, 0.85f)
                scope.launch { pullExpand.snapTo(next) }
                return Offset(0f, available.y)
            }

            override suspend fun onPreFling(available: Velocity): Velocity {
                if (pullExpand.value <= 0f) return Velocity.Zero
                if (pullExpand.value > 0.24f || available.y > 1400f) {
                    haptics.play(KazeHapticCue.SHEET_OPEN)
                    passportOpen = true
                    pullExpand.animateTo(1f, if (reduced) tween(0) else KazeSpringTokens.Sheet)
                } else {
                    pullExpand.animateTo(0f, if (reduced) tween(0) else KazeSpringTokens.Sheet)
                }
                return available
            }
        }
    }

    val closePassport: () -> Unit = {
        haptics.play(KazeHapticCue.SHEET_CLOSE)
        passportOpen = false
        scope.launch { pullExpand.animateTo(0f, if (reduced) tween(0) else KazeSpringTokens.Sheet) }
    }
    BackHandler(enabled = passportOpen, onBack = closePassport)

    val greeting = remember(id.isGuest, id.displayName) {
        if (id.isGuest) "Tu espacio"
        else {
            val hour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)
            val prefix = when {
                hour < 12 -> "Buenos días"
                hour < 19 -> "Buenas tardes"
                else -> "Buenas noches"
            }
            "$prefix, ${id.displayName.substringBefore(' ')}"
        }
    }
    val stageColor = if (c.isLight) c.surfaceHigh else Color(0xFF0A0B10)
    val sheetShape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp)

    Box(Modifier.fillMaxSize().background(c.background).nestedScroll(pullConnection)) {
        LazyColumn(state = listState, modifier = Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 128.dp)) {
            item(key = "header") {
                Box(
                    Modifier
                        .fillMaxWidth()
                        .background(stageColor)
                        .clipToBounds(),
                ) {
                    ProfileStageBackdrop(stageColor = stageColor, tint = tint, reduced = reduced, modifier = Modifier.matchParentSize())
                    Column(
                        Modifier
                            .fillMaxWidth()
                            .windowInsetsPadding(WindowInsets.statusBars)
                            .padding(start = 20.dp, end = 20.dp, top = 12.dp, bottom = 40.dp),
                        verticalArrangement = Arrangement.spacedBy(14.dp),
                    ) {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            KazeWindMark(Modifier.size(22.dp))
                            Spacer(Modifier.width(8.dp))
                            Text(
                                greeting,
                                style = Kaze.type.titleSmall,
                                color = c.textMuted,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f),
                            )
                            Row(Modifier.kazeGlass(CircleShape, tint).padding(horizontal = 2.dp)) {
                                KazeIconButton(Icons.Filled.Edit, "Editar perfil", {
                                    haptics.play(KazeHapticCue.TAP)
                                    onEdit()
                                }, background = Color.Transparent)
                                KazeIconButton(Icons.Filled.Settings, "Ajustes", {
                                    haptics.play(KazeHapticCue.TAP)
                                    onSettings()
                                }, background = Color.Transparent)
                            }
                        }
                        Box(
                            Modifier
                                .fillMaxWidth()
                                .graphicsLayer {
                                    val depthScale = 1f - scrollCover * 0.045f + pullExpand.value * 0.03f
                                    scaleX = depthScale
                                    scaleY = depthScale
                                    alpha = 1f - scrollCover * 0.38f
                                    translationY = pullExpand.value * 26.dp.toPx()
                                },
                        ) {
                            KazeIdentityCard(
                                id = id,
                                art = art,
                                tint = tint,
                                dna = dna,
                                library = library,
                                flipped = cardFlipped,
                                onToggleFlip = {
                                    haptics.play(KazeHapticCue.CONFIRM)
                                    cardFlipped = !cardFlipped
                                },
                            )
                        }
                        ProfilePullHint(
                            onOpenPassport = {
                                haptics.play(KazeHapticCue.SHEET_OPEN)
                                passportOpen = true
                                scope.launch { pullExpand.animateTo(1f, if (reduced) tween(0) else KazeSpringTokens.Sheet) }
                            },
                            reduced = reduced,
                        )
                    }
                }
            }
            item(key = "sheet-cap") {
                Box(
                    Modifier
                        .fillMaxWidth()
                        .height(28.dp)
                        .layout { measurable, constraints ->
                            val placeable = measurable.measure(constraints)
                            val shift = 24.dp.roundToPx()
                            layout(placeable.width, (placeable.height - shift).coerceAtLeast(0)) {
                                placeable.place(0, -shift)
                            }
                        }
                        .clip(sheetShape)
                        .background(c.background),
                ) {
                    Canvas(Modifier.fillMaxWidth().height(28.dp)) {
                        val r = 28.dp.toPx()
                        val path = androidx.compose.ui.graphics.Path().apply {
                            moveTo(0f, r)
                            quadraticTo(0f, 0f, r, 0f)
                            lineTo(size.width - r, 0f)
                            quadraticTo(size.width, 0f, size.width, r)
                        }
                        drawPath(path, c.outline, style = androidx.compose.ui.graphics.drawscope.Stroke(1.dp.toPx()))
                    }
                }
            }
            if (id.isGuest) item(key = "account-guest") { accountCard() }
            item(key = "hub-actions") {
                Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp).padding(bottom = 10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("¿Qué quieres hacer?", style = Kaze.type.titleSmall, color = c.textMuted)
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        HubActionTile(
                            title = "Ajustes",
                            subtitle = "Tema, video y avisos",
                            icon = Icons.Filled.Settings,
                            tint = c.secondary,
                            onClick = onSettings,
                            modifier = Modifier.weight(1f),
                        )
                        HubActionTile(
                            title = "Estadísticas",
                            subtitle = if (dna != null && dna.totalTitles > 0) "${dna.estimatedHours} h · ${dna.archetype}" else "Tu ADN anime",
                            icon = Icons.Filled.Insights,
                            tint = tint,
                            onClick = onStats,
                            modifier = Modifier.weight(1f),
                        )
                    }
                    if (!id.isGuest) {
                        val showAch = p.gamificationEnabled
                        val unlocked = achievements.count { it.unlockedAt != null }
                        val achDetail = if (achievements.isNotEmpty()) "$unlocked de ${achievements.size} desbloqueados" else "Consulta tus metas"
                        when {
                            showAch && onFriends != null -> Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                HubActionTile(
                                    title = "Logros",
                                    subtitle = achDetail,
                                    icon = Icons.Filled.EmojiEvents,
                                    tint = c.accent,
                                    onClick = onAchievements,
                                    modifier = Modifier.weight(1f),
                                )
                                HubActionTile(
                                    title = "Amigos",
                                    subtitle = "Actividad y salas",
                                    icon = Icons.Filled.Group,
                                    tint = c.primary,
                                    onClick = onFriends,
                                    modifier = Modifier.weight(1f),
                                )
                            }
                            showAch -> Row(
                                Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(22.dp))
                                    .background(c.surface)
                                    .border(1.dp, c.outline, RoundedCornerShape(22.dp))
                                    .clickable(role = Role.Button) {
                                        haptics.play(KazeHapticCue.TAP)
                                        onAchievements()
                                    }
                                    .padding(horizontal = 16.dp, vertical = 12.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                KazeMascot(size = 48.dp, pose = MascotPose.Cheer)
                                Spacer(Modifier.width(12.dp))
                                Column(Modifier.weight(1f)) {
                                    Text("Logros y progreso", style = Kaze.type.titleSmall, color = c.text)
                                    Text(achDetail, style = Kaze.type.bodySmall, color = c.textMuted)
                                }
                                Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = c.textMuted)
                            }
                            onFriends != null -> HubActionTile(
                                title = "Amigos",
                                subtitle = "Actividad y salas",
                                icon = Icons.Filled.Group,
                                tint = c.primary,
                                onClick = onFriends,
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }
                    }
                }
            }
            if (!id.isGuest) item(key = "numbers") { ProfileNumbers(library, favorites.size, tint, onStats) }
            if (favorites.isNotEmpty()) {
                item(key = "favs-h") { SectionHeader("Animes favoritos") }
                item(key = "favs") {
                    FavoriteGallery(favorites, tint, onOpenAnime)
                }
            }
            if (!id.isGuest) item(key = "account") { accountCard() }
            val genres = dna?.genreShare.orEmpty()
            if (!id.isGuest) {
                item(key = "genres-h") { SectionHeader("Géneros favoritos", subtitle = if (genres.isEmpty()) "De tus preferencias" else "De tu biblioteca") }
                item(key = "genres") {
                    FlowRow(Modifier.padding(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        (genres.map { it.first }.ifEmpty { favoriteGenres.toList() }).take(8).forEach { KazeChip(com.kaze.mobile.domain.model.genreLabel(it)) }
                        if (genres.isEmpty() && favoriteGenres.isEmpty()) Text("Sin géneros aún.", style = Kaze.type.bodySmall, color = c.textMuted)
                    }
                }
            }
            if (p.gamificationEnabled && achievements.any { it.unlockedAt != null }) {
                item(key = "ach-h") { SectionHeader("Logros", onSeeAll = onAchievements) }
                item(key = "ach") {
                    LazyRow(contentPadding = PaddingValues(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        items(achievements.filter { it.unlockedAt != null }, key = { it.def.id }) { AchievementBadge(it) }
                    }
                }
            }
            if (!id.isGuest) {
                item(key = "activity-h") { SectionHeader("Actividad reciente", subtitle = "Solo en este dispositivo") }
                if (activity.isEmpty()) item(key = "activity-empty") {
                    Text("Agrega, califica o termina un anime y aparecerá aquí.", style = Kaze.type.body, color = c.textMuted, modifier = Modifier.padding(horizontal = 20.dp))
                }
                items(activity.take(15), key = { "act-${it.id}" }) { e ->
                    ProfileJournalRow(e.type, e.title, e.detail, e.createdAt)
                }
            }
            item(key = "hub-version") {
                ProfileVersionCard(onSettings)
            }
        }
        Box(
            Modifier
                .align(Alignment.TopCenter)
                .fillMaxWidth()
                .graphicsLayer { alpha = collapse },
        ) {
            ProgressiveTopBlur(
                collapseProgress = { collapse },
                height = 96.dp,
                modifier = Modifier.matchParentSize(),
            )
            if (compact) {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .windowInsetsPadding(WindowInsets.statusBars)
                        .padding(start = 16.dp, end = 8.dp, top = 6.dp, bottom = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    ProfileAvatar(id, Modifier.size(34.dp))
                    Text(
                        id.displayName,
                        style = Kaze.type.title,
                        color = c.text,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f).padding(horizontal = 10.dp).semantics { heading() },
                    )
                    KazeIconButton(Icons.Filled.Edit, "Editar perfil", {
                        haptics.play(KazeHapticCue.TAP)
                        onEdit()
                    })
                    KazeIconButton(Icons.Filled.Settings, "Ajustes", {
                        haptics.play(KazeHapticCue.TAP)
                        onSettings()
                    })
                }
            }
        }
        AnimatedVisibility(
            visible = passportOpen,
            modifier = Modifier.fillMaxSize(),
            enter = if (reduced) EnterTransition.None else fadeIn(tween(220)) + scaleIn(initialScale = 0.96f, animationSpec = KazeSpringTokens.Morph),
            exit = if (reduced) ExitTransition.None else fadeOut(tween(180)) + scaleOut(targetScale = 0.96f),
        ) {
            ProfilePassportOverlay(
                id = id,
                art = art,
                tint = tint,
                dna = dna,
                library = library,
                reduced = reduced,
                onStats = {
                    closePassport()
                    onStats()
                },
                onClose = closePassport,
            )
        }
    }
}

private fun describe(type: String, title: String?, detail: String?): String = when (type) {
    "added" -> "Agregó ${title ?: "un anime"} a ${detail ?: "la biblioteca"}"
    "completed" -> "Completó ${title ?: "un anime"}"
    "progress" -> "Vio ${detail ?: "un episodio"} de ${title ?: "un anime"}"
    "rated" -> "Calificó ${title ?: "un anime"} ${detail ?: ""}"
    "favorited" -> "Marcó como favorito ${title ?: "un anime"}"
    "review_posted" -> "Escribió una reseña de ${title ?: "un anime"}"
    "party_hosted" -> "Inició una watch party de ${title ?: "un anime"}"
    else -> title ?: type
}

@Composable
internal fun EditorialProfileHero(
    id: ProfileIdentity,
    art: String?,
    tint: Color,
    collage: List<String> = emptyList(),
    scroll: () -> Int = { 0 },
    actions: @Composable BoxScope.() -> Unit = {},
) {
    val c = Kaze.colors
    val ambient = LocalAmbientEffects.current
    val reduced = Kaze.reducedMotion
    val largeText = LocalDensity.current.fontScale > 1.3f
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val height = if (maxWidth >= 520.dp) 330.dp else if (art.isNullOrBlank()) 238.dp else 279.dp
        val stackedIdentity = largeText || maxWidth < 320.dp
        val posterWidth = (maxWidth * 0.21f).coerceAtMost(116.dp)
        Box(
            Modifier.fillMaxWidth().height(height)
                .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
                .drawWithCache {
                    val fade = Brush.verticalGradient(0.58f to Color.Black, 1f to Color.Transparent)
                    onDrawWithContent {
                        drawContent()
                        drawRect(fade, blendMode = BlendMode.DstIn)
                    }
                }
                .background(Brush.linearGradient(listOf(lerp(c.background, c.secondary, 0.16f), c.surface, c.background)))
                .then(if (ambient) Modifier.kazeAmbientLight(tint, if (c.isLight) 0.20f else 0.36f, centerX = 0.85f) else Modifier),
        ) {
            val parallax = Modifier.graphicsLayer {
                if (!reduced) translationY = scroll().coerceIn(0, size.height.toInt()) * 0.17f
            }
            if (!art.isNullOrBlank()) {
                AnimeImage(art, null, Modifier.fillMaxSize().then(parallax), placeholderColor = c.surface)
                if (collage.size > 1) {
                    collage.take(3).forEachIndexed { index, poster ->
                        Box(
                            Modifier.align(Alignment.CenterEnd)
                                .offset(x = (8 - index * 37).dp, y = (-22 + index * 8).dp)
                                .width(posterWidth).aspectRatio(0.71f).then(parallax)
                                .graphicsLayer { rotationZ = 13f - index * 8f }
                                .clip(RoundedCornerShape(9.dp))
                                .border(1.dp, Color.White.copy(alpha = 0.22f), RoundedCornerShape(9.dp)),
                        ) {
                            AnimeImage(poster, null, Modifier.fillMaxSize())
                        }
                    }
                }
            } else if (ambient) {
                KazeWindMark(Modifier.align(Alignment.CenterEnd).offset(x = 28.dp, y = (-18).dp).size(202.dp).alpha(0.25f))
            }
            if (ambient) Box(Modifier.fillMaxSize().kazeAmbientLight(tint, if (c.isLight) 0.12f else 0.22f, centerX = 1f))
            Box(Modifier.fillMaxSize().background(Brush.verticalGradient(
                0f to c.background.copy(alpha = if (c.isLight) 0.38f else 0.39f),
                0.38f to Color.Transparent,
                0.75f to c.background.copy(alpha = 0.60f),
                1f to c.background,
            )))
        }
        Column(
            Modifier.fillMaxWidth().padding(start = 24.dp, top = height - 119.dp, end = 24.dp, bottom = 14.dp)
                .staggeredReveal(0),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            val avatar = Modifier.size(91.dp).background(c.background, CircleShape)
                .border(2.dp, Brush.sweepGradient(listOf(c.secondary, tint, c.accent, c.secondary)), CircleShape)
                .padding(4.dp)
            if (stackedIdentity) {
                ProfileAvatar(id, avatar, large = true)
                ProfileIdentityText(id)
            } else Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                ProfileAvatar(id, avatar, large = true)
                ProfileIdentityText(id, Modifier.weight(1f))
            }
            if (id.bio.isNotBlank()) Text(id.bio, style = Kaze.type.body, color = c.textMuted)
            HorizontalDivider(color = c.outline)
        }
        actions()
    }
}

@Composable
private fun ProfileIdentityText(id: ProfileIdentity, modifier: Modifier = Modifier) {
    val c = Kaze.colors
    Column(modifier, verticalArrangement = Arrangement.spacedBy(3.dp)) {
        Text(id.displayName, style = Kaze.type.display, color = c.text, maxLines = 3,
            overflow = TextOverflow.Ellipsis, modifier = Modifier.semantics { heading() })
        val username = id.username?.takeIf { it.isNotBlank() }
        if (username != null) Text("@$username", style = Kaze.type.bodySmall, color = c.textMuted)
        else if (id.isGuest) Text("Perfil de invitado", style = Kaze.type.bodySmall, color = c.textMuted)
    }
}

@Composable
private fun ProfileAvatar(id: ProfileIdentity, modifier: Modifier, large: Boolean = false) {
    val c = Kaze.colors
    val palette = id.theme?.let(KazePalettes::of) ?: c
    Box(modifier.clip(CircleShape).background(palette.surfaceHigh), contentAlignment = Alignment.Center) {
        when {
            id.avatarUrl != null -> AnimeImage(id.avatarUrl, null, Modifier.fillMaxSize())
            id.isGuest -> Image(
                painterResource(R.drawable.kaze_chibi_intro), null,
                Modifier.fillMaxSize().graphicsLayer { scaleX = 1.14f; scaleY = 1.14f },
                contentScale = ContentScale.Crop,
            )
            else -> Text(id.displayName.take(1).uppercase(), style = if (large) Kaze.type.headline else Kaze.type.titleSmall, color = palette.text)
        }
    }
}

@Composable
private fun ProfileNumbers(library: List<LibraryEntry>?, favoriteCount: Int, tint: Color, onStats: () -> Unit) {
    val c = Kaze.colors
    val ambient = LocalAmbientEffects.current
    val haptics = LocalKazeHaptics.current
    val numInteraction = remember { MutableInteractionSource() }
    val values = remember(library, favoriteCount) {
        library?.let {
            val format = NumberFormat.getIntegerInstance()
            listOf(it.sumOf { entry -> entry.progress.toLong() }, it.size.toLong(),
                it.count { entry -> entry.status == LibraryStatus.COMPLETED }.toLong(), favoriteCount.toLong())
                .map { value -> format.format(value) }
        }
    }
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 10.dp)
            .kazeGlass(RoundedCornerShape(22.dp), tint)
            .staggeredReveal(1),
    ) {
        Box(
            Modifier.fillMaxWidth().heightIn(min = 94.dp)
                .pressScale(numInteraction, 0.985f)
                .then(if (ambient) Modifier.kazeAmbientLight(tint, if (c.isLight) 0.12f else 0.22f, centerX = 0.10f) else Modifier)
                .clickable(numInteraction, null, role = Role.Button, onClickLabel = "Ver estadísticas") {
                    haptics.play(KazeHapticCue.TAP)
                    onStats()
                },
        ) {
            Row(Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                if (values == null) SkeletonBlock(Modifier.width(60.dp).height(40.dp))
                else Text(values[0], style = Kaze.type.display, color = c.text)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text("Episodios registrados", style = Kaze.type.titleSmall, color = c.text)
                    Text("Ver estadísticas", style = Kaze.type.bodySmall, color = c.textMuted)
                }
                Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = c.text)
            }
        }
        HorizontalDivider(Modifier.padding(horizontal = 16.dp), color = c.outline)
        Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 10.dp)) {
            listOf("Animes", "Completados", "Favoritos").forEachIndexed { index, label ->
                Column(
                    Modifier.weight(1f).padding(horizontal = 3.dp, vertical = 6.dp)
                        .semantics(mergeDescendants = true) {},
                    horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    if (values == null) SkeletonBlock(Modifier.width(36.dp).height(18.dp))
                    else Text(values[index + 1], style = Kaze.type.title, color = c.text, textAlign = TextAlign.Center)
                    Text(label, style = Kaze.type.bodySmall, color = c.textMuted, textAlign = TextAlign.Center)
                }
            }
        }
    }
}

@Composable
private fun FavoriteGallery(favorites: List<LibraryEntry>, tint: Color, onOpenAnime: (Anime, String?) -> Unit) {
    val featured = favorites.first()
    LazyRow(contentPadding = PaddingValues(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        item(key = featured.animeId) {
            val anime = favoriteAnime(featured)
            val key = "profile-favorite-${anime.id}"
            val c = Kaze.colors
            val ambient = LocalAmbientEffects.current
            val haptics = LocalKazeHaptics.current
            val favInteraction = remember { MutableInteractionSource() }
            Box(
                Modifier.width(238.dp).heightIn(min = 166.dp)
                    .pressScale(favInteraction, 0.975f)
                    .clip(Kaze.style.cardShape).background(c.surface)
                    .border(1.dp, c.outline, Kaze.style.cardShape)
                    .then(if (ambient) Modifier.kazeAmbientLight(tint, if (c.isLight) 0.11f else 0.28f) else Modifier)
                    .clickable(favInteraction, null, role = Role.Button, onClickLabel = "Abrir ${anime.displayTitle}") {
                        haptics.play(KazeHapticCue.TAP)
                        onOpenAnime(anime, key)
                    },
            ) {
                if (!featured.bannerUrl.isNullOrBlank()) {
                    AnimeImage(featured.bannerUrl, null, Modifier.matchParentSize())
                    Box(Modifier.matchParentSize().background(Brush.horizontalGradient(
                        0f to c.surface.copy(alpha = 0.25f), 0.47f to c.surface.copy(alpha = 0.90f), 1f to c.surface,
                    )))
                }
                Row(
                    Modifier.align(Alignment.CenterStart).padding(13.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(Modifier.width(86.dp).aspectRatio(0.70f).sharedPoster(key).clip(Kaze.style.posterShape)) {
                        AnimeImage(anime.coverUrl, null, Modifier.fillMaxSize(), placeholderColor = parseHexColor(anime.color))
                    }
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(7.dp)) {
                        Icon(Icons.Filled.FavoriteBorder, null, tint = c.accentText, modifier = Modifier.size(20.dp))
                        Text(anime.displayTitle, style = Kaze.type.titleSmall, color = c.text, maxLines = 3, overflow = TextOverflow.Ellipsis)
                        featured.userScore?.let { Text("Mi nota · $it/100", style = Kaze.type.bodySmall, color = c.textMuted) }
                    }
                }
            }
        }
        items(favorites.drop(1), key = { it.animeId }) { entry ->
            val anime = favoriteAnime(entry)
            val key = "profile-favorite-${anime.id}"
            PosterCard(anime, { onOpenAnime(anime, key) }, width = 108.dp, sharedKey = key)
        }
    }
}

private fun favoriteAnime(e: LibraryEntry) = Anime(
    id = e.animeId, title = e.title, coverUrl = e.coverUrl, bannerUrl = e.bannerUrl,
    color = e.color, score = e.communityScore, seasonYear = e.seasonYear,
)

@Composable
private fun ProfileLinks(onFriends: (() -> Unit)?, onAchievements: (() -> Unit)?, achievementCount: String?) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        onAchievements?.let { ProfileLink("Logros", Icons.Filled.EmojiEvents, achievementCount, it, Modifier.weight(1f)) }
        onFriends?.let { ProfileLink("Amigos", Icons.Filled.Group, null, it, Modifier.weight(1f)) }
    }
}

@Composable
private fun ProfileLink(label: String, icon: ImageVector, detail: String?, onClick: () -> Unit, modifier: Modifier) {
    val c = Kaze.colors
    Column(
        modifier.heightIn(min = 80.dp).clip(Kaze.style.cardShape).background(c.surface)
            .clickable(role = Role.Button, onClick = onClick).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Icon(icon, null, tint = c.accentText, modifier = Modifier.size(21.dp))
        Text(label, style = Kaze.type.titleSmall, color = c.text)
        if (detail != null) Text(detail, style = Kaze.type.bodySmall, color = c.textMuted)
    }
}

@Composable
private fun ProfileJournalRow(type: String, title: String?, detail: String?, timestamp: Long) {
    val c = Kaze.colors
    val icon = when (type) {
        "added" -> Icons.Filled.Bookmark
        "completed" -> Icons.Filled.Check
        "progress" -> Icons.Filled.PlayArrow
        "rated" -> Icons.Filled.Star
        "favorited" -> Icons.Filled.FavoriteBorder
        "review_posted" -> Icons.Filled.ChatBubbleOutline
        "party_hosted" -> Icons.Filled.Theaters
        else -> Icons.Filled.History
    }
    val date = remember(timestamp) { DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(timestamp)) }
    Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).background(c.surfaceHigh), contentAlignment = Alignment.Center) {
            Icon(icon, null, tint = c.accentText, modifier = Modifier.size(20.dp))
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(describe(type, title, detail), style = Kaze.type.body, color = c.text)
            Text(date, style = Kaze.type.bodySmall, color = c.textMuted)
        }
    }
}

@Composable
fun AchievementBadge(a: AchievementProgress, modifier: Modifier = Modifier) {
    val c = Kaze.colors
    val unlocked = a.unlockedAt != null
    KazeCard(modifier.width(150.dp), highlighted = unlocked, padding = PaddingValues(12.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(a.def.glyph, style = Kaze.type.headline, color = if (unlocked) c.accent else c.textMuted)
            Text(a.def.title, style = Kaze.type.titleSmall, color = c.text)
            Text(a.def.description, style = Kaze.type.bodySmall, color = c.textMuted, maxLines = 2, overflow = TextOverflow.Ellipsis)
            ProgressLine(a.progress.toFloat() / a.def.target)
            Text(if (unlocked) "Desbloqueado" else "${a.progress}/${a.def.target}", style = Kaze.type.overline, color = if (unlocked) c.success else c.textMuted)
        }
    }
}

@Composable
fun AchievementsScreen(onBack: () -> Unit, vm: ProfileViewModel = hiltViewModel()) {
    val achievements by vm.achievements.collectAsStateWithLifecycle()
    Column(Modifier.fillMaxSize()) {
        KazeTopBar("Logros", onBack)
        FlowRow(
            Modifier.verticalScroll(rememberScrollState()).padding(16.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp),
        ) { achievements.forEach { AchievementBadge(it) } }
    }
}

@Composable
fun ProfileStatsScreen(onBack: () -> Unit, vm: ProfileViewModel = hiltViewModel()) {
    val dna by vm.dna.collectAsStateWithLifecycle()
    val ms by vm.demoWatchMs.collectAsStateWithLifecycle()
    Column(Modifier.fillMaxSize()) {
        KazeTopBar("Estadísticas", onBack)
        val d = dna
        if (d == null || d.totalTitles == 0) EmptyState("Aún no hay estadísticas", "Añade anime a tu biblioteca para ver tus estadísticas.")
        else DnaContent(d, ms)
    }
}

/**
 * Tarjeta de identidad KAZE inclinable en 3D con el sensor del teléfono y volteable al tocar,
 * revelando el pasaporte / resumen estilo código de barras de Mochy Music.
 */
@Composable
fun KazeIdentityCard(
    id: ProfileIdentity,
    art: String?,
    tint: Color,
    dna: AnimeDna?,
    library: List<LibraryEntry>?,
    flipped: Boolean,
    onToggleFlip: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = Kaze.colors
    val reduced = Kaze.reducedMotion
    val tilt by rememberDeviceTilt(enabled = !reduced)
    var dragTiltX by remember { mutableFloatStateOf(0f) }
    var dragTiltY by remember { mutableFloatStateOf(0f) }
    val smoothDragX by animateFloatAsState(dragTiltX, KazeSpringTokens.Header, label = "card-drag-x")
    val smoothDragY by animateFloatAsState(dragTiltY, KazeSpringTokens.Header, label = "card-drag-y")
    val swayPhase = if (!reduced) {
        val inf = rememberInfiniteTransition(label = "card-sway")
        inf.animateFloat(0f, (2f * PI).toFloat(), infiniteRepeatable(tween(9000, easing = LinearEasing), RepeatMode.Restart), label = "sway-rad").value
    } else 0f
    val rotation by animateFloatAsState(
        targetValue = if (flipped) 180f else 0f,
        animationSpec = if (reduced) tween(0) else KazeSpringTokens.Morph,
        label = "id-card-flip",
    )
    val showBack = rotation > 90f
    val shape = RoundedCornerShape(24.dp)
    val interaction = remember { MutableInteractionSource() }
    val episodes = remember(library) { library.orEmpty().sumOf { it.progress } }
    val completed = remember(library) { library.orEmpty().count { it.status == LibraryStatus.COMPLETED } }
    val swayX = if (reduced) 0f else sin(swayPhase) * 1.8f
    val swayY = if (reduced) 0f else cos(swayPhase * 0.85f) * 1.4f

    Box(
        modifier
            .fillMaxWidth()
            .heightIn(min = 176.dp)
            .pointerInput(reduced) {
                if (reduced) return@pointerInput
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                    var accX = 0f
                    var accY = 0f
                    while (true) {
                        val event = awaitPointerEvent(PointerEventPass.Initial)
                        val change = event.changes.firstOrNull { it.id == down.id } ?: break
                        if (!change.pressed) break
                        val d = change.positionChange()
                        accX += d.x
                        accY += d.y
                        dragTiltY = (accX * 0.06f).coerceIn(-12f, 12f)
                        dragTiltX = (-accY * 0.05f).coerceIn(-9f, 9f)
                    }
                    dragTiltX = 0f
                    dragTiltY = 0f
                }
            }
            .pressScale(interaction, 0.985f)
            .graphicsLayer {
                cameraDistance = 16f * density
                rotationY = rotation + (if (reduced) 0f else tilt.x * 5.5f) + smoothDragY + swayX
                rotationX = (if (reduced) 0f else -tilt.y * 4.5f) + smoothDragX + swayY
            }
            .clip(shape)
            .background(Brush.linearGradient(listOf(lerp(c.surface, tint, 0.14f), c.surface, c.background)))
            .border(
                1.dp,
                Brush.linearGradient(listOf(tint.copy(alpha = 0.45f), c.outline, c.accent.copy(alpha = 0.25f))),
                shape,
            )
            .clickable(interaction, null, role = Role.Button, onClickLabel = "Voltear tarjeta de identidad", onClick = onToggleFlip)
            .damageBoundary(),
    ) {
        if (!showBack) {
            if (!art.isNullOrBlank()) {
                AnimeImage(art, null, Modifier.matchParentSize().alpha(0.32f), placeholderColor = c.surface)
                Box(
                    Modifier.matchParentSize().background(
                        Brush.horizontalGradient(
                            0f to c.background.copy(alpha = 0.90f),
                            0.55f to c.surface.copy(alpha = 0.72f),
                            1f to tint.copy(alpha = 0.22f),
                        )
                    )
                )
            }
            // Reflejo holográfico sutil que acompaña la inclinación del dispositivo.
            Box(
                Modifier.matchParentSize().drawWithCache {
                    val shine = Brush.linearGradient(
                        listOf(Color.Transparent, Color.White.copy(alpha = if (c.isLight) 0.12f else 0.06f), Color.Transparent),
                        start = Offset(size.width * (0.2f + tilt.x * 0.25f), 0f),
                        end = Offset(size.width * (0.8f + tilt.x * 0.25f), size.height),
                    )
                    onDrawBehind { drawRect(shine) }
                }
            )
            Column(
                Modifier.fillMaxWidth().padding(18.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    val avatarMod = Modifier
                        .size(72.dp)
                        .background(c.background, CircleShape)
                        .border(2.dp, Brush.sweepGradient(listOf(c.secondary, tint, c.accent, c.secondary)), CircleShape)
                        .padding(3.dp)
                    ProfileAvatar(id, avatarMod, large = true)
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Text(
                            id.displayName,
                            style = Kaze.type.headline,
                            color = c.text,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.semantics { heading() },
                        )
                        val handle = id.username?.takeIf { it.isNotBlank() }?.let { "@$it" } ?: if (id.isGuest) "Perfil de invitado" else ""
                        if (handle.isNotEmpty()) Text(handle, style = Kaze.type.bodySmall, color = c.textMuted)
                        if (dna != null && dna.totalTitles > 0) {
                            Text(dna.archetype, style = Kaze.type.overline, color = tint)
                        }
                    }
                }
                if (id.bio.isNotBlank()) {
                    Text(id.bio, style = Kaze.type.bodySmall, color = c.text.copy(alpha = 0.85f), maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text("KAZE PASS · TOQUE PARA VOLTEAR", style = Kaze.type.overline, color = c.textMuted.copy(alpha = 0.75f), modifier = Modifier.weight(1f))
                    Text(
                        if (id.isGuest) "LOCAL" else "#${(id.username ?: id.displayName).hashCode().and(0xFFFF).toString().padStart(5, '0')}",
                        style = Kaze.type.overline,
                        color = tint,
                    )
                }
            }
        } else {
            // Cara trasera: resumen tipo ticket japonés / código de barras.
            Column(
                Modifier
                    .fillMaxWidth()
                    .graphicsLayer { rotationY = 180f }
                    .padding(18.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text("PASAPORTE KAZE", style = Kaze.type.overline, color = tint, modifier = Modifier.weight(1f))
                    Text("Toca para volver", style = Kaze.type.bodySmall, color = c.textMuted)
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    PassportStat("EPISODIOS", "$episodes")
                    PassportStat("COMPLETADOS", "$completed")
                    PassportStat("HORAS", "${dna?.estimatedHours ?: 0} h")
                }
                Canvas(Modifier.fillMaxWidth().height(34.dp)) {
                    val bars = 38
                    val step = size.width / bars
                    val seed = (id.displayName.hashCode() and 0x7FFFFFFF) + 17
                    for (i in 0 until bars) {
                        val h = ((seed * (i + 3)) % 13)
                        val w = if (h % 3 == 0) step * 0.62f else step * 0.30f
                        drawRect(
                            color = if (i % 7 == 0) tint else c.text.copy(alpha = 0.72f),
                            topLeft = Offset(i * step, 0f),
                            size = Size(w, size.height),
                        )
                    }
                }
                Text(
                    dna?.genreShare?.firstOrNull()?.let { "Género dominante: ${com.kaze.mobile.domain.model.genreLabel(it.first)}" }
                        ?: "Añade animes para generar tu ADN y estadísticas.",
                    style = Kaze.type.bodySmall,
                    color = c.textMuted,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
private fun PassportStat(label: String, value: String) {
    val c = Kaze.colors
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(value, style = Kaze.type.headline, color = c.text)
        Text(label, style = Kaze.type.overline, color = c.textMuted)
    }
}

@Composable
private fun ProfileStageBackdrop(
    stageColor: Color,
    tint: Color,
    reduced: Boolean,
    modifier: Modifier = Modifier,
) {
    val c = Kaze.colors
    val scrollShift = if (!reduced) {
        val inf = rememberInfiniteTransition(label = "profile-col")
        inf.animateFloat(0f, 1f, infiniteRepeatable(tween(18_000, easing = LinearEasing), RepeatMode.Restart), label = "col-shift").value
    } else 0f
    Box(modifier.damageBoundary()) {
        Canvas(Modifier.fillMaxSize()) {
            val step = 20.dp.toPx()
            val dot = 1.dp.toPx()
            val dotColor = if (c.isLight) Color.Black.copy(alpha = 0.055f) else Color.White.copy(alpha = 0.06f)
            var y = step
            while (y < size.height) {
                var x = step
                while (x < size.width) {
                    drawCircle(dotColor, dot, Offset(x, y))
                    x += step
                }
                y += step
            }
            drawCircle(
                Brush.radialGradient(
                    listOf(tint.copy(alpha = if (c.isLight) 0.14f else 0.18f), Color.Transparent),
                    center = Offset(size.width * 0.85f, size.height * 0.25f),
                    radius = size.width * 0.7f,
                ),
                radius = size.width * 0.7f,
                center = Offset(size.width * 0.85f, size.height * 0.25f),
            )
        }
        Column(
            Modifier
                .align(Alignment.CenterEnd)
                .offset(x = 84.dp)
                .wrapContentWidth(unbounded = true)
                .rotate(90f)
                .graphicsLayer {
                    translationX = -scrollShift * 140.dp.toPx()
                },
        ) {
            Text(
                "KAZE · 風 · ORUNEI · 風 · KAZE · 風 · ORUNEI · 風",
                style = Kaze.type.display.copy(fontSize = 26.sp, fontWeight = FontWeight.Black, letterSpacing = 0.24.em),
                color = (if (c.isLight) Color.Black else Color.White).copy(alpha = 0.06f),
                maxLines = 1,
                softWrap = false,
            )
        }
        Box(
            Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(44.dp).background(
                Brush.verticalGradient(listOf(Color.Transparent, stageColor.copy(alpha = 0.88f)))
            )
        )
    }
}

@Composable
private fun ProfilePullHint(onOpenPassport: () -> Unit, reduced: Boolean) {
    val c = Kaze.colors
    val bob = if (!reduced) {
        val inf = rememberInfiniteTransition(label = "pull-hint")
        inf.animateFloat(0f, 4f, infiniteRepeatable(tween(1400, easing = LinearEasing), RepeatMode.Reverse), label = "hint-bob").value
    } else 0f
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(50))
            .clickable(role = Role.Button, onClickLabel = "Abrir pasaporte KAZE", onClick = onOpenPassport)
            .padding(vertical = 2.dp),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text("Desliza abajo o toca la tarjeta", style = Kaze.type.overline, color = c.textMuted.copy(alpha = 0.7f))
        Spacer(Modifier.width(4.dp))
        Icon(
            Icons.Filled.ExpandMore,
            null,
            tint = c.textMuted.copy(alpha = 0.7f),
            modifier = Modifier.size(16.dp).graphicsLayer { translationY = bob.dp.toPx() },
        )
    }
}

@Composable
private fun ProfilePassportOverlay(
    id: ProfileIdentity,
    art: String?,
    tint: Color,
    dna: AnimeDna?,
    library: List<LibraryEntry>?,
    reduced: Boolean,
    onStats: () -> Unit,
    onClose: () -> Unit,
) {
    val c = Kaze.colors
    var flipped by remember { mutableStateOf(true) }
    var dragY by remember { mutableFloatStateOf(0f) }
    val smoothY by animateFloatAsState(dragY, KazeSpringTokens.Header, label = "passport-drag")
    Box(
        Modifier
            .fillMaxSize()
            .background((if (c.isLight) c.surfaceHigh else Color(0xFF07080C)).copy(alpha = 0.96f))
            .pointerInput(Unit) {
                detectVerticalDragGestures(
                    onDragEnd = {
                        if (dragY < -110f) onClose()
                        dragY = 0f
                    },
                    onDragCancel = { dragY = 0f },
                    onVerticalDrag = { _, delta -> dragY = (dragY + delta).coerceAtMost(0f) },
                )
            }
            .graphicsLayer { translationY = smoothY },
    ) {
        ProfileStageBackdrop(stageColor = if (c.isLight) c.surfaceHigh else Color(0xFF07080C), tint = tint, reduced = reduced, modifier = Modifier.fillMaxSize())
        Column(
            Modifier
                .fillMaxSize()
                .windowInsetsPadding(WindowInsets.statusBars)
                .padding(horizontal = 22.dp, vertical = 20.dp),
            verticalArrangement = Arrangement.SpaceBetween,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text("Pasaporte KAZE", style = Kaze.type.title, color = c.text, modifier = Modifier.weight(1f))
                KazeButton("Cerrar", onClose, kind = KazeButtonKind.Ghost, minHeight = 40.dp)
            }
            Column(verticalArrangement = Arrangement.spacedBy(16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                KazeIdentityCard(
                    id = id,
                    art = art,
                    tint = tint,
                    dna = dna,
                    library = library,
                    flipped = flipped,
                    onToggleFlip = { flipped = !flipped },
                )
                Text("Toca la tarjeta para ver el frente o desliza arriba para cerrar.", style = Kaze.type.bodySmall, color = c.textMuted, textAlign = TextAlign.Center)
            }
            KazeButton("Ver mi ADN anime", onStats, modifier = Modifier.fillMaxWidth())
        }
    }
}

@Composable
private fun HubActionTile(
    title: String,
    subtitle: String,
    icon: ImageVector,
    tint: Color,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = Kaze.colors
    val haptics = LocalKazeHaptics.current
    val interaction = remember { MutableInteractionSource() }
    val shape = RoundedCornerShape(22.dp)
    Column(
        modifier
            .heightIn(min = 96.dp)
            .pressScale(interaction, 0.965f)
            .clip(shape)
            .background(c.surface)
            .border(1.dp, c.outline, shape)
            .clickable(interaction, null, role = Role.Button) {
                haptics.play(KazeHapticCue.TAP)
                onClick()
            }
            .padding(14.dp),
        verticalArrangement = Arrangement.SpaceBetween,
    ) {
        Box(
            Modifier.size(32.dp).clip(RoundedCornerShape(10.dp)).background(tint.copy(alpha = 0.14f)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(icon, null, tint = tint, modifier = Modifier.size(18.dp))
        }
        Spacer(Modifier.height(8.dp))
        Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(title, style = Kaze.type.titleSmall, color = c.text)
            Text(subtitle, style = Kaze.type.bodySmall, color = c.textMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun ProfileVersionCard(onSettings: () -> Unit) {
    val c = Kaze.colors
    val haptics = LocalKazeHaptics.current
    val shape = RoundedCornerShape(22.dp)
    Box(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 20.dp, vertical = 14.dp)
            .clip(shape)
            .background(c.surface)
            .border(1.dp, c.outline, shape)
            .clickable(role = Role.Button) {
                haptics.play(KazeHapticCue.TAP)
                onSettings()
            },
    ) {
        KazeWindMark(Modifier.align(Alignment.CenterEnd).offset(x = 14.dp).size(84.dp).alpha(0.32f))
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text("VERSIÓN DE KAZE", style = Kaze.type.overline, color = c.textMuted)
                Text(BuildConfig.VERSION_NAME, style = Kaze.type.display, color = c.text)
            }
            Box(
                Modifier
                    .clip(RoundedCornerShape(50))
                    .background(c.primary.copy(alpha = 0.16f))
                    .padding(horizontal = 12.dp, vertical = 5.dp),
            ) {
                Text("Buscar", style = Kaze.type.label, color = c.primary)
            }
        }
    }
}

/** Local (guest) profile editor. Signed-in users edit their backend profile instead. */
@Composable
fun EditLocalProfileScreen(onBack: () -> Unit, vm: ProfileViewModel = hiltViewModel()) {
    val prefs by vm.prefs.collectAsStateWithLifecycle()
    val dna by vm.dna.collectAsStateWithLifecycle()
    val p = prefs ?: return
    val haptics = LocalKazeHaptics.current
    var name by rememberSaveable { mutableStateOf(p.localDisplayName) }
    var bio by rememberSaveable { mutableStateOf(p.localBio) }
    var theme by rememberSaveable { mutableStateOf(p.profileTheme) }
    var genres by rememberSaveable { mutableStateOf(p.favoriteGenres) }
    var previewFlipped by remember { mutableStateOf(false) }
    val c = Kaze.colors
    val previewTint = theme?.let(KazePalettes::of)?.primary ?: c.primary
    val previewId = ProfileIdentity(
        displayName = name.ifBlank { "Invitado" },
        username = null,
        bio = bio,
        avatarUrl = null,
        bannerUrl = null,
        theme = theme,
        isGuest = true,
    )
    Column(Modifier.fillMaxSize().kazeAtmosphere(previewTint, focus = 0.85f).verticalScroll(rememberScrollState())) {
        KazeTopBar("Editar perfil", onBack, subtitle = "Perfil de invitado — se queda en este dispositivo")
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Text("Vista previa en vivo · toca para voltear", style = Kaze.type.overline, color = c.textMuted)
            KazeIdentityCard(
                id = previewId,
                art = null,
                tint = previewTint,
                dna = dna,
                library = null,
                flipped = previewFlipped,
                onToggleFlip = {
                    haptics.play(KazeHapticCue.CONFIRM)
                    previewFlipped = !previewFlipped
                },
            )
            Field("Nombre visible", name, { name = it.take(40) })
            Field("Biografía (${bio.length}/300)", bio, { bio = it.take(300) }, singleLine = false)
            Text("Color de tu perfil", style = Kaze.type.title, color = c.text)
            Text("Solo cambia cómo ven tu perfil. El tema de la app está en Ajustes → Apariencia.", style = Kaze.type.bodySmall, color = c.textMuted)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                KazeChip("Igual que la app", selected = theme == null, onClick = { haptics.play(KazeHapticCue.TICK); theme = null })
                KazeThemeId.entries.forEach { t -> KazeChip(t.label, selected = theme == t, onClick = { haptics.play(KazeHapticCue.TICK); theme = t }) }
            }
            Text("Géneros favoritos", style = Kaze.type.title, color = c.text)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                AniListCatalog.genres.forEach { g -> KazeChip(com.kaze.mobile.domain.model.genreLabel(g), selected = g in genres, onClick = { haptics.play(KazeHapticCue.TICK); genres = if (g in genres) genres - g else genres + g }) }
            }
            KazeButton("Guardar", {
                haptics.play(KazeHapticCue.CONFIRM)
                vm.saveLocal(name, bio, theme)
                vm.setFavoriteGenres(genres)
                onBack()
            }, modifier = Modifier.fillMaxWidth())
            KazeButton("Cancelar", onBack, kind = KazeButtonKind.Ghost, modifier = Modifier.fillMaxWidth())
        }
    }
}
