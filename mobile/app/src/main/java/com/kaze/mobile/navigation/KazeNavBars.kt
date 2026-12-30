package com.kaze.mobile.navigation

import android.os.SystemClock
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalViewConfiguration
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import com.kaze.mobile.core.designsystem.components.FrostedChromeSurface
import com.kaze.mobile.core.designsystem.components.LocalChromeScrollCollapse
import com.kaze.mobile.core.designsystem.haptics.KazeHapticCue
import com.kaze.mobile.core.designsystem.haptics.LocalKazeHaptics
import com.kaze.mobile.core.designsystem.motion.KazeMotion
import com.kaze.mobile.core.designsystem.motion.KazeSpringTokens
import com.kaze.mobile.core.designsystem.motion.press3D
import com.kaze.mobile.core.designsystem.theme.Kaze
import com.kaze.mobile.core.designsystem.theme.Ornament

/**
 * Cápsula flotante con cristal esmerilado real, píldora líquida arrastrable,
 * feedback háptico y compresión sutil reactiva al scroll.
 */
@Composable
fun KazeBottomBar(
    selected: Int,
    onSelect: (TopLevel) -> Unit,
    modifier: Modifier = Modifier,
    onExploreDoubleTap: (() -> Unit)? = null,
) {
    val c = Kaze.colors
    val style = Kaze.style
    val reduced = Kaze.reducedMotion
    val haptics = LocalKazeHaptics.current
    val viewConfig = LocalViewConfiguration.current
    val collapseState = LocalChromeScrollCollapse.current
    val fontScale = LocalDensity.current.fontScale
    val height = (64f + (fontScale - 1f).coerceIn(0f, 1.5f) * 32f).dp
    val floating = style.ornament == Ornament.GLOW || style.ornament == Ornament.PETAL
    val cornerRadius = if (style.ornament == Ornament.PETAL) 32.dp else 32.dp
    val shape = if (floating) RoundedCornerShape(cornerRadius) else RoundedCornerShape(0.dp)
    val pill = rememberKazeNavPill(selected)
    val barInteraction = remember { MutableInteractionSource() }
    val lastExploreTap = remember { LongArray(1) }

    val squeezed by animateFloatAsState(
        targetValue = if (collapseState?.collapsed == true && !reduced) 0.955f else 1f,
        animationSpec = KazeSpringTokens.Header,
        label = "nav-squeeze",
    )
    val squeezeShiftY by animateFloatAsState(
        targetValue = if (collapseState?.collapsed == true && !reduced) 5f else 0f,
        animationSpec = KazeSpringTokens.Header,
        label = "nav-squeeze-y",
    )

    Box(
        modifier
            .fillMaxWidth()
            .windowInsetsPadding(WindowInsets.navigationBars)
            .padding(horizontal = if (floating) 14.dp else 0.dp, vertical = if (floating) 8.dp else 0.dp)
            .graphicsLayer {
                scaleX = squeezed
                scaleY = squeezed
                translationY = squeezeShiftY.dp.toPx()
            },
    ) {
        Box(
            Modifier
                .fillMaxWidth()
                .height(height)
                .press3D(barInteraction, maxTilt = 3f, pressedScale = 0.988f)
                .then(
                    if (floating) Modifier.shadow(14.dp, shape, ambientColor = Color.Black.copy(alpha = 0.45f), spotColor = Color.Black.copy(alpha = 0.35f))
                    else Modifier
                )
                .clip(shape)
                .then(if (style.ornament == Ornament.CIRCUIT) Modifier.border(1.dp, c.primary.copy(alpha = 0.3f)) else Modifier)
                .then(if (style.ornament == Ornament.EDITORIAL) Modifier.border(1.dp, c.outline) else Modifier),
        ) {
            if (floating) {
                FrostedChromeSurface(
                    modifier = Modifier.fillMaxSize(),
                    accentWash = if (style.ornament == Ornament.GLOW) c.primary.copy(alpha = 0.35f) else c.accent.copy(alpha = 0.25f),
                    cornerRadiusDp = cornerRadius,
                )
            } else {
                Box(Modifier.fillMaxSize().background(c.surface))
            }

            Row(
                Modifier
                    .fillMaxSize()
                    .padding(horizontal = NavRowHorizontalPadding)
                    .kazeNavHighlight(pill, TopLevel.entries.size)
                    .kazeNavPillDrag(pill, TopLevel.entries.size, selected) { index ->
                        TopLevel.entries.getOrNull(index)?.let { dest ->
                            collapseState?.expand()
                            onSelect(dest)
                        }
                    }
                    .selectableGroup(),
            ) {
                TopLevel.entries.forEachIndexed { i, dest ->
                    val isSel = i == selected
                    val lift by animateFloatAsState(
                        if (isSel) 1f else 0f,
                        if (reduced) tween(0) else KazeSpringTokens.Snappy,
                        label = "icono de navegación",
                    )
                    val tint by animateColorAsState(
                        if (isSel) {
                            when (style.ornament) {
                                Ornament.GLOW -> c.text
                                else -> c.primary
                            }
                        } else c.textMuted.copy(alpha = 0.78f),
                        tween(if (reduced) 0 else KazeMotion.Controls),
                        label = "color de navegación",
                    )
                    Column(
                        Modifier
                            .weight(1f)
                            .fillMaxHeight()
                            .selectable(
                                selected = isSel,
                                role = Role.Tab,
                                interactionSource = null,
                                indication = null,
                                onClick = {
                                    collapseState?.expand()
                                    if (dest == TopLevel.DISCOVER && onExploreDoubleTap != null) {
                                        val now = SystemClock.uptimeMillis()
                                        if (now - lastExploreTap[0] < viewConfig.doubleTapTimeoutMillis) {
                                            lastExploreTap[0] = 0L
                                            haptics.play(KazeHapticCue.CONFIRM)
                                            onExploreDoubleTap()
                                            return@selectable
                                        }
                                        lastExploreTap[0] = now
                                    }
                                    haptics.play(KazeHapticCue.TAP)
                                    onSelect(dest)
                                },
                            )
                            .padding(top = 10.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Top,
                    ) {
                        Icon(
                            if (isSel) dest.selectedIcon else dest.icon,
                            contentDescription = null,
                            modifier = Modifier.size(21.dp).graphicsLayer {
                                val s = if (reduced) 1f else 1f + 0.08f * lift
                                scaleX = s
                                scaleY = s
                                translationY = if (reduced) 0f else -1.5.dp.toPx() * lift
                            },
                            tint = tint,
                        )
                        Text(
                            if (style.uppercaseLabels) dest.label.uppercase() else dest.label,
                            style = Kaze.type.overline.copy(letterSpacing = 0.03.em),
                            color = if (isSel) c.text else c.textMuted.copy(alpha = 0.80f),
                            maxLines = 2,
                            textAlign = TextAlign.Center,
                        )
                    }
                }
            }
        }
    }
}

@Composable
fun KazeNavRail(selected: Int, onSelect: (TopLevel) -> Unit, modifier: Modifier = Modifier) {
    val c = Kaze.colors
    val reduced = Kaze.reducedMotion
    val haptics = LocalKazeHaptics.current
    Column(
        modifier.fillMaxHeight().width(88.dp).background(c.surface.copy(alpha = 0.94f)).windowInsetsPadding(WindowInsets.systemBars).selectableGroup(),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text("風", style = Kaze.type.headline, color = c.primary, modifier = Modifier.padding(vertical = 20.dp))
        Box {
            val itemH = 76.dp
            val y by animateDpAsState(itemH * selected, if (reduced) tween(0) else spring(0.75f, Spring.StiffnessMediumLow), label = "rail")
            Box(Modifier.offset(y = y + 14.dp, x = 12.dp).size(64.dp, 48.dp).clip(Kaze.style.chipShape).background(c.primary.copy(alpha = 0.22f)))
            Column {
                TopLevel.entries.forEachIndexed { i, dest ->
                    val isSel = i == selected
                    Column(
                        Modifier.size(88.dp, itemH).selectable(isSel, role = Role.Tab, onClick = {
                            haptics.play(KazeHapticCue.TAP)
                            onSelect(dest)
                        }),
                        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
                    ) {
                        Icon(if (isSel) dest.selectedIcon else dest.icon, null, tint = if (isSel) c.primary else c.textMuted)
                        Text(dest.label, style = Kaze.type.overline, color = if (isSel) c.text else c.textMuted)
                    }
                }
            }
        }
    }
}
