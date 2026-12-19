package com.kaze.mobile.feature.discover

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.filled.Casino
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Bolt
import androidx.compose.material.icons.filled.DarkMode
import androidx.compose.material.icons.filled.Explore
import androidx.compose.material.icons.filled.FavoriteBorder
import androidx.compose.material.icons.filled.Spa
import androidx.compose.material.icons.filled.WbSunny
import androidx.compose.material.icons.filled.WaterDrop
import androidx.compose.material.icons.filled.Undo
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil3.SingletonImageLoader
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.toBitmap
import com.kaze.mobile.core.common.KazeError
import com.kaze.mobile.core.designsystem.components.AnimeImage
import com.kaze.mobile.core.designsystem.components.EmptyState
import com.kaze.mobile.core.designsystem.components.ErrorState
import com.kaze.mobile.core.designsystem.components.KazeButton
import com.kaze.mobile.core.designsystem.components.KazeCard
import com.kaze.mobile.core.designsystem.components.KazeChip
import com.kaze.mobile.core.designsystem.components.KazeIconButton
import com.kaze.mobile.core.designsystem.components.KazeSpinner
import com.kaze.mobile.core.designsystem.components.KazeTopBar
import com.kaze.mobile.core.designsystem.components.kazeAtmosphere
import com.kaze.mobile.core.designsystem.components.kazeGlass
import com.kaze.mobile.core.designsystem.components.ScoreBadge
import com.kaze.mobile.core.designsystem.components.kazeAmbientLight
import com.kaze.mobile.core.designsystem.components.SkeletonBlock
import com.kaze.mobile.core.designsystem.components.parseHexColor
import com.kaze.mobile.core.designsystem.motion.staggeredReveal
import com.kaze.mobile.core.designsystem.motion.KazeMotion
import com.kaze.mobile.core.designsystem.theme.Kaze
import com.kaze.mobile.core.designsystem.theme.LocalAmbientEffects
import com.kaze.mobile.domain.model.AniListCatalog
import com.kaze.mobile.domain.model.Anime
import com.kaze.mobile.domain.model.AnimeSeason
import com.kaze.mobile.domain.model.SearchSort
import com.kaze.mobile.domain.model.prettyEnum
import com.kaze.mobile.domain.recommendation.Mood
import com.kaze.mobile.ui.components.AnimeListRow
import com.kaze.mobile.ui.components.PosterCard
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

// =============================== Seasonal ===============================

@Composable
fun SeasonalScreen(onBack: () -> Unit, onOpenAnime: (Anime, String?) -> Unit, columns: Int, vm: SeasonalViewModel = hiltViewModel()) {
    val s by vm.state.collectAsStateWithLifecycle()
    val c = Kaze.colors
    val grid = rememberLazyGridState()
    val nearEnd by remember { derivedStateOf { (grid.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0) >= grid.layoutInfo.totalItemsCount - 6 } }
    LaunchedEffect(nearEnd) { if (nearEnd) vm.loadMore() }

    Column(Modifier.fillMaxSize()) {
        KazeTopBar("Temporadas", onBack)
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            KazeIconButton(Icons.AutoMirrored.Filled.ArrowBack, "Temporada anterior", vm::previous)
            AnimatedContent(s.season to s.year, Modifier.weight(1f), label = "season") { (season, year) ->
                Text("${season.spanishLabel} $year", style = Kaze.type.headline, color = c.text, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
            }
            KazeIconButton(Icons.AutoMirrored.Filled.ArrowForward, "Próxima temporada", vm::next)
        }
        LazyRow(contentPadding = PaddingValues(horizontal = 16.dp, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            items(AnimeSeason.entries) { season -> KazeChip(season.spanishLabel, selected = s.season == season, onClick = { vm.select(season) }) }
            item { Spacer(Modifier.width(12.dp)) }
            items(listOf(null, "TV", "MOVIE", "ONA", "OVA")) { f -> KazeChip(f?.let(::prettyEnum) ?: "All formats", selected = s.format == f, onClick = { vm.setFormat(f) }) }
            item { Spacer(Modifier.width(12.dp)) }
            items(listOf(SearchSort.POPULARITY_DESC, SearchSort.SCORE_DESC, SearchSort.TRENDING_DESC)) { so -> KazeChip(so.label, selected = s.sort == so, onClick = { vm.setSort(so) }) }
        }
        when {
            s.error != null && s.items.isEmpty() -> ErrorState(s.error!!.userMessage, onRetry = vm::retry, offline = s.error is KazeError.Offline)
            !s.loading && s.items.isEmpty() -> EmptyState("Nothing announced yet", "AniList has no titles for this season with these filters.")
            else -> LazyVerticalGrid(
                GridCells.Fixed(columns), state = grid,
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 120.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(18.dp),
            ) {
                itemsIndexed(s.items, key = { _, a -> a.id }) { i, a ->
                    PosterCard(a, { onOpenAnime(a, "seasonal-${a.id}") }, Modifier.staggeredReveal(i % 12), width = null, sharedKey = "seasonal-${a.id}",
                        caption = a.nextAiringAt?.let { "Ep ${a.nextEpisode} airs soon" } ?: listOfNotNull(a.formatLabel, a.studios.firstOrNull()).joinToString(" · "))
                }
                if (s.loading) {
                    if (s.items.isEmpty()) items(columns * 3) { SkeletonBlock(Modifier.fillMaxWidth().aspectRatio(0.7f)) }
                    else item(span = { GridItemSpan(maxLineSpan) }) { Box(Modifier.fillMaxWidth().padding(20.dp), contentAlignment = Alignment.Center) { KazeSpinner() } }
                }
            }
        }
    }
}

// =============================== Mood Explorer ===============================

private val AnimeSeason.spanishLabel: String
    get() = when (this) {
        AnimeSeason.WINTER -> "Invierno"
        AnimeSeason.SPRING -> "Primavera"
        AnimeSeason.SUMMER -> "Verano"
        AnimeSeason.FALL -> "Otoño"
    }

@Composable
fun MoodScreen(onBack: () -> Unit, onOpenAnime: (Anime, String?) -> Unit, vm: MoodViewModel = hiltViewModel()) {
    val s by vm.state.collectAsStateWithLifecycle()
    val c = Kaze.colors
    val ambient = LocalAmbientEffects.current
    val largeText = LocalDensity.current.fontScale > 1.2f
    androidx.compose.foundation.lazy.LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 120.dp)) {
        item { KazeTopBar("Explorador de emociones", onBack, subtitle = "¿Cómo quieres sentirte esta noche?") }
        item {
            FlowRow(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp), maxItemsInEachRow = if (largeText) 2 else 3) {
                Mood.entries.forEach { m ->
                    val isSelected = s.mood == m
                    val (icon, tint) = when (m) {
                        Mood.ROMANTIC -> Icons.Filled.FavoriteBorder to Color(0xFFDC6489)
                        Mood.EMOTIONAL -> Icons.Filled.WaterDrop to Color(0xFF5F83BD)
                        Mood.RELAXING -> Icons.Filled.Spa to Color(0xFF58A493)
                        Mood.EXCITING -> Icons.Filled.Bolt to Color(0xFFD98453)
                        Mood.MYSTERIOUS -> Icons.Filled.AutoAwesome to Color(0xFF9A75D0)
                        Mood.DARK -> Icons.Filled.DarkMode to Color(0xFF796BC1)
                        Mood.COMFORTING -> Icons.Filled.WbSunny to Color(0xFFBA8C50)
                        Mood.EPIC -> Icons.Filled.Explore to Color(0xFF608BC4)
                    }
                    Box(
                        Modifier.weight(1f).heightIn(min = 94.dp).clip(Kaze.style.cardShape).background(c.surface)
                            .then(if (ambient) Modifier.kazeAmbientLight(tint, if (c.isLight) 0.13f else 0.30f) else Modifier)
                            .then(if (isSelected) Modifier.border(1.dp, c.primary, Kaze.style.cardShape) else Modifier)
                            .clickable(role = Role.Button, onClickLabel = "Elegir ${m.label}") { vm.pick(m) }
                            .semantics { selected = isSelected },
                    ) {
                        Icon(icon, null, tint = tint.copy(alpha = 0.21f),
                            modifier = Modifier.align(Alignment.TopEnd).offset(x = 8.dp, y = (-5).dp).size(58.dp))
                        Column(Modifier.align(Alignment.BottomStart).padding(9.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Icon(icon, null, tint = if (isSelected) c.accentText else c.textMuted, modifier = Modifier.size(20.dp))
                            Text(m.label, style = Kaze.type.bodySmall, color = c.text)
                        }
                    }
                }
            }
        }
        val mood = s.mood
        if (mood == null) {
            item { EmptyState("Elige un estado de ánimo", "Cada estado se traduce a géneros y etiquetas de AniList. Te mostraremos exactamente cuáles.") }
        } else {
            item {
                KazeCard(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("Por qué estas recomendaciones", style = Kaze.type.overline, color = c.accentText)
                        Text(mood.explanation, style = Kaze.type.body, color = c.text)
                        Text(
                            "Géneros: ${mood.genres.joinToString { com.kaze.mobile.domain.model.genreLabel(it) }}" + (if (mood.tags.isNotEmpty() && !s.relaxed) " · Etiquetas: ${mood.tags.joinToString()}" else "") +
                                (if (mood.excluded.isNotEmpty()) " · Excluyendo: ${mood.excluded.joinToString { com.kaze.mobile.domain.model.genreLabel(it) }}" else ""),
                            style = Kaze.type.bodySmall, color = c.textMuted,
                        )
                        if (s.relaxed) Text("Pocos títulos coincidieron con la etiqueta, así que ampliamos solo a los géneros.", style = Kaze.type.bodySmall, color = c.warning)
                    }
                }
            }
            when {
                s.loading -> item { Box(Modifier.fillMaxWidth().padding(32.dp), contentAlignment = Alignment.Center) { KazeSpinner() } }
                s.error != null -> item { ErrorState(s.error!!.userMessage, onRetry = { vm.pick(mood) }) }
                else -> items(s.items, key = { it.id }) { a ->
                    AnimeListRow(a, { onOpenAnime(a, "mood-${a.id}") }, sharedKey = "mood-${a.id}",
                        trailing = "Coincide con ${(a.genres intersect mood.genres).joinToString { com.kaze.mobile.domain.model.genreLabel(it) }.ifEmpty { mood.label.lowercase() }}")
                }
            }
        }
    }
}

// =============================== Anime Roulette ===============================

private val SpinEasing = CubicBezierEasing(0.08f, 0.82f, 0.17f, 1f)

/** Signature interaction #4 — a decelerating poster reel that lands on a genuinely random pick. */
@Composable
fun RouletteScreen(onBack: () -> Unit, onOpenAnime: (Anime, String?) -> Unit, vm: RouletteViewModel = hiltViewModel()) {
    val s by vm.state.collectAsStateWithLifecycle()
    val c = Kaze.colors
    val reduced = Kaze.reducedMotion
    val offset = remember { Animatable(0f) }
    var lastCompletedSpin by rememberSaveable { mutableIntStateOf(-1) }

    val context = androidx.compose.ui.platform.LocalContext.current
    val posterWidth = 132.dp
    val posterPixels = with(LocalDensity.current) { posterWidth.roundToPx().coerceAtLeast(1) }
    val reel = remember(s.pool, s.winnerIndex) {
        val winner = s.winnerIndex
        if (winner == null || s.pool.isEmpty()) emptyList()
        else (minOf(s.pool.size, 10) - 1 downTo 0).map { distance ->
            s.pool[(winner + s.pool.size - distance) % s.pool.size]
        }
    }
    val covers = remember(reel, posterPixels) { mutableStateMapOf<Int, ImageBitmap>() }
    LaunchedEffect(s.spinId, reel, reduced, posterPixels) {
        if (reel.isEmpty()) return@LaunchedEffect
        val target = (reel.size * 2 + reel.lastIndex).toFloat()
        val skipSpin = reduced || lastCompletedSpin == s.spinId
        offset.snapTo(if (skipSpin) target else 0f)
        val priority = (listOf(reel.lastIndex, 0) + reel.indices).distinct()
        val loader = SingletonImageLoader.get(context)
        val permits = Semaphore(4)
        coroutineScope {
            val downloads = priority.map { index ->
                async {
                    val anime = reel[index]
                    val url = anime.previewCoverUrl ?: anime.coverUrl ?: return@async
                    permits.withPermit {
                        val request = ImageRequest.Builder(context).data(url)
                            .size(posterPixels, (posterPixels / 0.7f).roundToInt()).build()
                        val result = withTimeoutOrNull(3500) { loader.execute(request) } as? SuccessResult
                        result?.let { covers[anime.id] = it.image.toBitmap().asImageBitmap() }
                    }
                }
            }
            // Las demás portadas siguen cargándose durante el giro sin volver a solicitarse al entrar en pantalla.
            withTimeoutOrNull(520) { downloads.take(if (skipSpin) 1 else 3).awaitAll() }
            if (!skipSpin) offset.animateTo(target, tween(1900, easing = SpinEasing))
            lastCompletedSpin = s.spinId
        }
    }

    val winner = s.winnerIndex?.let { s.pool.getOrNull(it) }
    val tint = parseHexColor(winner?.color) ?: c.secondary
    Column(
        Modifier.fillMaxSize().kazeAtmosphere(c.secondary, focus = 0.48f)
            .verticalScroll(rememberScrollState()).padding(bottom = 28.dp),
    ) {
        KazeTopBar("Ruleta de anime", onBack)
        Box(
            Modifier.fillMaxWidth().padding(horizontal = 12.dp).height(260.dp).kazeGlass(Kaze.style.cardShape, tint),
            contentAlignment = Alignment.Center,
        ) {
            val itemW = posterWidth
            val pxW = with(LocalDensity.current) { itemW.toPx() }
            if (reel.isEmpty()) {
                Text(if (s.loading) "Buscando animes…" else "Elige filtros y gira la ruleta", style = Kaze.type.title, color = c.textMuted)
            } else {
                val center = offset.value
                val first = floor(center).toInt() - 3
                for (i in first..first + 6) {
                    if (i < 0) continue
                    key(i) {
                    val a = reel[i % reel.size]
                    val dx = (i - center) * pxW * 1.08f
                    val dist = kotlin.math.abs(i - center)
                    Box(
                        Modifier
                            .width(itemW).aspectRatio(0.7f)
                            .graphicsLayer {
                                translationX = dx
                                val sc = 1f - (dist * 0.16f).coerceAtMost(0.4f)
                                scaleX = sc; scaleY = sc
                                alpha = 1f - (dist * 0.25f).coerceAtMost(0.75f)
                                rotationY = (i - center).coerceIn(-3f, 3f) * -7f
                                cameraDistance = 14f * density
                            }
                            .clip(Kaze.style.posterShape)
                            .background(parseHexColor(a.color) ?: c.surfaceHigh),
                        contentAlignment = Alignment.Center,
                    ) {
                        val cover = covers[a.id]
                        if (cover != null) Image(cover, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
                        else Text(
                            a.displayTitle, Modifier.background(c.background.copy(alpha = 0.80f)).padding(8.dp),
                            style = Kaze.type.label, color = c.text, maxLines = 3,
                            overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center,
                        )
                    }
                    }
                }
                // Selection frame
                Box(
                    Modifier.width(itemW + 10.dp).aspectRatio(0.7f)
                        .border(2.dp, c.primary.copy(alpha = 0.72f), Kaze.style.posterShape)
                )
            }
        }

        AnimatedContent(
            targetState = if (lastCompletedSpin == s.spinId) winner else null,
            transitionSpec = {
                fadeIn(tween(if (reduced) 0 else KazeMotion.Controls)) togetherWith fadeOut(tween(if (reduced) 0 else KazeMotion.Micro))
            },
            label = "winner",
        ) { w ->
            if (w != null) {
                KazeCard(Modifier.fillMaxWidth().padding(16.dp).semantics { liveRegion = LiveRegionMode.Polite }, onClick = { onOpenAnime(w, null) }, onClickLabel = "Abrir ${w.displayTitle}") {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("Resultado del sorteo", style = Kaze.type.overline, color = c.accentText)
                        Text(w.displayTitle, style = Kaze.type.headline, color = c.text)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                            ScoreBadge(w.score)
                            Text(listOfNotNull(w.formatLabel, w.seasonLabel, w.episodes?.let { if (it == 1) "1 episodio" else "$it episodios" }).joinToString(" · "), style = Kaze.type.bodySmall, color = c.textMuted)
                        }
                        Text(w.genres.joinToString(" · ") { com.kaze.mobile.domain.model.genreLabel(it) }, style = Kaze.type.bodySmall, color = c.textMuted)
                    }
                }
            } else Spacer(Modifier.height(1.dp))
        }

        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            KazeButton(if (reel.isEmpty()) "Girar" else "Volver a girar", vm::spin, icon = Icons.Filled.Casino, loading = s.loading, modifier = Modifier.fillMaxWidth())
            s.error?.let { Text(it.userMessage, style = Kaze.type.bodySmall, color = c.error) }
            Text("Géneros", style = Kaze.type.title, color = c.text)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                AniListCatalog.genres.filterNot { it == "Ecchi" }.forEach { g -> KazeChip(com.kaze.mobile.domain.model.genreLabel(g), selected = g in s.genres, onClick = { vm.toggleGenre(g) }) }
            }
            Text("Formato", style = Kaze.type.title, color = c.text)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                listOf(null, "TV", "MOVIE", "ONA").forEach { f -> KazeChip(when (f) { null -> "Todos"; "MOVIE" -> "Película"; else -> f }, selected = s.format == f, onClick = { vm.setFormat(f) }) }
            }
            Text("Calificación mínima", style = Kaze.type.title, color = c.text)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                listOf(null, 60, 70, 80).forEach { m -> KazeChip(m?.let { "$it%+" } ?: "Cualquiera", selected = s.minScore == m, onClick = { vm.setMinScore(m) }) }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Omitir animes de mi biblioteca", style = Kaze.type.body, color = c.text, modifier = Modifier.weight(1f))
                Switch(s.excludeOwned, vm::setExcludeOwned, colors = SwitchDefaults.colors(checkedTrackColor = c.primary))
            }
            Spacer(Modifier.height(100.dp))
        }
    }
}

// =============================== Similarity Explorer ===============================

@Composable
fun SimilarityScreen(onBack: () -> Unit, onOpenAnime: (Anime, String?) -> Unit, vm: SimilarityViewModel = hiltViewModel()) {
    val s by vm.state.collectAsStateWithLifecycle()
    val c = Kaze.colors
    val reduced = Kaze.reducedMotion
    var scale by remember { mutableFloatStateOf(1f) }
    var pan by remember { mutableStateOf(Offset.Zero) }
    val transform = rememberTransformableState { zoom, p, _ ->
        scale = (scale * zoom).coerceIn(0.6f, 2.4f)
        pan += p
    }
    val reveal = remember { Animatable(0f) }
    LaunchedEffect(s.center?.anime?.id) {
        reveal.snapTo(0f)
        if (reduced) reveal.snapTo(1f) else reveal.animateTo(1f, spring(0.75f, Spring.StiffnessLow))
    }

    Column(Modifier.fillMaxSize()) {
        KazeTopBar(
            "Similarity Explorer", onBack, subtitle = s.center?.anime?.displayTitle,
            actions = {
                if (s.trail.isNotEmpty()) KazeIconButton(Icons.Filled.Undo, "Volver al anime anterior", vm::back)
                s.center?.anime?.let { a -> KazeIconButton(Icons.AutoMirrored.Filled.OpenInNew, "Open ${a.displayTitle}", { onOpenAnime(a, null) }) }
            },
        )
        Row(Modifier.padding(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            Legend(c.accent, "Related (sequels, prequels…)")
            Legend(c.primary, "Recommended by users")
        }
        Box(Modifier.fillMaxSize()) {
            when {
                s.loading && s.center == null -> KazeSpinner(Modifier.align(Alignment.Center).size(40.dp))
                s.error != null && s.center == null -> ErrorState(s.error!!.userMessage)
                s.center != null -> BoxWithConstraints(
                    Modifier.fillMaxSize().transformable(transform).graphicsLayer {
                        scaleX = scale; scaleY = scale; translationX = pan.x; translationY = pan.y
                    }
                ) {
                    val density = LocalDensity.current
                    val w = with(density) { maxWidth.toPx() }
                    val h = with(density) { maxHeight.toPx() }
                    val cx = w / 2; val cy = h / 2 - with(density) { 30.dp.toPx() }
                    val base = min(w, h)
                    val rel = s.nodes.filter { it.kind == GraphNode.Kind.RELATION }
                    val recs = s.nodes.filter { it.kind == GraphNode.Kind.RECOMMENDATION }
                    fun pos(i: Int, n: Int, r: Float, phase: Float): Offset {
                        val angle = (2 * PI * i / n.coerceAtLeast(1) + phase).toFloat()
                        return Offset(cx + cos(angle) * r * reveal.value, cy + sin(angle) * r * reveal.value)
                    }
                    val relPos = rel.indices.map { pos(it, rel.size, base * 0.26f, -PI.toFloat() / 2) }
                    val recPos = recs.indices.map { pos(it, recs.size, base * 0.44f, -PI.toFloat() / 2 + 0.3f) }
                    Canvas(Modifier.fillMaxSize()) {
                        relPos.forEach { drawLine(c.accent.copy(alpha = 0.7f), Offset(cx, cy), it, strokeWidth = 3f) }
                        recPos.forEach { drawLine(c.primary.copy(alpha = 0.45f), Offset(cx, cy), it, strokeWidth = 2f, pathEffect = PathEffect.dashPathEffect(floatArrayOf(10f, 10f))) }
                    }
                    val centerAnime = s.center!!.anime
                    GraphBubble(centerAnime, null, 88.dp, Offset(cx, cy), c.accent, onClick = { onOpenAnime(centerAnime, null) })
                    rel.forEachIndexed { i, n -> GraphBubble(n.anime, n.label, 56.dp, relPos[i], c.accent) { vm.focus(n.anime.id, centerAnime) } }
                    recs.forEachIndexed { i, n -> GraphBubble(n.anime, null, 48.dp, recPos[i], c.primary) { vm.focus(n.anime.id, centerAnime) } }
                }
            }
            if (s.loading && s.center != null) KazeSpinner(Modifier.align(Alignment.TopEnd).padding(16.dp).size(24.dp))
            Text(
                "Tap a node to re-centre · pinch to zoom · ${s.nodes.size} connections",
                style = Kaze.type.bodySmall, color = c.textMuted,
                modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 110.dp),
            )
        }
    }
}

@Composable
private fun Legend(color: androidx.compose.ui.graphics.Color, label: String) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(10.dp).clip(CircleShape).background(color))
        Spacer(Modifier.width(6.dp))
        Text(label, style = Kaze.type.bodySmall, color = Kaze.colors.textMuted)
    }
}

@Composable
private fun GraphBubble(anime: Anime, label: String?, size: androidx.compose.ui.unit.Dp, at: Offset, ring: androidx.compose.ui.graphics.Color, onClick: () -> Unit) {
    val half = with(LocalDensity.current) { (size / 2).toPx() }
    Column(
        Modifier.offset { IntOffset((at.x - half).roundToInt(), (at.y - half).roundToInt()) }.width(size),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            Modifier.size(size).clip(CircleShape).border(2.dp, ring, CircleShape)
                .clickable(role = Role.Button, onClickLabel = "Explore ${anime.displayTitle}", onClick = onClick)
                .semantics { contentDescription = anime.displayTitle + (label?.let { ", $it" } ?: "") }
        ) { AnimeImage(anime.coverUrl, null, Modifier.fillMaxSize(), placeholderColor = parseHexColor(anime.color)) }
        if (label != null) Text(label, style = Kaze.type.overline, color = ring, maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
    }
}
