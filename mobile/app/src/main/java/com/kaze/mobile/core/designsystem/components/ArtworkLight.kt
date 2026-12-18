package com.kaze.mobile.core.designsystem.components

import android.graphics.Bitmap
import android.util.LruCache
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.produceState
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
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

private val artworkColors = LruCache<String, Color>(48)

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
