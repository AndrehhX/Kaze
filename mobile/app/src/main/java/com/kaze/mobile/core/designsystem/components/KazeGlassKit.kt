package com.kaze.mobile.core.designsystem.components

import android.graphics.Bitmap
import android.graphics.RenderNode
import android.os.Build
import androidx.annotation.RequiresApi
import androidx.compose.foundation.Canvas as ComposeCanvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlurEffect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageShader
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.TileMode
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.kaze.mobile.core.designsystem.theme.Kaze
import com.kaze.mobile.core.designsystem.theme.LocalAmbientEffects
import kotlin.math.abs

/** Evita RenderNode/RenderEffect/ImageShader en emuladores con SwiftShader/gfxstream (inestables en GLES software). */
internal val IsSoftwareEmulator: Boolean =
    Build.HARDWARE.equals("ranchu", ignoreCase = true) ||
        Build.HARDWARE.equals("goldfish", ignoreCase = true) ||
        Build.FINGERPRINT.contains("generic", ignoreCase = true) ||
        Build.MODEL.contains("sdk_gphone", ignoreCase = true)

/** Ruido sutil anti-banding compartido por todas las superficies de cristal oscuro. */
internal val FrostGrainBrush: ShaderBrush by lazy {
    val size = 64
    val random = java.util.Random(0x4B415A45)
    val pixels = IntArray(size * size) {
        val alpha = random.nextInt(256) shl 24
        if (random.nextBoolean()) alpha or 0xFFFFFF else alpha
    }
    val tile = Bitmap.createBitmap(pixels, size, size, Bitmap.Config.ARGB_8888)
    ShaderBrush(ImageShader(tile.asImageBitmap(), TileMode.Repeated, TileMode.Repeated))
}

internal const val FrostGrainAlpha = 0.032f

/**
 * Estado compartido del fondo grabado para desenfoque en vivo (API 31+).
 * Las referencias a RenderNode viven como Any? para evitar VerifyError en Android 8–9.
 */
@Stable
class KazeGlassState {
    var renderNode: Any? = null
    internal var rootCoords: LayoutCoordinates? = null
    internal var rawRootPosition: Offset = Offset.Zero
    var hasContent by mutableStateOf(false)
        internal set

    /**
     * Verdadero mientras [kazeGlassRoot] graba el contenido en [renderNode]. Una superficie
     * hija que dibujara ese mismo nodo durante la grabación crearía un ciclo que tumba la app.
     */
    internal var recording: Boolean = false

    internal fun relativeOffsetOf(coords: LayoutCoordinates): Offset {
        val root = rootCoords
        if (root != null && root.isAttached && coords.isAttached) {
            return runCatching { root.localPositionOf(coords, Offset.Zero) }
                .getOrElse { coords.positionInWindow() - rawRootPosition }
        }
        return coords.positionInWindow() - rawRootPosition
    }

    fun discard() {
        if (hasContent) hasContent = false
        val node = renderNode ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) glassNodeDiscard(node)
    }
}

val LocalKazeGlassState = staticCompositionLocalOf<KazeGlassState?> { null }

/**
 * Estado global de compresión sutil para barras flotantes al hacer scroll profundo.
 */
@Stable
class ChromeScrollCollapseState {
    var collapsed by mutableStateOf(false)
        private set
    private var accumulatedDown = 0f
    private var accumulatedUp = 0f
    private val thresholdPx = 180f

    fun onVerticalDelta(dy: Float) {
        if (dy < -0.5f) {
            accumulatedUp = 0f
            accumulatedDown += -dy
            if (!collapsed && accumulatedDown >= thresholdPx) {
                collapsed = true
                accumulatedDown = 0f
            }
        } else if (dy > 0.5f) {
            accumulatedDown = 0f
            accumulatedUp += dy
            if (collapsed && accumulatedUp >= thresholdPx * 0.45f) {
                collapsed = false
                accumulatedUp = 0f
            }
        }
    }

    fun expand() {
        accumulatedDown = 0f
        accumulatedUp = 0f
        if (collapsed) collapsed = false
    }
}

val LocalChromeScrollCollapse = staticCompositionLocalOf<ChromeScrollCollapseState?> { null }

@RequiresApi(Build.VERSION_CODES.Q)
private fun glassNodeFor(existing: Any?, width: Int, height: Int): Any =
    (existing as? RenderNode ?: RenderNode("KazeGlassRoot")).apply { setPosition(0, 0, width, height) }

@RequiresApi(Build.VERSION_CODES.Q)
private fun glassNodeHasContent(node: Any): Boolean = (node as RenderNode).hasDisplayList()

@RequiresApi(Build.VERSION_CODES.Q)
private fun glassNodeDiscard(node: Any) {
    (node as RenderNode).discardDisplayList()
}

@RequiresApi(Build.VERSION_CODES.Q)
private fun glassNodeBeginRecording(node: Any): android.graphics.Canvas = (node as RenderNode).beginRecording()

@RequiresApi(Build.VERSION_CODES.Q)
private fun glassNodeEndRecording(node: Any) {
    (node as RenderNode).endRecording()
}

@RequiresApi(Build.VERSION_CODES.Q)
private fun android.graphics.Canvas.drawGlassNode(node: Any) {
    drawRenderNode(node as RenderNode)
}

/**
 * Aísla repintados continuos usando la capa nativa de Compose (sin secuestrar drawContext.canvas).
 */
fun Modifier.damageBoundary(): Modifier = this.graphicsLayer { clip = true }

/**
 * Graba el contenido desplazable en un RenderNode para que barras flotantes apliquen blur real.
 */
fun Modifier.kazeGlassRoot(
    state: KazeGlassState,
    active: () -> Boolean = { true },
): Modifier = this
    .onGloballyPositioned { coords ->
        state.rootCoords = coords
        val pos = coords.positionInWindow()
        if (abs(pos.x - state.rawRootPosition.x) > 0.5f || abs(pos.y - state.rawRootPosition.y) > 0.5f) {
            state.rawRootPosition = pos
        }
    }
    .drawWithCache {
        val w = size.width.toInt()
        val h = size.height.toInt()
        val node = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !IsSoftwareEmulator && w > 0 && h > 0) {
            glassNodeFor(state.renderNode, w, h)
        } else null
        state.renderNode = node
        onDrawWithContent {
            val target = drawContext.canvas
            val canRecord = node != null && !IsSoftwareEmulator && active() && !state.recording &&
                target.nativeCanvas.isHardwareAccelerated
            if (node != null && canRecord) {
                state.recording = true
                val rec = glassNodeBeginRecording(node)
                drawContext.canvas = Canvas(rec)
                try {
                    drawContent()
                } finally {
                    drawContext.canvas = target
                    glassNodeEndRecording(node)
                    state.recording = false
                }
                val ready = glassNodeHasContent(node)
                if (state.hasContent != ready) state.hasContent = ready
                if (ready) {
                    drawIntoCanvas { it.nativeCanvas.drawGlassNode(node) }
                }
            } else {
                // Sin grabación (p. ej. fuera de una pestaña superior) el RenderNode contiene una
                // foto vieja: las superficies hijas no deben dibujarla.
                if (state.hasContent && (node == null || !active())) state.hasContent = false
                drawContent()
            }
        }
    }

/** Hairline interior de 2 px reales estilo Mochy para que el cristal tenga filo sin parecer un borde grueso. */
fun DrawScope.drawChromeHairline(cornerRadius: Float, light: Boolean, alpha: Float = 1f) {
    val widthPx = 2f
    val half = widthPx / 2f
    val line = if (light) Color.Black.copy(alpha = 0.08f) else Color.White.copy(alpha = 0.068f)
    drawRoundRect(
        color = line,
        topLeft = Offset(half, half),
        size = Size((size.width - widthPx).coerceAtLeast(0f), (size.height - widthPx).coerceAtLeast(0f)),
        cornerRadius = CornerRadius((cornerRadius - half).coerceAtLeast(0f)),
        style = Stroke(widthPx),
        alpha = alpha,
    )
}

/**
 * Superficie de cristal esmerilado real para barras flotantes (NavBar, Mini-Player, WatchBar).
 * En Android 12+ con GPU real usa Compose BlurEffect sobre un Canvas hijo sin grabaciones reentrantes;
 * en API 26–30 y emuladores con SwiftShader cae a un cristal traslúcido limpio.
 */
@Composable
fun FrostedChromeSurface(
    modifier: Modifier = Modifier,
    glassState: KazeGlassState? = LocalKazeGlassState.current,
    accentWash: Color = Color.Transparent,
    blurRadiusPx: Float = 44f,
    cornerRadiusDp: Dp = 32.dp,
) {
    val c = Kaze.colors
    val ambient = LocalAmbientEffects.current
    val highContrast = c.outline.alpha >= 0.45f
    if (highContrast) {
        Box(modifier.background(c.surface))
        return
    }
    var localOffset by remember { mutableStateOf(Offset.Zero) }
    val foundationColor = if (c.isLight) c.surface else Color(0xFF121318)
    val tintBase = foundationColor.copy(alpha = if (c.isLight) 0.84f else 0.78f)
    val fallbackBase = foundationColor.copy(alpha = if (c.isLight) 0.90f else 0.86f)
    val useLiveBlur = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
        !IsSoftwareEmulator &&
        ambient &&
        glassState != null &&
        glassState.hasContent &&
        glassState.renderNode != null

    Box(
        modifier = modifier.onGloballyPositioned { coords ->
            val state = glassState ?: return@onGloballyPositioned
            val next = state.relativeOffsetOf(coords)
            if (abs(next.x - localOffset.x) > 0.5f || abs(next.y - localOffset.y) > 0.5f) {
                localOffset = next
            }
        },
    ) {
        if (useLiveBlur) {
            ComposeCanvas(
                modifier = Modifier
                    .fillMaxSize()
                    .graphicsLayer {
                        clip = true
                        renderEffect = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                            BlurEffect(blurRadiusPx, blurRadiusPx, TileMode.Clamp)
                        } else null
                    },
            ) {
                drawRect(foundationColor)
                val src = glassState?.renderNode
                if (src != null && glassState?.recording == false &&
                    Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && glassNodeHasContent(src)
                ) {
                    translate(left = -localOffset.x, top = -localOffset.y) {
                        drawIntoCanvas { it.nativeCanvas.drawGlassNode(src) }
                    }
                }
            }
        }
        Box(
            Modifier
                .fillMaxSize()
                .drawWithCache {
                    val specular = Brush.verticalGradient(
                        0f to Color.White.copy(alpha = if (c.isLight) 0.20f else 0.055f),
                        0.35f to Color.Transparent,
                        1f to Color.Black.copy(alpha = if (c.isLight) 0.02f else 0.14f),
                    )
                    val cornerPx = cornerRadiusDp.toPx().coerceAtMost(size.height / 2f)
                    onDrawBehind {
                        drawRect(if (useLiveBlur) tintBase else fallbackBase)
                        if (accentWash.alpha > 0.01f) {
                            drawRect(accentWash.copy(alpha = (accentWash.alpha * 0.16f).coerceIn(0f, 0.22f)))
                        }
                        drawRect(specular)
                        if (!c.isLight && ambient && !IsSoftwareEmulator) {
                            drawRect(FrostGrainBrush, alpha = FrostGrainAlpha)
                        }
                        drawChromeHairline(cornerPx, c.isLight)
                    }
                },
        )
    }
}

/**
 * Fondo de degradado progresivo para barras superiores colapsables al hacer scroll.
 */
@Composable
fun ProgressiveTopBlur(
    collapseProgress: () -> Float,
    modifier: Modifier = Modifier,
    height: Dp = 112.dp,
) {
    val c = Kaze.colors
    Box(
        modifier
            .fillMaxWidth()
            .height(height)
            .drawBehind {
                val p = collapseProgress().coerceIn(0f, 1f)
                if (p <= 0.01f) return@drawBehind
                val brush = Brush.verticalGradient(
                    0f to c.background.copy(alpha = 0.96f * p),
                    0.58f to c.background.copy(alpha = 0.86f * p),
                    0.85f to c.background.copy(alpha = 0.36f * p),
                    1f to Color.Transparent,
                )
                drawRect(brush)
                if (!c.isLight && !IsSoftwareEmulator) {
                    drawRect(FrostGrainBrush, alpha = FrostGrainAlpha * p)
                }
                drawLine(
                    color = lerp(Color.Transparent, c.outline, p * 0.65f),
                    start = Offset(0f, size.height - 1f),
                    end = Offset(size.width, size.height - 1f),
                    strokeWidth = 1f,
                )
            },
    )
}
