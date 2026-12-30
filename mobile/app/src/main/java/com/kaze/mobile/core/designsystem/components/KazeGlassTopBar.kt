package com.kaze.mobile.core.designsystem.components

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.kaze.mobile.R
import com.kaze.mobile.core.designsystem.haptics.KazeHapticCue
import com.kaze.mobile.core.designsystem.haptics.LocalKazeHaptics
import com.kaze.mobile.core.designsystem.motion.KazeSpringTokens
import com.kaze.mobile.core.designsystem.motion.pressScale
import com.kaze.mobile.core.designsystem.theme.Kaze

/**
 * Progreso de colapso con histéresis (24dp entrada / 6dp salida) inspirado en SearchDesign.kt
 * de Mochy Music, para que la barra superior nunca tiemble en el borde del scroll.
 */
@Composable
fun rememberCollapseProgress(
    listState: LazyListState,
    enterDp: Dp = 24.dp,
    exitDp: Dp = 6.dp,
): State<Float> {
    val density = LocalDensity.current
    val enterPx = with(density) { enterDp.toPx() }
    val exitPx = with(density) { exitDp.toPx() }
    val latch = remember(listState) { booleanArrayOf(false) }
    val collapsed by remember(listState, enterPx, exitPx) {
        derivedStateOf {
            val offset = listState.firstVisibleItemScrollOffset.toFloat()
            val next = when {
                listState.firstVisibleItemIndex > 0 -> true
                offset > enterPx -> true
                offset < exitPx -> false
                else -> latch[0]
            }
            latch[0] = next
            next
        }
    }
    return animateFloatAsState(
        targetValue = if (collapsed) 1f else 0f,
        animationSpec = KazeSpringTokens.Header,
        label = "collapse-list",
    )
}

@Composable
fun rememberGridCollapseProgress(
    gridState: LazyGridState,
    enterDp: Dp = 24.dp,
    exitDp: Dp = 6.dp,
): State<Float> {
    val density = LocalDensity.current
    val enterPx = with(density) { enterDp.toPx() }
    val exitPx = with(density) { exitDp.toPx() }
    val latch = remember(gridState) { booleanArrayOf(false) }
    val collapsed by remember(gridState, enterPx, exitPx) {
        derivedStateOf {
            val offset = gridState.firstVisibleItemScrollOffset.toFloat()
            val next = when {
                gridState.firstVisibleItemIndex > 0 -> true
                offset > enterPx -> true
                offset < exitPx -> false
                else -> latch[0]
            }
            latch[0] = next
            next
        }
    }
    return animateFloatAsState(
        targetValue = if (collapsed) 1f else 0f,
        animationSpec = KazeSpringTokens.Header,
        label = "collapse-grid",
    )
}

/**
 * Avatar circular de acceso rápido en la esquina superior derecha (abre ProfileQuickSheet).
 */
@Composable
fun KazeQuickAvatar(
    avatarUrl: String?,
    displayName: String,
    hasBadge: Boolean = false,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    size: Dp = 36.dp,
) {
    val c = Kaze.colors
    val haptics = LocalKazeHaptics.current
    val interaction = remember { MutableInteractionSource() }
    Box(
        modifier
            .size(size)
            .pressScale(interaction, 0.90f)
            .semantics { contentDescription = "Abrir menú rápido de perfil" },
    ) {
        Box(
            Modifier
                .fillMaxSize()
                .clip(CircleShape)
                .background(c.surfaceHigh)
                .border(1.5.dp, Brush.sweepGradient(listOf(c.secondary, c.primary, c.accent, c.secondary)), CircleShape)
                .clickable(interaction, null, role = Role.Button, onClickLabel = "Menú de perfil") {
                    haptics.play(KazeHapticCue.TAP)
                    onClick()
                },
            contentAlignment = Alignment.Center,
        ) {
            when {
                !avatarUrl.isNullOrBlank() -> AnimeImage(avatarUrl, null, Modifier.fillMaxSize())
                displayName.isBlank() || displayName.equals("Invitado", ignoreCase = true) -> Image(
                    painter = painterResource(R.drawable.kaze_chibi_intro),
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize().graphicsLayer { scaleX = 1.15f; scaleY = 1.15f },
                )
                else -> Text(displayName.take(1).uppercase(), style = Kaze.type.titleSmall, color = c.text)
            }
        }
        if (hasBadge) {
            Box(
                Modifier
                    .align(Alignment.TopEnd)
                    .size(10.dp)
                    .clip(CircleShape)
                    .background(c.background)
                    .padding(1.5.dp)
                    .clip(CircleShape)
                    .background(c.accent),
            )
        }
    }
}

/**
 * Barra superior unificada estilo SearchGlassTopBar de Mochy:
 * muestra marca opcional, título grande, avatar rápido y campo de búsqueda debajo,
 * con degradado progresivo al hacer scroll.
 */
@Composable
fun KazeGlassTopBar(
    title: String,
    collapseProgress: () -> Float,
    modifier: Modifier = Modifier,
    showMark: Boolean = false,
    subtitle: String? = null,
    leading: (@Composable () -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
    searchSlot: (@Composable () -> Unit)? = null,
) {
    val c = Kaze.colors
    val reduced = Kaze.reducedMotion
    Box(modifier.fillMaxWidth()) {
        ProgressiveTopBlur(
            collapseProgress = collapseProgress,
            height = if (searchSlot != null) 142.dp else 108.dp,
            modifier = Modifier.matchParentSize(),
        )
        Column(
            Modifier
                .fillMaxWidth()
                .windowInsetsPadding(WindowInsets.statusBars)
                .padding(horizontal = 20.dp, vertical = 10.dp),
        ) {
            Row(
                Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (leading != null) {
                    leading()
                    Spacer(Modifier.width(4.dp))
                }
                Column(
                    Modifier
                        .weight(1f)
                        .graphicsLayer {
                            if (!reduced) {
                                val p = collapseProgress().coerceIn(0f, 1f)
                                val scale = 1f - 0.16f * p
                                scaleX = scale
                                scaleY = scale
                                transformOrigin = androidx.compose.ui.graphics.TransformOrigin(0f, 0.5f)
                            }
                        },
                ) {
                    if (showMark) {
                        KazeWindMark(Modifier.size(26.dp))
                        Spacer(Modifier.height(4.dp))
                    }
                    Text(
                        if (Kaze.style.uppercaseLabels) title.uppercase() else title,
                        style = Kaze.type.display,
                        color = c.text,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.semantics { heading() },
                    )
                    if (!subtitle.isNullOrBlank()) {
                        Text(
                            subtitle,
                            style = Kaze.type.bodySmall,
                            color = c.textMuted,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                if (trailing != null) {
                    Spacer(Modifier.width(12.dp))
                    trailing()
                }
            }
            if (searchSlot != null) {
                Spacer(Modifier.height(12.dp))
                searchSlot()
            }
        }
    }
}
