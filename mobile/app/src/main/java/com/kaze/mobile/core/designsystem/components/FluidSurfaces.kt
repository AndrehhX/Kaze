package com.kaze.mobile.core.designsystem.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.unit.dp
import com.kaze.mobile.core.designsystem.theme.Kaze

@Composable
fun Modifier.kazeGlass(shape: Shape, tint: Color = Kaze.colors.primary): Modifier {
    val c = Kaze.colors
    val highContrast = c.outline.alpha >= 0.45f
    if (highContrast) return clip(shape).background(c.surface).border(1.dp, c.outline, shape)
    val veil = if (c.isLight) 0.98f else 0.96f
    return clip(shape).drawWithCache {
        val body = Brush.linearGradient(
            0f to lerp(c.surfaceHigh, tint, if (c.isLight) 0.06f else 0.09f).copy(alpha = veil),
            0.48f to c.surface.copy(alpha = veil),
            1f to lerp(c.surface, c.background, 0.32f).copy(alpha = veil),
            start = Offset.Zero, end = Offset(size.width, size.height * 1.6f),
        )
        onDrawBehind { drawRect(body) }
    }.border(
        1.dp, Brush.verticalGradient(listOf(c.text.copy(alpha = 0.15f), c.text.copy(alpha = 0.05f))), shape,
    )
}

@Composable
fun Modifier.kazeAtmosphere(tint: Color = Kaze.colors.primary, focus: Float = 0.84f): Modifier {
    val c = Kaze.colors
    val light = c.isLight
    if (c.outline.alpha >= 0.45f) return background(c.background)
    val baseTint = lerp(c.background, c.secondary, if (light) 0.035f else 0.07f)
    return drawWithCache {
        val base = Brush.verticalGradient(0f to baseTint, 0.62f to c.background, 1f to c.background)
        val subject = Brush.radialGradient(
            0f to tint.copy(alpha = if (light) 0.17f else 0.23f),
            0.43f to tint.copy(alpha = if (light) 0.07f else 0.11f),
            1f to Color.Transparent,
            center = Offset(size.width * focus, size.height * 0.15f),
            radius = maxOf(size.width * 1.10f, size.height * 0.44f, 1f),
        )
        val blue = Brush.radialGradient(
            listOf(c.secondary.copy(alpha = if (light) 0.10f else 0.15f), Color.Transparent),
            center = Offset(size.width * (1f - focus), size.height * 0.48f),
            radius = maxOf(size.width * 0.82f, size.height * 0.31f, 1f),
        )
        onDrawBehind {
            drawRect(base)
            drawRect(subject)
            drawRect(blue)
        }
    }
}

/** La luz se expande con el tamaño real de la superficie y queda debajo de su contenido. */
fun Modifier.kazeAmbientLight(tint: Color, strength: Float, centerX: Float = 0.76f, centerY: Float = 0.12f): Modifier = drawWithCache {
    val glow = Brush.radialGradient(
        listOf(tint.copy(alpha = strength), Color.Transparent),
        center = Offset(size.width * centerX, size.height * centerY),
        radius = maxOf(size.width, size.height, 1f) * 0.88f,
    )
    onDrawBehind { drawRect(glow) }
}
