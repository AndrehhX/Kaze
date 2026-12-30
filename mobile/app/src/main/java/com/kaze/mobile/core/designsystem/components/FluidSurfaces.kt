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
import com.kaze.mobile.core.designsystem.theme.LocalAmbientEffects

@Composable
fun Modifier.kazeGlass(shape: Shape, tint: Color = Kaze.colors.primary): Modifier {
    val c = Kaze.colors
    val ambient = LocalAmbientEffects.current
    val highContrast = c.outline.alpha >= 0.45f
    if (highContrast) return clip(shape).background(c.surface).border(1.dp, c.outline, shape)
    val veil = if (c.isLight) 0.92f else 0.86f
    return clip(shape).drawWithCache {
        val body = Brush.linearGradient(
            0f to lerp(c.surfaceHigh, tint, if (c.isLight) 0.05f else 0.08f).copy(alpha = veil),
            0.52f to c.surface.copy(alpha = veil),
            1f to lerp(c.surface, c.background, 0.28f).copy(alpha = (veil + 0.06f).coerceAtMost(0.95f)),
            start = Offset.Zero, end = Offset(size.width, size.height * 1.45f),
        )
        val sheen = Brush.verticalGradient(
            0f to Color.White.copy(alpha = if (c.isLight) 0.16f else 0.045f),
            0.35f to Color.Transparent,
        )
        onDrawBehind {
            drawRect(body)
            drawRect(sheen)
            if (!c.isLight && ambient && !IsSoftwareEmulator) drawRect(FrostGrainBrush, alpha = FrostGrainAlpha)
        }
    }.border(
        1.dp,
        Brush.verticalGradient(
            listOf(
                if (c.isLight) c.outline else Color.White.copy(alpha = 0.11f),
                if (c.isLight) c.outline.copy(alpha = 0.5f) else Color.White.copy(alpha = 0.03f),
            )
        ),
        shape,
    )
}

@Composable
fun Modifier.kazeAtmosphere(tint: Color = Kaze.colors.primary, focus: Float = 0.84f): Modifier {
    val c = Kaze.colors
    val light = c.isLight
    if (c.outline.alpha >= 0.45f) return background(c.background)
    val baseTint = lerp(c.background, tint, if (light) 0.03f else 0.045f)
    return drawWithCache {
        val base = Brush.verticalGradient(0f to baseTint, 0.42f to c.background, 1f to c.background)
        val subject = Brush.radialGradient(
            0f to tint.copy(alpha = if (light) 0.12f else 0.15f),
            0.48f to tint.copy(alpha = if (light) 0.04f else 0.055f),
            1f to Color.Transparent,
            center = Offset(size.width * focus, size.height * 0.08f),
            radius = maxOf(size.width * 0.95f, size.height * 0.34f, 1f),
        )
        val counter = Brush.radialGradient(
            listOf(c.secondary.copy(alpha = if (light) 0.06f else 0.075f), Color.Transparent),
            center = Offset(size.width * (1f - focus), size.height * 0.24f),
            radius = maxOf(size.width * 0.65f, size.height * 0.24f, 1f),
        )
        onDrawBehind {
            drawRect(base)
            drawRect(subject)
            drawRect(counter)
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
