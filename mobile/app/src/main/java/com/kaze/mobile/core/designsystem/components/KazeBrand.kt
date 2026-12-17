package com.kaze.mobile.core.designsystem.components

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.util.lerp
import com.kaze.mobile.R
import com.kaze.mobile.core.designsystem.motion.KazeMotion
import com.kaze.mobile.core.designsystem.theme.Kaze
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.math.PI
import kotlin.math.sin

/** Las tres diagonales del KazeMark original, en su sistema de coordenadas 40 × 40. */
@Composable
fun KazeWindMark(modifier: Modifier = Modifier) {
    val c = Kaze.colors
    Canvas(modifier) {
        val scale = size.minDimension / 40f
        val ink = Brush.linearGradient(listOf(c.primary, c.accent), end = Offset(size.width, size.height))
        drawLine(ink, Offset(7f, 30f) * scale, Offset(18f, 10f) * scale, 3.6f * scale, StrokeCap.Round)
        drawLine(ink, Offset(15f, 32f) * scale, Offset(29f, 7f) * scale, 3.6f * scale, StrokeCap.Round)
        drawLine(ink, Offset(24f, 31f) * scale, Offset(34f, 14f) * scale, 3.6f * scale, StrokeCap.Round)
    }
}

/** La capa visual deja los gestos y la semántica en manos de la pantalla ya compuesta. */
@Composable
fun KazeLaunchIntro(canStart: () -> Boolean, brandPosition: () -> Rect?, onFinished: () -> Unit) {
    val progress = remember { Animatable(0f) }
    LaunchedEffect(Unit) {
        withTimeoutOrNull(900) { snapshotFlow(canStart).first { it } }
        progress.animateTo(1f, tween(KazeMotion.Launch, easing = LinearEasing))
        onFinished()
    }
    BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        val markSize = 112.dp
        Spacer(
            Modifier.fillMaxSize().drawWithCache {
                val origin = Offset(size.width / 2f, size.height / 2f)
                val radius = size.minDimension * 0.53f
                val glow = Brush.radialGradient(
                    listOf(Color(0xFF953DD5).copy(alpha = 0.48f), Color(0xFF50256C).copy(alpha = 0.24f), Color.Transparent),
                    center = origin, radius = radius,
                )
                onDrawBehind {
                    val motion = progress.value
                    val fade = 1f - reveal(motion, 0.55f, 0.94f)
                    drawRect(Color(0xFF080810), alpha = fade)
                    drawCircle(glow, radius = radius, alpha = fade * reveal(motion, 0f, 0.24f))
                    val ripple = reveal(motion, 0.10f, 0.58f)
                    if (ripple in 0.001f..0.999f) drawCircle(
                        Color(0xFFA86AF3), radius = lerp(55.dp.toPx(), 115.dp.toPx(), ripple),
                        center = origin, alpha = 0.36f * sin(ripple * PI.toFloat()),
                        style = Stroke(1.1.dp.toPx()),
                    )
                }
            },
        )
        Image(
            painterResource(R.drawable.kaze_chibi_intro),
            contentDescription = null,
            modifier = Modifier.size(162.dp)
                .graphicsLayer {
                    val motion = progress.value
                    val sway = sin(reveal(motion, 0.06f, 0.35f) * PI.toFloat())
                    val gather = reveal(motion, 0.45f, 0.70f)
                    rotationZ = -2f * sway
                    translationY = -3.dp.toPx() * sway
                    scaleX = lerp(0.91f + 0.09f * reveal(motion, 0f, 0.22f), 0.77f, gather)
                    scaleY = scaleX
                    alpha = reveal(motion, 0f, 0.15f) * (1f - reveal(motion, 0.45f, 0.70f))
                }
                .clip(CircleShape)
                .graphicsLayer { scaleX = 1.16f; scaleY = 1.16f },
        )
        val sceneWidth = maxWidth
        val sceneHeight = maxHeight
        KazeWindMark(
            Modifier.size(markSize).graphicsLayer {
                val motion = progress.value
                val travel = reveal(motion, 0.69f, 1f)
                val target = brandPosition()
                val destinationScale = (target?.width ?: 28.dp.toPx()) / size.width
                scaleX = lerp(0.86f + 0.14f * reveal(motion, 0.52f, 0.70f), destinationScale, travel)
                scaleY = scaleX
                if (target != null) {
                    translationX = (target.center.x - sceneWidth.toPx() / 2f) * travel
                    translationY = (target.center.y - sceneHeight.toPx() / 2f) * travel
                }
                alpha = reveal(motion, 0.53f, 0.72f) * (if (target == null) 1f - travel else 1f)
            },
        )
    }
}

private fun reveal(progress: Float, start: Float, end: Float): Float {
    val fraction = ((progress - start) / (end - start)).coerceIn(0f, 1f)
    return fraction * fraction * (3f - 2f * fraction)
}
