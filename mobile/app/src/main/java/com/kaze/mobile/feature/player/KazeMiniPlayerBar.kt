package com.kaze.mobile.feature.player

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.kaze.mobile.core.designsystem.components.AnimeImage
import com.kaze.mobile.core.designsystem.components.FrostedChromeSurface
import com.kaze.mobile.core.designsystem.components.artworkLight
import com.kaze.mobile.core.designsystem.haptics.KazeHapticCue
import com.kaze.mobile.core.designsystem.haptics.LocalKazeHaptics
import com.kaze.mobile.core.designsystem.motion.KazeSpringTokens
import com.kaze.mobile.core.designsystem.motion.pressScale
import com.kaze.mobile.core.designsystem.theme.Kaze
import com.kaze.mobile.data.library.ProgressRepository
import com.kaze.mobile.domain.model.WatchProgress
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import kotlin.math.abs

@HiltViewModel
class MiniPlayerViewModel @Inject constructor(
    progress: ProgressRepository,
) : ViewModel() {
    val active: StateFlow<WatchProgress?> = progress.continueWatching
        .map { list ->
            list.firstOrNull { !it.completed && it.positionMs > 10_000L && it.durationMs > 0L }
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)
}

/**
 * Cápsula flotante persistente ("Continuar viendo") encima de la barra de navegación,
 * replicando la doble cápsula de cristal de Mochy Music. Solo aparece cuando existe un episodio
 * a medias y se puede cerrar deslizando horizontalmente o pulsando ×.
 */
@Composable
fun KazeMiniPlayerBar(
    signedIn: Boolean,
    onOpenAnime: (Int) -> Unit,
    modifier: Modifier = Modifier,
    vm: MiniPlayerViewModel = hiltViewModel(),
) {
    val current by vm.active.collectAsStateWithLifecycle()
    var dismissedKey by rememberSaveable { mutableStateOf<String?>(null) }
    val item = current?.takeIf { signedIn && "${it.animeId}:${it.episode}" != dismissedKey }
    val reduced = Kaze.reducedMotion

    AnimatedVisibility(
        visible = item != null,
        modifier = modifier,
        enter = if (reduced) EnterTransition.None else slideInVertically(KazeSpringTokens.NavSlide) { it / 2 } + fadeIn(KazeSpringTokens.NavFade),
        exit = if (reduced) ExitTransition.None else slideOutVertically { it / 2 } + fadeOut(),
    ) {
        val progress = item ?: return@AnimatedVisibility
        val c = Kaze.colors
        val context = LocalContext.current
        val haptics = LocalKazeHaptics.current
        val key = "${progress.animeId}:${progress.episode}"
        val tint by artworkLight(progress.bannerUrl ?: progress.coverUrl, null, c.primary)
        var dragX by remember(key) { mutableFloatStateOf(0f) }
        val shape = RoundedCornerShape(30.dp)
        val interaction = remember { MutableInteractionSource() }
        val launchPlay = {
            haptics.play(KazeHapticCue.PLAY)
            PlayerLauncher.launch(
                context,
                PlaybackRequest(
                    animeId = progress.animeId,
                    episode = progress.episode,
                    title = progress.animeTitle,
                    coverUrl = progress.coverUrl,
                    bannerUrl = progress.bannerUrl,
                    totalEpisodes = null,
                ),
            )
        }
        Box(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = 14.dp)
                .graphicsLayer {
                    translationX = dragX
                    alpha = (1f - abs(dragX) / 420f).coerceIn(0.2f, 1f)
                }
                .pointerInput(key) {
                    detectHorizontalDragGestures(
                        onDragEnd = {
                            if (abs(dragX) > 180f) {
                                haptics.play(KazeHapticCue.SHEET_CLOSE)
                                dismissedKey = key
                            }
                            dragX = 0f
                        },
                        onDragCancel = { dragX = 0f },
                        onHorizontalDrag = { _, delta -> dragX += delta },
                    )
                },
        ) {
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(60.dp)
                    .pressScale(interaction, 0.985f)
                    .shadow(12.dp, shape, ambientColor = Color.Black.copy(alpha = 0.40f))
                    .clip(shape)
                    .clickable(interaction, null, role = Role.Button, onClickLabel = "Abrir ${progress.animeTitle}") {
                        haptics.play(KazeHapticCue.TAP)
                        onOpenAnime(progress.animeId)
                    },
            ) {
                FrostedChromeSurface(
                    modifier = Modifier.fillMaxSize(),
                    accentWash = tint.copy(alpha = 0.55f),
                    cornerRadiusDp = 30.dp,
                )
                Row(
                    Modifier.fillMaxSize().padding(start = 10.dp, end = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Box(
                        Modifier
                            .height(42.dp)
                            .aspectRatio(16f / 10f)
                            .clip(RoundedCornerShape(12.dp))
                            .background(c.surfaceHigh),
                    ) {
                        AnimeImage(progress.bannerUrl ?: progress.coverUrl, null, Modifier.fillMaxSize())
                        Box(
                            Modifier
                                .align(Alignment.BottomStart)
                                .fillMaxWidth()
                                .height(3.dp)
                                .background(Color.Black.copy(alpha = 0.55f)),
                        ) {
                            Box(
                                Modifier
                                    .fillMaxWidth(progress.fraction.coerceIn(0f, 1f))
                                    .fillMaxHeight()
                                    .background(c.primary),
                            )
                        }
                    }
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                        Text(
                            progress.animeTitle,
                            style = Kaze.type.titleSmall,
                            color = c.text,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        val minsLeft = TimeUnit.MILLISECONDS.toMinutes((progress.durationMs - progress.positionMs).coerceAtLeast(0))
                        Text(
                            "EP ${progress.episode} · ${if (minsLeft < 1) "<1" else minsLeft} min restantes",
                            style = Kaze.type.overline,
                            color = c.textMuted,
                            maxLines = 1,
                        )
                    }
                    Box(
                        Modifier
                            .size(38.dp)
                            .clip(CircleShape)
                            .background(c.primary)
                            .clickable(role = Role.Button, onClickLabel = "Continuar episodio", onClick = launchPlay),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(Icons.Filled.PlayArrow, null, tint = c.onPrimary, modifier = Modifier.size(20.dp))
                    }
                    Box(
                        Modifier
                            .size(32.dp)
                            .clip(CircleShape)
                            .clickable(role = Role.Button, onClickLabel = "Ocultar barra") {
                                haptics.play(KazeHapticCue.SHEET_CLOSE)
                                dismissedKey = key
                            },
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(Icons.Filled.Close, null, tint = c.textMuted, modifier = Modifier.size(16.dp))
                    }
                }
                Spacer(Modifier.height(0.dp))
            }
        }
    }
}
