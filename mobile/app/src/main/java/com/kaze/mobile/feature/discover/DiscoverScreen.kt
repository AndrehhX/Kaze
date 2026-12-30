package com.kaze.mobile.feature.discover

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AccountTree
import androidx.compose.material.icons.filled.Biotech
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.Casino
import androidx.compose.material.icons.filled.Mood
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.kaze.mobile.core.designsystem.components.KazeGlassTopBar
import com.kaze.mobile.core.designsystem.components.KazeQuickAvatar
import com.kaze.mobile.core.designsystem.components.kazeAtmosphere
import com.kaze.mobile.core.designsystem.components.rememberGridCollapseProgress
import com.kaze.mobile.core.designsystem.haptics.KazeHapticCue
import com.kaze.mobile.core.designsystem.haptics.LocalKazeHaptics
import com.kaze.mobile.core.designsystem.motion.pressScale
import com.kaze.mobile.core.designsystem.theme.Kaze
import com.kaze.mobile.core.designsystem.theme.LocalAmbientEffects
import com.kaze.mobile.domain.model.AniListCatalog
import com.kaze.mobile.domain.model.genreLabel

data class DiscoverTool(val title: String, val subtitle: String, val icon: ImageVector, val onClick: () -> Unit)

@Composable
fun DiscoverScreen(
    columns: Int,
    onSearch: () -> Unit,
    onGenre: (String) -> Unit,
    onMood: () -> Unit,
    onRoulette: () -> Unit,
    onSeasonal: () -> Unit,
    onSimilarity: () -> Unit,
    onDna: () -> Unit,
    avatarUrl: String? = null,
    displayName: String = "Invitado",
    pendingAlerts: Int = 0,
    onOpenProfileMenu: (() -> Unit)? = null,
) {
    val c = Kaze.colors
    val haptics = LocalKazeHaptics.current
    val gridState = rememberLazyGridState()
    val collapse by rememberGridCollapseProgress(gridState)
    val gridColumns = if (LocalDensity.current.fontScale > 1.35f) (columns - 1).coerceAtLeast(1) else columns
    val tools = listOf(
        DiscoverTool("Explorador de emociones", "Elige cómo te sientes y obtén recomendaciones", Icons.Filled.Mood, onMood),
        DiscoverTool("Ruleta de anime", "Deja que el destino elija qué ver hoy", Icons.Filled.Casino, onRoulette),
        DiscoverTool("Temporadas", "Todas las temporadas de cada año", Icons.Filled.CalendarMonth, onSeasonal),
        DiscoverTool("Explorador de similitud", "Navega la red de animes relacionados", Icons.Filled.AccountTree, onSimilarity),
        DiscoverTool("ADN del anime", "Tus gustos descifrados desde tu biblioteca", Icons.Filled.Biotech, onDna),
    )

    Box(Modifier.fillMaxSize().kazeAtmosphere(c.secondary, focus = 0.08f)) {
        LazyVerticalGrid(
            state = gridState,
            columns = GridCells.Fixed(gridColumns),
            contentPadding = PaddingValues(start = 20.dp, end = 20.dp, top = 166.dp, bottom = 148.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier.fillMaxSize(),
        ) {
            items(tools.size, key = { tools[it].title }, span = { i ->
                GridItemSpan(if (i == 0 || (i == 1 && maxLineSpan >= 3)) maxLineSpan else 1)
            }) { i ->
                val t = tools[i]
                val tint = when (i) {
                    0 -> c.accent
                    1 -> c.primary
                    2 -> c.secondary
                    3 -> Color(0xFF4FD1C5)
                    else -> c.primary
                }
                DiscoverBentoCard(
                    tool = t,
                    index = i,
                    tint = tint,
                    hero = i == 0,
                    onClick = {
                        haptics.play(KazeHapticCue.TAP)
                        t.onClick()
                    },
                )
            }
            item(span = { GridItemSpan(maxLineSpan) }) {
                Text(
                    "Explorar por género",
                    style = Kaze.type.headline,
                    color = c.text,
                    modifier = Modifier.padding(top = 14.dp, bottom = 2.dp).semantics { heading() },
                )
            }
            items(AniListCatalog.genres.filterNot { it == "Ecchi" }) { g ->
                GenreTile(g) {
                    haptics.play(KazeHapticCue.TAP)
                    onGenre(g)
                }
            }
        }

        KazeGlassTopBar(
            title = "Explorar",
            collapseProgress = { collapse },
            trailing = if (onOpenProfileMenu != null) ({
                KazeQuickAvatar(
                    avatarUrl = avatarUrl,
                    displayName = displayName,
                    hasBadge = pendingAlerts > 0,
                    onClick = onOpenProfileMenu,
                )
            }) else null,
            searchSlot = {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .clip(RoundedCornerShape(24.dp))
                        .background(if (c.isLight) c.surface else Color(0xFF14161D))
                        .border(1.dp, c.outline, RoundedCornerShape(24.dp))
                        .clickable(role = Role.Button, onClickLabel = "Abrir búsqueda") {
                            haptics.play(KazeHapticCue.TAP)
                            onSearch()
                        }
                        .padding(horizontal = 16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Filled.Search, null, tint = c.textMuted, modifier = Modifier.size(20.dp))
                    Spacer(Modifier.width(10.dp))
                    Text("Buscar anime", style = Kaze.type.body, color = c.textMuted)
                }
            },
        )
    }
}

@Composable
private fun DiscoverBentoCard(
    tool: DiscoverTool,
    index: Int,
    tint: Color,
    hero: Boolean,
    onClick: () -> Unit,
) {
    val c = Kaze.colors
    val ambient = LocalAmbientEffects.current
    val interaction = remember { MutableInteractionSource() }
    val shape = RoundedCornerShape(22.dp)
    Box(
        Modifier
            .fillMaxWidth()
            .heightIn(min = if (hero) 142.dp else 132.dp)
            .pressScale(interaction, 0.97f)
            .clip(shape)
            .background(if (c.isLight) c.surface else Color(0xFF14161D))
            .border(1.dp, c.outline, shape)
            .clickable(interaction, null, role = Role.Button, onClickLabel = tool.title, onClick = onClick),
    ) {
        if (ambient) {
            DiscoverArt(index = index, tint = tint, modifier = Modifier.matchParentSize())
        }
        Column(
            Modifier.align(Alignment.BottomStart).padding(15.dp),
            verticalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            Box(
                Modifier.size(30.dp).clip(RoundedCornerShape(10.dp)).background(tint.copy(alpha = 0.14f)),
                contentAlignment = Alignment.Center,
            ) {
                Icon(tool.icon, null, tint = tint, modifier = Modifier.size(17.dp))
            }
            Text(tool.title, style = if (hero) Kaze.type.headline else Kaze.type.title, color = c.text)
            Text(tool.subtitle, style = Kaze.type.bodySmall, color = c.textMuted, maxLines = 2)
        }
    }
}

@Composable
private fun DiscoverArt(index: Int, tint: Color, modifier: Modifier) {
    Canvas(modifier) {
        val origin = Offset(size.width * 0.84f, size.height * 0.36f)
        val u = size.height / 100f
        drawCircle(
            brush = Brush.radialGradient(listOf(tint.copy(alpha = 0.24f), Color.Transparent), center = origin, radius = 64f * u),
            radius = 64f * u,
            center = origin,
        )
        val ink = tint.copy(alpha = 0.32f)
        when (index) {
            0 -> repeat(3) { i ->
                drawCircle(ink, radius = (20f + i * 16f) * u, center = origin, style = Stroke(1.8f * u))
            }
            1 -> {
                drawRoundRect(ink, topLeft = origin - Offset(24f * u, 24f * u), size = Size(48f * u, 48f * u), cornerRadius = androidx.compose.ui.geometry.CornerRadius(10f * u), style = Stroke(2f * u))
                drawCircle(ink, 4.5f * u, origin + Offset(-10f * u, -10f * u))
                drawCircle(ink, 4.5f * u, origin)
                drawCircle(ink, 4.5f * u, origin + Offset(10f * u, 10f * u))
            }
            2 -> repeat(3) { row ->
                repeat(3) { col ->
                    drawCircle(ink, 3.2f * u, origin + Offset((col - 1) * 14f * u, (row - 1) * 14f * u))
                }
            }
            3 -> {
                val p1 = origin + Offset(-24f * u, -12f * u)
                val p2 = origin + Offset(10f * u, -24f * u)
                val p3 = origin + Offset(18f * u, 18f * u)
                drawLine(ink, p1, p2, 1.8f * u, StrokeCap.Round)
                drawLine(ink, p2, p3, 1.8f * u, StrokeCap.Round)
                drawLine(ink, p1, p3, 1.8f * u, StrokeCap.Round)
                drawCircle(ink, 6f * u, p1)
                drawCircle(ink, 8f * u, p2)
                drawCircle(ink, 5f * u, p3)
            }
            else -> repeat(4) { i ->
                val y = origin.y + (i - 1.5f) * 14f * u
                drawLine(ink, Offset(origin.x - 24f * u, y), Offset(origin.x + 24f * u, y), 2f * u, StrokeCap.Round)
            }
        }
    }
}

@Composable
private fun GenreTile(genre: String, onClick: () -> Unit) {
    val c = Kaze.colors
    val ambient = LocalAmbientEffects.current
    val interaction = remember { MutableInteractionSource() }
    val hues = listOf(278f, 324f, 208f, 171f, 17f)
    val tint = Color.hsv(hues[(genre.hashCode() and 0xFF) % hues.size], 0.55f, 0.72f)
    val shape = RoundedCornerShape(18.dp)
    val label = genreLabel(genre)
    Box(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 58.dp)
            .pressScale(interaction, 0.96f)
            .clip(shape)
            .background(if (c.isLight) c.surface else Color(0xFF14161D))
            .border(1.dp, c.outline, shape)
            .clickable(interaction, null, role = Role.Button, onClickLabel = "Explorar $label", onClick = onClick),
        contentAlignment = Alignment.BottomStart,
    ) {
        if (ambient) {
            Canvas(Modifier.matchParentSize()) {
                drawCircle(
                    brush = Brush.radialGradient(listOf(tint.copy(alpha = 0.24f), Color.Transparent), center = Offset(size.width * 0.92f, size.height * 0.18f), radius = size.width * 0.65f),
                    radius = size.width * 0.65f,
                    center = Offset(size.width * 0.92f, size.height * 0.18f),
                )
            }
        }
        Text(
            if (Kaze.style.uppercaseLabels) label.uppercase() else label,
            style = Kaze.type.titleSmall,
            color = c.text,
            modifier = Modifier.padding(14.dp),
        )
    }
}
