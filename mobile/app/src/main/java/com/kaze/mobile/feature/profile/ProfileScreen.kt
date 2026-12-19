package com.kaze.mobile.feature.profile

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.Image
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.kaze.mobile.R
import com.kaze.mobile.core.designsystem.components.AnimeImage
import com.kaze.mobile.core.designsystem.components.EmptyState
import com.kaze.mobile.core.designsystem.components.KazeButton
import com.kaze.mobile.core.designsystem.components.KazeButtonKind
import com.kaze.mobile.core.designsystem.components.KazeCard
import com.kaze.mobile.core.designsystem.components.KazeChip
import com.kaze.mobile.core.designsystem.components.KazeIconButton
import com.kaze.mobile.core.designsystem.components.KazeTopBar
import com.kaze.mobile.core.designsystem.components.KazeWindMark
import com.kaze.mobile.core.designsystem.components.ProgressLine
import com.kaze.mobile.core.designsystem.components.SectionHeader
import com.kaze.mobile.core.designsystem.components.SkeletonBlock
import com.kaze.mobile.core.designsystem.components.parseHexColor
import com.kaze.mobile.core.designsystem.components.artworkLight
import com.kaze.mobile.core.designsystem.components.kazeAmbientLight
import com.kaze.mobile.core.designsystem.components.kazeAtmosphere
import com.kaze.mobile.core.designsystem.components.kazeGlass
import com.kaze.mobile.core.designsystem.motion.KazeMotion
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
import com.kaze.mobile.feature.library.DnaContent
import com.kaze.mobile.feature.library.Field
import com.kaze.mobile.ui.components.PosterCard
import com.kaze.mobile.ui.shared.sharedPoster
import java.text.DateFormat
import java.text.NumberFormat
import java.util.Date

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
    val threshold = with(LocalDensity.current) { 270.dp.roundToPx() }
    val compact by remember(listState, threshold) {
        derivedStateOf { listState.firstVisibleItemIndex > 0 || listState.firstVisibleItemScrollOffset >= threshold }
    }
    val reduced = Kaze.reducedMotion
    Box(Modifier.fillMaxSize().kazeAtmosphere(tint, focus = 0.89f)) {
        LazyColumn(state = listState, modifier = Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 120.dp)) {
            item(key = "header") {
                EditorialProfileHero(
                    id, art = art, tint = tint, collage = collage.takeIf { customBanner == null }.orEmpty(),
                    scroll = { listState.firstVisibleItemScrollOffset },
                ) {
                    if (!compact) Row(
                        Modifier.align(Alignment.TopEnd).windowInsetsPadding(WindowInsets.statusBars)
                            .padding(top = 12.dp, end = 24.dp).kazeGlass(CircleShape, tint).padding(horizontal = 3.dp),
                    ) {
                        KazeIconButton(Icons.Filled.Edit, "Editar perfil", onEdit, background = Color.Transparent)
                        KazeIconButton(Icons.Filled.Settings, "Ajustes", onSettings, background = Color.Transparent)
                    }
                }
            }
            if (id.isGuest) item(key = "account-guest") { accountCard() }
            if (!id.isGuest) item(key = "numbers") { ProfileNumbers(library, favorites.size, tint, onStats) }
            if (favorites.isNotEmpty()) {
                item(key = "favs-h") { SectionHeader("Animes favoritos") }
                item(key = "favs") {
                    FavoriteGallery(favorites, tint, onOpenAnime)
                }
            }
            if (!id.isGuest && (p.gamificationEnabled || onFriends != null)) item(key = "actions") {
                ProfileLinks(
                    onFriends = onFriends,
                    onAchievements = onAchievements.takeIf { p.gamificationEnabled },
                    achievementCount = achievements.takeIf { it.isNotEmpty() }?.let { goals -> "${goals.count { it.unlockedAt != null }} de ${goals.size}" },
                )
            }
            if (!id.isGuest) item(key = "account") { accountCard() }
            dna?.takeIf { it.totalTitles > 0 }?.let { d ->
                item(key = "dna") {
                    Box(
                        Modifier.fillMaxWidth().padding(20.dp).clip(Kaze.style.cardShape).background(c.surface)
                            .then(if (LocalAmbientEffects.current) Modifier.kazeAmbientLight(tint, if (c.isLight) 0.09f else 0.23f) else Modifier)
                            .clickable(role = Role.Button, onClickLabel = "Abrir estadísticas", onClick = onStats),
                    ) {
                        Icon(Icons.Filled.Biotech, null, tint = tint.copy(alpha = 0.19f),
                            modifier = Modifier.align(Alignment.CenterEnd).offset(x = 14.dp, y = 8.dp).size(118.dp))
                        Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text("ADN del anime", style = Kaze.type.overline, color = c.textMuted)
                            Text(d.archetype, style = Kaze.type.headline, color = c.text)
                            val rating = d.averageScore?.let { "Nota media ${"%.0f".format(it)}" }
                            Text(listOfNotNull(rating, "${d.estimatedHours} h estimadas").joinToString(" · "),
                                style = Kaze.type.bodySmall, color = c.textMuted)
                        }
                    }
                }
            }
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
        }
        AnimatedVisibility(
            visible = compact,
            modifier = Modifier.align(Alignment.TopCenter),
            enter = if (reduced) EnterTransition.None else fadeIn(tween(KazeMotion.Micro)),
            exit = if (reduced) ExitTransition.None else fadeOut(tween(KazeMotion.Micro)),
        ) {
            Row(
                Modifier.fillMaxWidth().kazeGlass(RoundedCornerShape(bottomStart = 18.dp, bottomEnd = 18.dp))
                    .windowInsetsPadding(WindowInsets.statusBars).padding(start = 16.dp, end = 8.dp, top = 4.dp, bottom = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                ProfileAvatar(id, Modifier.size(36.dp))
                Text(id.displayName, style = Kaze.type.title, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f).padding(horizontal = 10.dp).semantics { heading() })
                KazeIconButton(Icons.Filled.Edit, "Editar perfil", onEdit)
                KazeIconButton(Icons.Filled.Settings, "Ajustes", onSettings)
            }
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
                .then(if (ambient) Modifier.kazeAmbientLight(tint, if (c.isLight) 0.12f else 0.22f, centerX = 0.10f) else Modifier)
                .clickable(role = Role.Button, onClickLabel = "Ver estadísticas", onClick = onStats),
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
            Box(
                Modifier.width(238.dp).heightIn(min = 166.dp).clip(Kaze.style.cardShape).background(c.surface)
                    .then(if (ambient) Modifier.kazeAmbientLight(tint, if (c.isLight) 0.11f else 0.28f) else Modifier)
                    .clickable(role = Role.Button, onClickLabel = "Abrir ${anime.displayTitle}") { onOpenAnime(anime, key) },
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

/** Local (guest) profile editor. Signed-in users edit their backend profile instead. */
@Composable
fun EditLocalProfileScreen(onBack: () -> Unit, vm: ProfileViewModel = hiltViewModel()) {
    val prefs by vm.prefs.collectAsStateWithLifecycle()
    val p = prefs ?: return
    var name by rememberSaveable { mutableStateOf(p.localDisplayName) }
    var bio by rememberSaveable { mutableStateOf(p.localBio) }
    var theme by rememberSaveable { mutableStateOf(p.profileTheme) }
    var genres by rememberSaveable { mutableStateOf(p.favoriteGenres) }
    val c = Kaze.colors
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        KazeTopBar("Editar perfil", onBack, subtitle = "Perfil de invitado — se queda en este dispositivo")
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Field("Nombre visible", name, { name = it.take(40) })
            Field("Biografía", bio, { bio = it.take(300) }, singleLine = false)
            Text("Color de tu perfil", style = Kaze.type.title, color = c.text)
            Text("Solo cambia cómo ven tu perfil. El tema de la app está en Ajustes → Apariencia.", style = Kaze.type.bodySmall, color = c.textMuted)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                KazeChip("Igual que la app", selected = theme == null, onClick = { theme = null })
                KazeThemeId.entries.forEach { t -> KazeChip(t.label, selected = theme == t, onClick = { theme = t }) }
            }
            Text("Géneros favoritos", style = Kaze.type.title, color = c.text)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                AniListCatalog.genres.forEach { g -> KazeChip(com.kaze.mobile.domain.model.genreLabel(g), selected = g in genres, onClick = { genres = if (g in genres) genres - g else genres + g }) }
            }
            KazeButton("Guardar", { vm.saveLocal(name, bio, theme); vm.setFavoriteGenres(genres); onBack() }, modifier = Modifier.fillMaxWidth())
            KazeButton("Cancelar", onBack, kind = KazeButtonKind.Ghost, modifier = Modifier.fillMaxWidth())
        }
    }
}
