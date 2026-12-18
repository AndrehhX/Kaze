package com.kaze.mobile.feature.discover

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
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
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.kaze.mobile.core.designsystem.components.kazeAmbientLight
import com.kaze.mobile.core.designsystem.components.kazeGlass
import com.kaze.mobile.core.designsystem.components.kazeAtmosphere
import com.kaze.mobile.core.designsystem.components.KazeWindMark
import com.kaze.mobile.core.designsystem.theme.Kaze
import com.kaze.mobile.core.designsystem.theme.LocalAmbientEffects
import com.kaze.mobile.domain.model.AniListCatalog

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
) {
    val c = Kaze.colors
    val ambient = LocalAmbientEffects.current
    val gridColumns = if (LocalDensity.current.fontScale > 1.35f) (columns - 1).coerceAtLeast(1) else columns
    val tools = listOf(
        DiscoverTool("Explorador de emociones", "Elige cómo te sientes y obtén recomendaciones", Icons.Filled.Mood, onMood),
        DiscoverTool("Ruleta de anime", "Deja que el destino elija qué ver hoy", Icons.Filled.Casino, onRoulette),
        DiscoverTool("Temporadas", "Todas las temporadas de cada año", Icons.Filled.CalendarMonth, onSeasonal),
        DiscoverTool("Explorador de similitud", "Navega la red de animes relacionados", Icons.Filled.AccountTree, onSimilarity),
        DiscoverTool("ADN del anime", "Tus gustos descifrados desde tu biblioteca", Icons.Filled.Biotech, onDna),
    )
    LazyVerticalGrid(
        columns = GridCells.Fixed(gridColumns),
        contentPadding = PaddingValues(start = 20.dp, end = 20.dp, bottom = 120.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
        modifier = Modifier.fillMaxSize().kazeAtmosphere(c.secondary, focus = 0.08f),
    ) {
        item(span = { GridItemSpan(maxLineSpan) }) {
            Column(Modifier.windowInsetsPadding(WindowInsets.statusBars).padding(top = 16.dp)) {
                Text(if (Kaze.style.uppercaseLabels) "EXPLORAR" else "Explorar", style = Kaze.type.display, color = c.text, modifier = Modifier.semantics { heading() })
                Spacer(Modifier.height(16.dp))
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 52.dp).kazeGlass(Kaze.style.chipShape)
                        .clickable(role = Role.Button, onClickLabel = "Abrir búsqueda", onClick = onSearch)
                        .padding(horizontal = 16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Filled.Search, null, tint = c.primary)
                    Spacer(Modifier.width(10.dp))
                    Text("Buscar anime", style = Kaze.type.body, color = c.textMuted)
                }
                Spacer(Modifier.height(8.dp))
            }
        }
        items(tools.size, key = { tools[it].title }, span = { i ->
            GridItemSpan(if (i == 0 || i == 1 && maxLineSpan >= 3) maxLineSpan else 1)
        }) { i ->
            val t = tools[i]
            val tint = when (i) { 0 -> c.accent; 1, 3 -> c.primary; else -> c.secondary }
            Box(
                Modifier.fillMaxWidth().heightIn(min = if (i == 0) 152.dp else 142.dp)
                    .kazeGlass(Kaze.style.cardShape, tint)
                    .then(if (ambient) Modifier.kazeAmbientLight(tint, if (c.isLight) 0.11f else 0.23f, centerY = 0.25f) else Modifier)
                    .clickable(role = Role.Button, onClickLabel = t.title, onClick = t.onClick),
            ) {
                if (i == 0 && ambient) KazeWindMark(
                    Modifier.align(Alignment.CenterEnd).offset(x = 15.dp, y = (-14).dp).size(156.dp)
                        .alpha(0.26f),
                ) else Icon(t.icon, null, tint = tint.copy(alpha = 0.18f),
                    modifier = Modifier.align(Alignment.CenterEnd).offset(x = (if (i == 0) 12 else 18).dp, y = 9.dp)
                        .size(if (i == 0) 146.dp else 92.dp))
                Column(Modifier.align(Alignment.BottomStart).padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Icon(t.icon, null, tint = c.textMuted, modifier = Modifier.size(20.dp))
                    Spacer(Modifier.height(6.dp))
                    Text(t.title, style = if (i == 0) Kaze.type.headline else Kaze.type.title, color = c.text)
                    Text(t.subtitle, style = Kaze.type.bodySmall, color = c.textMuted)
                }
            }
        }
        item(span = { GridItemSpan(maxLineSpan) }) {
            Text("Explorar por género", style = Kaze.type.headline, color = c.text, modifier = Modifier.padding(top = 16.dp).semantics { heading() })
        }
        items(AniListCatalog.genres.filterNot { it == "Ecchi" }) { g ->
            GenreTile(g) { onGenre(g) }
        }
    }
}

@Composable
private fun GenreTile(genre: String, onClick: () -> Unit) {
    val c = Kaze.colors
    val ambient = LocalAmbientEffects.current
    val hues = listOf(278f, 324f, 208f, 171f, 17f)
    val tint = Color.hsv(hues[(genre.hashCode() and 0xFF) % hues.size], 0.50f, 0.72f)
    Box(
        Modifier.fillMaxWidth().heightIn(min = 54.dp).clip(Kaze.style.cardShape)
            .background(c.surface)
            .then(if (ambient) Modifier.kazeAmbientLight(tint, if (c.isLight) 0.10f else 0.19f, centerX = 1f) else Modifier)
            .clickable(role = Role.Button, onClickLabel = "Explorar ${com.kaze.mobile.domain.model.genreLabel(genre)}", onClick = onClick)
            .padding(14.dp),
        contentAlignment = Alignment.BottomStart,
    ) {
        Text(if (Kaze.style.uppercaseLabels) com.kaze.mobile.domain.model.genreLabel(genre).uppercase() else com.kaze.mobile.domain.model.genreLabel(genre), style = Kaze.type.title, color = c.text)
    }
}
