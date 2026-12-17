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
    val veil = if (c.isLight) 0.96f else 0.93f
    return clip(shape).drawWithCache {
        val body = Brush.verticalGradient(
            0f to lerp(c.surfaceHigh, tint, if (c.isLight) 0.05f else 0.10f).copy(alpha = veil),
            1f to c.surface.copy(alpha = veil),
        )
        onDrawBehind { drawRect(body) }
    }.border(
        1.dp, Brush.verticalGradient(listOf(c.text.copy(alpha = 0.14f), c.outline.copy(alpha = 0.10f))), shape,
    )
}

@Composable
fun Modifier.kazeAtmosphere(tint: Color = Kaze.colors.primary): Modifier {
    val c = Kaze.colors
    val light = c.isLight
    val plum = lerp(c.background, tint, if (light) 0.09f else 0.19f)
    return drawWithCache {
        val base = Brush.verticalGradient(0f to plum, 0.55f to c.background, 1f to c.background)
        val rose = Brush.radialGradient(
            listOf(c.accent.copy(alpha = if (light) 0.13f else 0.20f), Color.Transparent),
            center = Offset(size.width * 0.9f, size.height * 0.18f),
            radius = (size.width * 0.9f).coerceAtLeast(1f),
        )
        val blue = Brush.radialGradient(
            listOf(c.secondary.copy(alpha = if (light) 0.11f else 0.17f), Color.Transparent),
            center = Offset(size.width * 0.05f, size.height * 0.42f),
            radius = (size.width * 0.9f).coerceAtLeast(1f),
        )
        onDrawBehind { drawRect(base); drawRect(rose); drawRect(blue) }
    }
}

/** La luz se expande con el tamaño real de la superficie y queda debajo de su contenido. */
fun Modifier.kazeAmbientLight(tint: Color, strength: Float, centerX: Float = 0.76f): Modifier = drawWithCache {
    val glow = Brush.radialGradient(
        listOf(tint.copy(alpha = strength), Color.Transparent),
        center = Offset(size.width * centerX, size.height * 0.12f),
        radius = maxOf(size.width, size.height, 1f) * 0.88f,
    )
    onDrawBehind { drawRect(glow) }
}
