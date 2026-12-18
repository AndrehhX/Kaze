package com.kaze.mobile.core.designsystem.components

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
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
    WindStrokes(modifier) { 1f }
}

@Composable
private fun WindStrokes(modifier: Modifier, revealStroke: () -> Float) {
    val c = Kaze.colors
    Spacer(modifier.drawWithCache {
        val scale = size.minDimension / 40f
        val ink = Brush.linearGradient(listOf(c.secondary, c.primary, c.accent), end = Offset(size.width, size.height))
        val from = listOf(Offset(7f, 30f), Offset(15f, 32f), Offset(24f, 31f))
        val to = listOf(Offset(18f, 10f), Offset(29f, 7f), Offset(34f, 14f))
        onDrawBehind {
            val amount = revealStroke()
            from.indices.forEach { index ->
                val stroke = reveal(amount, index * 0.12f, 0.76f + index * 0.12f)
                if (stroke > 0f) {
                    val start = from[index] * scale
                    val end = start + (to[index] - from[index]) * (scale * stroke)
                    drawLine(ink, start, end, 3.6f * scale, StrokeCap.Round, alpha = minOf(1f, stroke * 6f))
                }
            }
        }
    })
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
                    listOf(Color(0xFF393A64), Color(0xFF292239).copy(alpha = 0.64f), Color.Transparent),
                    center = origin, radius = radius,
                )
                val reflected = Brush.radialGradient(
                    listOf(Color(0xFF36545F).copy(alpha = 0.38f), Color.Transparent),
                    center = origin + Offset(-radius * 0.69f, radius * 0.4f), radius = radius,
                )
                onDrawBehind {
                    val motion = progress.value
                    val fade = 1f - reveal(motion, 0.55f, 0.94f)
                    drawRect(Color(0xFF101318), alpha = fade)
                    val glowAlpha = fade * reveal(motion, 0f, 0.24f)
                    drawRect(glow, alpha = glowAlpha)
                    drawRect(reflected, alpha = glowAlpha)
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
            painterResource(R.drawable.kaze_chibi_seated),
            contentDescription = null,
            contentScale = ContentScale.Fit,
            modifier = Modifier.size(162.dp)
                .graphicsLayer {
                    val motion = progress.value
                    val sway = sin(reveal(motion, 0.06f, 0.35f) * PI.toFloat())
                    val gather = reveal(motion, 0.40f, 0.69f)
                    rotationZ = -2f * sway
                    translationY = -3.dp.toPx() * sway
                    scaleX = lerp(0.91f + 0.09f * reveal(motion, 0f, 0.22f), 0.68f, gather)
                    scaleY = scaleX
                    alpha = reveal(motion, 0f, 0.15f) * (1f - reveal(motion, 0.54f, 0.70f))
                }
                .drawWithCache {
                    val ribbons = Path()
                    onDrawWithContent {
                        val gather = reveal(progress.value, 0.38f, 0.67f)
                        if (gather == 0f) {
                            drawContent()
                        } else {
                            ribbons.reset()
                            val half = lerp(0.31f, 0.025f, gather) * size.width
                            repeat(3) { index ->
                                val center = size.width * (0.26f + index * 0.24f)
                                val incline = size.width * 0.31f
                                ribbons.moveTo(center + incline - half, 0f)
                                ribbons.lineTo(center + incline + half, 0f)
                                ribbons.lineTo(center - incline + half, size.height)
                                ribbons.lineTo(center - incline - half, size.height)
                                ribbons.close()
                            }
                            clipPath(ribbons) { this@onDrawWithContent.drawContent() }
                        }
                    }
                },
        )
        val sceneWidth = maxWidth
        val sceneHeight = maxHeight
        WindStrokes(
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
                alpha = if (target == null) 1f - travel else 1f
            },
            revealStroke = { reveal(progress.value, 0.46f, 0.71f) },
        )
    }
}

private fun reveal(progress: Float, start: Float, end: Float): Float {
    val fraction = ((progress - start) / (end - start)).coerceIn(0f, 1f)
    return fraction * fraction * (3f - 2f * fraction)
}
