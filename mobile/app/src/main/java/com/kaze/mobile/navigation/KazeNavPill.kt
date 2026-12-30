package com.kaze.mobile.navigation

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.kaze.mobile.core.designsystem.haptics.KazeHapticCue
import com.kaze.mobile.core.designsystem.haptics.KazeHaptics
import com.kaze.mobile.core.designsystem.haptics.LocalKazeHaptics
import com.kaze.mobile.core.designsystem.theme.Kaze
import com.kaze.mobile.core.designsystem.theme.Ornament
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.roundToInt

private val NavPillInset = 7.dp
private val NavPillGap = 4.dp
internal val NavRowHorizontalPadding = 4.dp

private val NavLeadSpring = spring<Float>(dampingRatio = 0.82f, stiffness = 700f)
private val NavTrailSpring = spring<Float>(dampingRatio = 0.82f, stiffness = 320f)
private val PillRiseSpring = spring<Float>(dampingRatio = 0.56f, stiffness = 420f)
private val PillSettleSpring = spring<Float>(dampingRatio = 0.72f, stiffness = 300f)

/**
 * Estado físico de la píldora de navegación estilo Mochy: dos bordes independientes
 * que se estiran hacia la pestaña destino y se elevan bajo el dedo al arrastrar.
 */
@Stable
internal class KazeNavPillState(initial: Int) {
    val start = Animatable(initial.coerceAtLeast(0).toFloat())
    val end = Animatable(initial.coerceAtLeast(0).toFloat())
    val shown = Animatable(if (initial >= 0) 1f else 0f)
    val lift = Animatable(0f)

    fun rect(rowSize: Size, tabCount: Int, density: Density): Rect? {
        if (tabCount == 0 || shown.value <= 0f) return null
        val slot = rowSize.width / tabCount
        val halfGap = with(density) { NavPillGap.toPx() } / 2f
        val inset = with(density) { NavPillInset.toPx() }
        return Rect(
            left = start.value * slot + halfGap,
            top = inset,
            right = (end.value + 1f) * slot - halfGap,
            bottom = (rowSize.height - inset).coerceAtLeast(inset + 1f),
        )
    }

    suspend fun moveTo(target: Float, instant: Boolean = false) = coroutineScope {
        if (instant) {
            start.snapTo(target)
            end.snapTo(target)
            return@coroutineScope
        }
        val movingRight = target > (start.value + end.value) / 2f
        launch { start.animateTo(target, if (movingRight) NavTrailSpring else NavLeadSpring) }
        end.animateTo(target, if (movingRight) NavLeadSpring else NavTrailSpring)
    }
}

@Composable
internal fun rememberKazeNavPill(selectedIndex: Int): KazeNavPillState {
    val reduced = Kaze.reducedMotion
    val pill = remember { KazeNavPillState(selectedIndex) }
    LaunchedEffect(selectedIndex, reduced) {
        if (selectedIndex < 0) {
            if (reduced) pill.shown.snapTo(0f) else pill.shown.animateTo(0f, tween(160))
            return@LaunchedEffect
        }
        val target = selectedIndex.toFloat()
        if (pill.shown.value == 0f || reduced) {
            pill.start.snapTo(target)
            pill.end.snapTo(target)
        }
        launch { if (reduced) pill.shown.snapTo(1f) else pill.shown.animateTo(1f, tween(180)) }
        pill.moveTo(target, instant = reduced)
    }
    return pill
}

/** Píldora líquida dibujada en draw-phase (sin recomponer la barra al animar o arrastrar). */
@Composable
internal fun Modifier.kazeNavHighlight(pill: KazeNavPillState, tabCount: Int): Modifier {
    val c = Kaze.colors
    val style = Kaze.style
    return drawBehind {
        val rect = pill.rect(size, tabCount, this) ?: return@drawBehind
        val lift = pill.lift.value
        val grow = lift * 2.5.dp.toPx()
        val topLeft = Offset(rect.left - grow, rect.top - grow)
        val boxSize = Size(rect.width + grow * 2f, rect.height + grow * 2f)
        when (style.ornament) {
            Ornament.GLOW -> {
                val baseAlpha = (if (c.isLight) 0.14f else 0.16f) + lift * 0.10f
                val brush = Brush.horizontalGradient(
                    listOf(
                        c.secondary.copy(alpha = baseAlpha),
                        c.primary.copy(alpha = baseAlpha * 1.15f),
                    ),
                    startX = topLeft.x,
                    endX = topLeft.x + boxSize.width,
                )
                drawRoundRect(
                    brush = brush,
                    topLeft = topLeft,
                    size = boxSize,
                    cornerRadius = CornerRadius(boxSize.height / 2f),
                    alpha = pill.shown.value,
                )
                drawRoundRect(
                    color = (if (c.isLight) Color.Black else Color.White).copy(alpha = 0.08f + lift * 0.06f),
                    topLeft = topLeft,
                    size = boxSize,
                    cornerRadius = CornerRadius(boxSize.height / 2f),
                    style = androidx.compose.ui.graphics.drawscope.Stroke(1.dp.toPx()),
                    alpha = pill.shown.value,
                )
            }
            Ornament.PETAL -> drawRoundRect(
                color = c.primary.copy(alpha = 0.22f + lift * 0.10f),
                topLeft = topLeft,
                size = boxSize,
                cornerRadius = CornerRadius(boxSize.height / 2f),
                alpha = pill.shown.value,
            )
            Ornament.CIRCUIT -> drawRect(
                color = c.primary,
                topLeft = Offset(rect.left + 8.dp.toPx(), 0f),
                size = Size((rect.width - 16.dp.toPx()).coerceAtLeast(8f), 3.dp.toPx()),
                alpha = pill.shown.value,
            )
            Ornament.EDITORIAL -> drawRect(
                color = c.primary,
                topLeft = Offset(rect.center.x - 12.dp.toPx(), size.height - 5.dp.toPx()),
                size = Size(24.dp.toPx(), 2.dp.toPx()),
                alpha = pill.shown.value,
            )
        }
    }
}

/**
 * Permite deslizar el dedo horizontalmente sobre la barra inferior para cambiar de pestaña,
 * elevando la píldora y disparando un tick háptico al cruzar cada icono.
 */
@Composable
internal fun Modifier.kazeNavPillDrag(
    pill: KazeNavPillState,
    tabCount: Int,
    selectedIndex: Int,
    onPick: (Int) -> Unit,
): Modifier {
    val reduced = Kaze.reducedMotion
    if (reduced) return this
    val lit by rememberUpdatedState(selectedIndex)
    val pick by rememberUpdatedState(onPick)
    val haptics: KazeHaptics = LocalKazeHaptics.current
    return pointerInput(pill, tabCount, haptics) {
        if (tabCount == 0) return@pointerInput
        coroutineScope {
            awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                val slot = size.width.toFloat() / tabCount
                fun tabAt(x: Float) = (x / slot - 0.5f).coerceIn(0f, tabCount - 1f)
                launch { pill.lift.animateTo(1f, PillRiseSpring) }
                launch { pill.moveTo(tabAt(down.position.x)) }
                var dragging = false
                var travel = 0f
                var x = down.position.x
                var hovered = tabAt(x).roundToInt()
                while (true) {
                    val event = awaitPointerEvent(PointerEventPass.Initial)
                    val change = event.changes.firstOrNull { it.id == down.id } ?: break
                    if (!change.pressed) break
                    travel += change.positionChange().x
                    x = change.position.x
                    if (!dragging && abs(travel) > viewConfiguration.touchSlop) {
                        dragging = true
                        haptics.play(KazeHapticCue.TICK)
                    }
                    if (dragging) {
                        change.consume()
                        val pos = tabAt(x)
                        val over = pos.roundToInt()
                        if (over != hovered) {
                            hovered = over
                            haptics.play(KazeHapticCue.TICK)
                        }
                        launch { pill.moveTo(pos) }
                    }
                }
                launch { pill.lift.animateTo(0f, PillSettleSpring) }
                val target = tabAt(x).roundToInt()
                launch { pill.moveTo(target.toFloat()) }
                if (dragging) {
                    haptics.play(KazeHapticCue.TAP)
                    pick(target)
                } else {
                    launch {
                        delay(420L)
                        val current = lit
                        if (current >= 0 && current != target) pill.moveTo(current.toFloat())
                    }
                }
            }
        }
    }
}
