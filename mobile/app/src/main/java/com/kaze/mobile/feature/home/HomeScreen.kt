package com.kaze.mobile.feature.home

import com.kaze.mobile.data.backend.AuthState

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Theaters
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.kaze.mobile.core.common.KazeError
import com.kaze.mobile.core.designsystem.components.AnimeImage
import com.kaze.mobile.core.designsystem.components.ErrorState
import com.kaze.mobile.core.designsystem.components.HomeTopGlow
import com.kaze.mobile.core.designsystem.components.KazeButton
import com.kaze.mobile.core.designsystem.components.KazeButtonKind
import com.kaze.mobile.core.designsystem.components.KazeChip
import com.kaze.mobile.core.designsystem.components.KazeIconButton
import com.kaze.mobile.core.designsystem.components.KazeQuickAvatar
import com.kaze.mobile.core.designsystem.components.KazeWindMark
import com.kaze.mobile.core.designsystem.components.OfflineBanner
import com.kaze.mobile.core.designsystem.components.ProgressiveTopBlur
import com.kaze.mobile.core.designsystem.components.kazeGlass
import com.kaze.mobile.core.designsystem.components.kazeLaunchRise
import com.kaze.mobile.core.designsystem.components.rememberCollapseProgress
import com.kaze.mobile.core.designsystem.components.ScoreBadge
import com.kaze.mobile.core.designsystem.components.SectionHeader
import com.kaze.mobile.core.designsystem.components.SkeletonBlock
import com.kaze.mobile.core.designsystem.components.parseHexColor
import com.kaze.mobile.core.designsystem.components.kazeAmbientLight
import com.kaze.mobile.core.designsystem.components.artworkLight
import com.kaze.mobile.core.designsystem.motion.KazeMotion
import com.kaze.mobile.core.designsystem.motion.rememberRevealSeenState
import com.kaze.mobile.core.designsystem.theme.Kaze
import com.kaze.mobile.core.designsystem.theme.LocalAmbientEffects
import com.kaze.mobile.core.designsystem.theme.Ornament
import com.kaze.mobile.core.text.SafeRichText
import com.kaze.mobile.domain.model.Anime
import com.kaze.mobile.feature.player.PlayerLauncher
import com.kaze.mobile.feature.player.PlaybackRequest
import com.kaze.mobile.feature.player.openExternalUrl
import com.kaze.mobile.ui.components.WideEpisodeCard
import com.kaze.mobile.ui.components.animeRail
import kotlinx.coroutines.delay
import java.util.concurrent.TimeUnit
import kotlin.math.absoluteValue

@Composable
fun HomeScreen(
    onOpenAnime: (Anime, String?) -> Unit,
    onSearch: () -> Unit,
    onNotifications: () -> Unit,
    onSeasonal: () -> Unit,
    onSeeAll: (genre: String?) -> Unit,
    friendsSection: @Composable () -> Unit = {},
    vm: HomeViewModel = hiltViewModel(),
    hideBrandMark: Boolean = false,
    onBrandPositioned: ((Rect) -> Unit)? = null,
    avatarUrl: String? = null,
    displayName: String = "Invitado",
    pendingAlerts: Int = 0,
    onOpenProfileMenu: (() -> Unit)? = null,
) {
    val catalog by vm.catalog.collectAsStateWithLifecycle()
    val auth by vm.authState.collectAsStateWithLifecycle()
    val signedIn = auth is AuthState.SignedIn
    val cont by vm.continueWatching.collectAsStateWithLifecycle()
    val library by vm.libraryIds.collectAsStateWithLifecycle()
    val recommended by vm.recommended.collectAsStateWithLifecycle()
    val favGenre by vm.favoriteGenre.collectAsStateWithLifecycle()
    val because by vm.becauseYouLiked.collectAsStateWithLifecycle()
    val online by vm.isOnline.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val data = catalog.data?.takeUnless { !signedIn && it.fromCache }
    val error = catalog.error
    val showCatalog = data != null || error == null
    val listState = rememberLazyListState()
    val seenState = rememberRevealSeenState()
    val topBarCollapse by rememberCollapseProgress(listState, enterDp = 120.dp, exitDp = 64.dp)
    val heroHeight = (504f + (LocalDensity.current.fontScale - 1f).coerceIn(0f, 1.4f) * 164f).dp

    val c = Kaze.colors
    PullToRefreshBox(isRefreshing = catalog.loading && data != null, onRefresh = vm::refresh, modifier = Modifier.fillMaxSize().background(c.background)) {
        Box(Modifier.fillMaxSize()) {
            HomeTopGlow(
                leftUrl = data?.trending?.getOrNull(0)?.bannerUrl ?: data?.trending?.getOrNull(0)?.coverUrl,
                leftSeed = parseHexColor(data?.trending?.getOrNull(0)?.color),
                rightUrl = data?.trending?.getOrNull(1)?.bannerUrl ?: data?.trending?.getOrNull(1)?.coverUrl,
                rightSeed = parseHexColor(data?.trending?.getOrNull(1)?.color),
                visibility = {
                    if (listState.firstVisibleItemIndex > 0) 0f
                    else (1f - listState.firstVisibleItemScrollOffset / 520f).coerceIn(0f, 1f)
                },
                modifier = Modifier.fillMaxWidth().height(340.dp),
            )
            LazyColumn(
                state = listState,
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(bottom = 148.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                item(key = "hero", contentType = "hero") {
                    if (data != null && data.trending.isNotEmpty()) {
                        HeroCarousel(
                            items = data.trending.take(6),
                            inLibrary = { signedIn && library.containsKey(it) },
                            onOpen = { onOpenAnime(it, "hero-${it.id}") },
                            onToggleList = if (signedIn) vm::toggleInList else null,
                            onTrailer = { a -> a.trailer?.url?.let(context::openExternalUrl) },
                            scrollOffset = { if (listState.firstVisibleItemIndex == 0) listState.firstVisibleItemScrollOffset else 2000 },
                            modifier = Modifier.fillMaxWidth().height(heroHeight).kazeLaunchRise(0),
                        )
                    } else if (catalog.loading) {
                        SkeletonBlock(Modifier.fillMaxWidth().height(heroHeight), shape = androidx.compose.ui.graphics.RectangleShape)
                    }
                }
                if (data != null && (!online || (data.fromCache && error != null))) item(key = "offline") { OfflineBanner() }
                if (data == null && error != null) {
                    item(key = "error") {
                        Column(Modifier.windowInsetsPadding(WindowInsets.statusBars).padding(start = 20.dp, end = 20.dp, top = 80.dp)) {
                            val message = if (error is KazeError.Offline) "Conéctate a internet para cargar el catálogo de anime." else error.userMessage
                            ErrorState(message, Modifier.kazeGlass(Kaze.style.cardShape), onRetry = vm::refresh, offline = error is KazeError.Offline)
                        }
                    }
                }

                if (signedIn && cont.isNotEmpty()) {
                    item(key = "continue-h") { SectionHeader("Continuar viendo", subtitle = "Sigue donde lo dejaste", index = 1, modifier = Modifier.kazeLaunchRise(1)) }
                    item(key = "continue") {
                        LazyRow(
                            contentPadding = PaddingValues(horizontal = 20.dp),
                            horizontalArrangement = Arrangement.spacedBy(14.dp),
                            modifier = Modifier.kazeLaunchRise(1),
                        ) {
                            items(cont, key = { "cw-${it.animeId}" }) { p ->
                                val a = Anime(id = p.animeId, title = p.animeTitle, coverUrl = p.coverUrl, bannerUrl = p.bannerUrl)
                                WideEpisodeCard(
                                    a, "EP ${p.episode} · ${remaining(p.durationMs - p.positionMs)} restante",
                                    onClick = { PlayerLauncher.launch(context, PlaybackRequest(p.animeId, p.episode, p.animeTitle, p.coverUrl, p.bannerUrl, null)) },
                                    progress = p.fraction,
                                )
                            }
                        }
                    }
                }

                animeRail("trending", "Tendencias del momento", data?.trending?.drop(6)?.ifEmpty { data.trending } ?: if (catalog.error == null) null else emptyList(),
                    onOpenAnime, subtitle = "Lo más visto de la semana", index = 2, onSeeAll = { onSeeAll(null) }, seenState = seenState, launchOrder = 2)
                if (showCatalog) animeRail("season", "Populares de la temporada", data?.popularSeason, onOpenAnime, index = 3, onSeeAll = onSeasonal, seenState = seenState)

                recommended?.takeIf { signedIn }?.let { recs ->
                    if (recs.isNotEmpty()) animeRail(
                        "foryou", "Recomendado para ti", recs.map { it.anime }, onOpenAnime,
                        subtitle = recs.first().reason, index = 4,
                        captionFor = { a -> recs.firstOrNull { it.anime.id == a.id }?.reason?.removePrefix("Recommended because ") },
                        seenState = seenState,
                    ) else item(key = "foryou-empty") { PersonalizeHint() }
                }

                data?.recentlyReleased?.takeIf { it.isNotEmpty() }?.let { slots ->
                    item(key = "recent-h") { SectionHeader("Estrenos recientes", subtitle = "Episodios emitidos en los últimos 7 días", index = 5) }
                    item(key = "recent") {
                        LazyRow(contentPadding = PaddingValues(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                            items(slots, key = { "rr-${it.anime.id}" }) { s ->
                                WideEpisodeCard(s.anime, "EP ${s.episode} · ${ago(s.airingAt)}", onClick = { onOpenAnime(s.anime, null) })
                            }
                        }
                    }
                }
                if (showCatalog) {
                    animeRail("top", "Mejor valorados", data?.highestRated?.take(10), onOpenAnime, index = 6, ranked = true, seenState = seenState)
                    animeRail("gems", "Joyas ocultas", data?.hiddenGems, onOpenAnime, subtitle = "Amados por quienes los descubrieron", index = 7, seenState = seenState)
                    animeRail("upcoming", "Próximos estrenos", data?.upcoming, onOpenAnime, subtitle = "Próxima temporada", index = 8,
                        captionFor = { it.seasonLabel ?: "Próximamente" }, seenState = seenState)
                }
                favGenre?.takeIf { signedIn }?.let { rail ->
                    animeRail("genre", rail.title, rail.items, onOpenAnime, subtitle = rail.subtitle, index = 9, onSeeAll = { onSeeAll(rail.rawGenre) }, seenState = seenState)
                }
                if (signedIn) item(key = "friends") { friendsSection() }
                because?.takeIf { signedIn }?.let { animeRail("because", it.title, it.items, onOpenAnime, subtitle = it.subtitle, index = 11, seenState = seenState) }
                if (showCatalog) animeRail("favs", "Favoritos de la comunidad", data?.communityFavorites, onOpenAnime, subtitle = "Los más favoritos de todos los tiempos", index = 12, seenState = seenState)
                if (data != null) item(key = "attribution") {
                    Text(
                        "Datos del catálogo de AniList · " + if (data.fromCache) "copia guardada" else "en vivo",
                        style = Kaze.type.bodySmall, color = Kaze.colors.textMuted,
                        modifier = Modifier.padding(20.dp).windowInsetsPadding(WindowInsets.navigationBars),
                    )
                }
            }
        }

        HomeTopBar(
            onSearch, onNotifications,
            collapseProgress = { topBarCollapse },
            hideBrandMark = hideBrandMark,
            onBrandPositioned = onBrandPositioned,
            avatarUrl = avatarUrl,
            displayName = displayName,
            pendingAlerts = pendingAlerts,
            onOpenProfileMenu = onOpenProfileMenu,
        )
    }
}

@Composable
private fun PersonalizeHint() {
    Column(Modifier.padding(horizontal = 20.dp)) {
        SectionHeader("Recomendado para ti", index = 4)
        Text(
            "Agrega o califica animes para que KAZE personalice tus recomendaciones según tus gustos.",
            style = Kaze.type.body, color = Kaze.colors.textMuted, modifier = Modifier.padding(horizontal = 20.dp),
        )
    }
}

@Composable
private fun HomeTopBar(
    onSearch: () -> Unit,
    onNotifications: () -> Unit,
    collapseProgress: () -> Float,
    hideBrandMark: Boolean,
    onBrandPositioned: ((Rect) -> Unit)?,
    avatarUrl: String?,
    displayName: String,
    pendingAlerts: Int,
    onOpenProfileMenu: (() -> Unit)?,
) {
    val c = Kaze.colors
    val actionSurface = if (c.isLight) c.surface.copy(alpha = 0.88f) else c.scrim.copy(alpha = 0.62f)
    Box(Modifier.fillMaxWidth()) {
        ProgressiveTopBlur(
            collapseProgress = collapseProgress,
            height = 104.dp,
            modifier = Modifier.matchParentSize(),
        )
        Row(
            Modifier
                .fillMaxWidth()
                .windowInsetsPadding(WindowInsets.statusBars)
                .padding(horizontal = 16.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            KazeWindMark(
                Modifier.size(28.dp)
                    .graphicsLayer { alpha = if (hideBrandMark) 0f else 1f }
                    .then(if (onBrandPositioned == null) Modifier else Modifier.onGloballyPositioned { onBrandPositioned(it.boundsInRoot()) }),
            )
            Spacer(Modifier.width(6.dp))
            Text(
                "KAZE",
                style = Kaze.type.headline.copy(fontWeight = FontWeight.Black),
                color = if (Kaze.style.ornament == Ornament.EDITORIAL) c.text else c.primary,
                modifier = Modifier.semantics { heading() },
            )
            Text(" 風", style = Kaze.type.title, color = c.accent)
            Spacer(Modifier.weight(1f))
            KazeIconButton(Icons.Filled.Search, "Buscar anime", onSearch, background = actionSurface)
            Spacer(Modifier.width(4.dp))
            Box {
                KazeIconButton(Icons.Filled.Notifications, "Notificaciones", onNotifications, background = actionSurface)
                if (pendingAlerts > 0) {
                    Box(
                        Modifier
                            .align(Alignment.TopEnd)
                            .padding(top = 9.dp, end = 9.dp)
                            .size(9.dp)
                            .clip(CircleShape)
                            .background(c.accent),
                    )
                }
            }
            if (onOpenProfileMenu != null) {
                Spacer(Modifier.width(6.dp))
                KazeQuickAvatar(
                    avatarUrl = avatarUrl,
                    displayName = displayName,
                    hasBadge = pendingAlerts > 0,
                    onClick = onOpenProfileMenu,
                    size = 36.dp,
                )
            }
        }
    }
}

/** Signature interaction #1 — cinematic hero: parallax art, theme-specific title choreography, auto-advance. */
@Composable
private fun HeroCarousel(
    items: List<Anime>,
    inLibrary: (Int) -> Boolean,
    onOpen: (Anime) -> Unit,
    onToggleList: ((Anime) -> Unit)?,
    onTrailer: (Anime) -> Unit,
    scrollOffset: () -> Int,
    modifier: Modifier = Modifier,
) {
    val pager = rememberPagerState { items.size }
    val reduced = Kaze.reducedMotion
    LaunchedEffect(pager, reduced, items.size) {
        if (reduced || items.size < 2) return@LaunchedEffect
        while (true) {
            delay(7_000)
            if (!pager.isScrollInProgress) {
                pager.animateScrollToPage((pager.currentPage + 1) % items.size, animationSpec = tween(KazeMotion.Ambient))
            }
        }
    }
    val c = Kaze.colors
    val current = items.getOrNull(pager.currentPage) ?: return
    val artColor = remember(current.color) { parseHexColor(current.color) }
    val ambient = LocalAmbientEffects.current
    val glow by artworkLight(current.bannerUrl?.takeIf { it.isNotBlank() } ?: current.coverUrl, artColor, c.secondary)
    Box(modifier.clipToBounds().background(c.background)) {
        HorizontalPager(pager, Modifier.fillMaxSize(), key = { items[it].id }) { page ->
            val a = items[page]
            Box(
                Modifier.fillMaxSize().clickable(onClickLabel = "Abrir ${a.displayTitle}") { onOpen(a) }
            ) {
                AnimeImage(
                    a.bannerUrl?.takeIf { it.isNotBlank() } ?: a.coverUrl, null,
                    Modifier.fillMaxWidth().fillMaxHeight(0.88f).graphicsLayer {
                        if (!reduced) {
                            val offset = pager.pageOffset(page)
                            translationX = offset * size.width * 0.16f
                            translationY = scrollOffset().coerceAtMost(520) * 0.16f
                            val scale = 1.045f - (offset.absoluteValue.coerceAtMost(1f) * 0.025f)
                            scaleX = scale
                            scaleY = scale
                        }
                    },
                    placeholderColor = parseHexColor(a.color),
                )
            }
        }
        if (ambient) Box(Modifier.fillMaxSize().kazeAmbientLight(glow, if (c.isLight) 0.15f else 0.28f, centerX = 0.91f, centerY = 0.61f))
        Box(
            Modifier.fillMaxSize().background(
                Brush.verticalGradient(
                    0f to c.background.copy(alpha = if (c.isLight) 0.84f else 0.61f),
                    0.15f to c.background.copy(alpha = if (c.isLight) 0.47f else 0.41f),
                    0.27f to Color.Transparent,
                    0.39f to c.background.copy(alpha = if (c.isLight) 0.66f else 0.33f),
                    0.56f to c.background.copy(alpha = if (c.isLight) 0.96f else 0.88f),
                    0.82f to c.background,
                    1f to c.background,
                ),
            ),
        )
        Column(Modifier.align(Alignment.BottomStart).fillMaxWidth().padding(horizontal = 20.dp, vertical = 12.dp)) {
            AnimatedContent(
                targetState = current,
                transitionSpec = {
                    if (reduced) fadeIn(tween(0)) togetherWith fadeOut(tween(0))
                    else (slideInVertically(tween(KazeMotion.Controls)) { it / 16 } + fadeIn(tween(KazeMotion.Controls))) togetherWith
                        fadeOut(tween(KazeMotion.Micro))
                },
                label = "hero-title",
            ) { a ->
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        "En tendencia" + (a.seasonLabel?.let { " · $it" } ?: ""),
                        style = Kaze.type.overline, color = c.accentText,
                    )
                    Text(
                        a.displayTitle,
                        style = Kaze.type.display,
                        color = c.text,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.semantics { heading() },
                    )
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        ScoreBadge(a.score)
                        Text(listOfNotNull(a.formatLabel, a.episodes?.let { if (it == 1) "1 episodio" else "$it episodios" }, a.studios.firstOrNull()).joinToString(" · "), style = Kaze.type.bodySmall, color = c.textMuted, maxLines = 1)
                    }
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp), maxLines = 1) {
                        a.genres.take(3).forEach { KazeChip(com.kaze.mobile.domain.model.genreLabel(it)) }
                    }
                    val synopsis = remember(a.id) { SafeRichText.htmlToPlain(a.description) }
                    if (synopsis.isNotEmpty()) Text(synopsis, style = Kaze.type.bodySmall, color = c.text.copy(alpha = 0.80f), maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
            Spacer(Modifier.height(14.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                KazeButton("Ver ficha", { onOpen(current) }, icon = Icons.Filled.PlayArrow, modifier = Modifier.weight(1f))
                if (onToggleList != null) {
                    val listed = inLibrary(current.id)
                    KazeButton(if (listed) "En mi lista" else "Mi lista", { onToggleList(current) }, icon = if (listed) Icons.Filled.Check else Icons.Filled.Add, kind = KazeButtonKind.Secondary)
                }
                if (current.trailer?.url != null) KazeIconButton(Icons.Filled.Theaters, "Ver tráiler", { onTrailer(current) }, background = c.surfaceHigh)
            }
            Spacer(Modifier.height(14.dp))
            PagerDots(pager, items.size)
        }
    }
}

@Composable
private fun PagerDots(pager: PagerState, count: Int) {
    val c = Kaze.colors
    val reduced = Kaze.reducedMotion
    Row(
        Modifier.fillMaxWidth().semantics { contentDescription = "Destacado ${pager.currentPage + 1} de $count" },
        horizontalArrangement = Arrangement.Center,
    ) {
        repeat(count) { i ->
            val selected = pager.currentPage == i
            val w by animateDpAsState(if (selected) 22.dp else 6.dp, if (reduced) tween(0) else spring(0.9f, Spring.StiffnessMediumLow), label = "dot")
            Box(
                Modifier.padding(horizontal = 3.dp).height(6.dp).width(w).clip(CircleShape)
                    .background(if (selected) c.primary else c.text.copy(alpha = 0.3f))
            )
        }
    }
}

private fun PagerState.pageOffset(page: Int): Float = (currentPage - page) + currentPageOffsetFraction

private fun remaining(ms: Long): String {
    val m = TimeUnit.MILLISECONDS.toMinutes(ms.coerceAtLeast(0))
    return if (m < 1) "<1 min" else "$m min"
}

private fun ago(epochSec: Long): String {
    val diff = System.currentTimeMillis() / 1000 - epochSec
    return when {
        diff < 3600 -> "Hace ${(diff / 60).coerceAtLeast(1)} min"
        diff < 86_400 -> "Hace ${diff / 3600} h"
        else -> "Hace ${diff / 86_400} d"
    }
}
