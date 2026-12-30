package com.kaze.mobile.core.designsystem.components

import android.graphics.Bitmap
import android.util.LruCache
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Spacer
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.core.graphics.ColorUtils
import coil3.BitmapImage
import coil3.SingletonImageLoader
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowHardware
import com.kaze.mobile.core.designsystem.motion.KazeMotion
import com.kaze.mobile.core.designsystem.theme.Kaze
import com.kaze.mobile.core.designsystem.theme.LocalAmbientEffects
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlin.math.roundToInt

private val artworkColors = LruCache<String, Color>(64)

/** Paleta armónica derivada de una sola semilla HSL (evita colores chillones que choquen entre sí). */
@Immutable
data class KazeArtworkPalette(
    val accent: Color,
    val container: Color,
    val surface: Color,
    val glow: Color,
) {
    companion object {
        fun from(seed: Color): KazeArtworkPalette {
            val hsl = FloatArray(3)
            ColorUtils.colorToHSL(seed.toArgb(), hsl)
            val sat = hsl[1].coerceIn(0.28f, 0.82f)
            return KazeArtworkPalette(
                accent = Color(ColorUtils.HSLToColor(floatArrayOf(hsl[0], sat, 0.68f))),
                container = Color(ColorUtils.HSLToColor(floatArrayOf(hsl[0], sat * 0.52f, 0.22f))),
                surface = Color(ColorUtils.HSLToColor(floatArrayOf(hsl[0], sat * 0.34f, 0.10f))),
                glow = Color(ColorUtils.HSLToColor(floatArrayOf(hsl[0], sat.coerceAtMost(0.75f), 0.54f))),
            )
        }
    }
}

/** El color del catálogo tiene prioridad. Solo se muestrea el arte visible que carece de paleta. */
@Composable
fun artworkLight(url: String?, color: Color?, fallback: Color): State<Color> {
    val context = LocalContext.current
    val ambient = LocalAmbientEffects.current
    val sampled = produceState(color ?: fallback, url, color, fallback, ambient) {
        value = color ?: fallback
        if (!ambient || color != null || url.isNullOrBlank()) return@produceState
        artworkColors.get(url)?.let {
            value = it
            return@produceState
        }
        val image = SingletonImageLoader.get(context).execute(
            ImageRequest.Builder(context).data(url).size(48, 48).allowHardware(false).build(),
        ) as? SuccessResult ?: return@produceState
        val bitmap = (image.image as? BitmapImage)?.bitmap ?: return@produceState
        val tint = withContext(Dispatchers.Default) { sampleArtwork(bitmap) } ?: return@produceState
        artworkColors.put(url, tint)
        value = tint
    }
    return animateColorAsState(
        sampled.value, tween(if (ambient && !Kaze.reducedMotion) KazeMotion.Ambient else 0), label = "luz de imagen",
    )
}

/**
 * Luz superior dual estilo HomeTopGlow de Mochy: dos focos ovalados en las esquinas
 * con caída cúbica suave de 12 paradas que se desvanecen en draw-phase con ModulateAlpha.
 */
@Composable
fun HomeTopGlow(
    leftUrl: String?,
    leftSeed: Color?,
    rightUrl: String?,
    rightSeed: Color?,
    visibility: () -> Float,
    modifier: Modifier = Modifier,
    depth: Dp = 320.dp,
) {
    val c = Kaze.colors
    if (!LocalAmbientEffects.current || c.outline.alpha >= 0.45f) return
    val left by artworkLight(leftUrl, leftSeed, c.primary)
    val right by artworkLight(rightUrl, rightSeed, c.secondary)
    val peak = if (c.isLight) 0.14f else 0.24f
    val stops = remember { FloatArray(13) { it / 12f } }
    Spacer(
        modifier
            .graphicsLayer {
                alpha = visibility().coerceIn(0f, 1f)
                compositingStrategy = CompositingStrategy.ModulateAlpha
            }
            .drawWithCache {
                val h = depth.toPx().coerceAtLeast(1f)
                val r = maxOf(size.width * 0.78f, h)
                val leftBrush = Brush.radialGradient(
                    colorStops = Array(stops.size) { i ->
                        val t = stops[i]
                        val rem = 1f - t
                        val falloff = rem * rem * (3f - 2f * rem)
                        t to left.copy(alpha = peak * falloff)
                    },
                    center = Offset(size.width * 0.08f, 0f),
                    radius = r,
                )
                val rightBrush = Brush.radialGradient(
                    colorStops = Array(stops.size) { i ->
                        val t = stops[i]
                        val rem = 1f - t
                        val falloff = rem * rem * (3f - 2f * rem)
                        t to right.copy(alpha = peak * 0.85f * falloff)
                    },
                    center = Offset(size.width * 0.92f, 0f),
                    radius = r,
                )
                onDrawBehind {
                    drawRect(leftBrush, size = size.copy(height = minOf(size.height, h * 1.4f)))
                    drawRect(rightBrush, size = size.copy(height = minOf(size.height, h * 1.4f)))
                }
            },
    )
}

/** Degradado oscuro tintado desde la semilla de una portada (oscurecido 68% -> 78% -> 88%). */
@Composable
fun Modifier.kazeCoverTint(seedColor: Color?): Modifier {
    val c = Kaze.colors
    val ambient = LocalAmbientEffects.current
    if (!ambient || seedColor == null || c.outline.alpha >= 0.45f) {
        return drawBehind { drawRect(c.surface) }
    }
    val tint = remember(seedColor) { KazeArtworkPalette.from(seedColor).glow }
    return drawWithCache {
        val brush = Brush.verticalGradient(
            0f to lerp(tint, c.surface, if (c.isLight) 0.82f else 0.68f),
            0.5f to lerp(tint, c.surface, if (c.isLight) 0.90f else 0.78f),
            1f to lerp(tint, c.background, if (c.isLight) 0.94f else 0.88f),
        )
        onDrawBehind { drawRect(brush) }
    }
}

private fun sampleArtwork(bitmap: Bitmap): Color? {
    val hueWeights = FloatArray(12)
    val hue = FloatArray(3)
    val red = FloatArray(12)
    val green = FloatArray(12)
    val blue = FloatArray(12)
    for (y in 0 until 16) {
        for (x in 0 until 16) {
            val pixel = bitmap.getPixel(x * bitmap.width / 16, y * bitmap.height / 16)
            if (android.graphics.Color.alpha(pixel) < 200) continue
            android.graphics.Color.colorToHSV(pixel, hue)
            if (hue[1] < 0.17f || hue[2] !in 0.16f..0.97f) continue
            val bin = (hue[0] / 30f).toInt().coerceIn(0, 11)
            val weight = hue[1] * hue[2]
            hueWeights[bin] += weight
            red[bin] += android.graphics.Color.red(pixel) * weight
            green[bin] += android.graphics.Color.green(pixel) * weight
            blue[bin] += android.graphics.Color.blue(pixel) * weight
        }
    }
    val winner = hueWeights.indices.maxBy { hueWeights[it] }
    val total = hueWeights[winner]
    if (total < 1f) return null
    return Color(
        (red[winner] / total).roundToInt().coerceIn(0, 255),
        (green[winner] / total).roundToInt().coerceIn(0, 255),
        (blue[winner] / total).roundToInt().coerceIn(0, 255),
    )
}
