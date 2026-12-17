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
fun Modifier.kazeGlass(shape: Shape): Modifier {
    val c = Kaze.colors
    val highContrast = c.outline.alpha >= 0.45f
    val opacity = if (highContrast) 1f else if (c.isLight) 0.97f else 0.91f
    return clip(shape)
        .background(
            Brush.verticalGradient(
                listOf(lerp(c.surface, c.surfaceHigh, 0.45f).copy(alpha = opacity), c.surface.copy(alpha = opacity)),
            ),
        )
        .border(1.dp, c.outline, shape)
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
