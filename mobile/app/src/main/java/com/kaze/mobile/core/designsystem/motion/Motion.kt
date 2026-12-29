package com.kaze.mobile.core.designsystem.motion

import androidx.compose.animation.AnimatedContentTransitionScope
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.SpringSpec
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.IntOffset
import androidx.navigation.NavBackStackEntry
import com.kaze.mobile.core.designsystem.theme.Kaze
import com.kaze.mobile.core.designsystem.theme.MotionPersonality
import kotlinx.coroutines.delay

/** Tokens físicos calibrados (estilo iOS/Mochy) para transiciones fluidas e interrumpibles. */
object KazeSpringTokens {
    val Sheet: SpringSpec<Float> = spring(dampingRatio = 0.92f, stiffness = 340f, visibilityThreshold = 0.0005f)
    val NavSlide: SpringSpec<IntOffset> = spring(dampingRatio = 0.92f, stiffness = 420f)
    val NavFade: SpringSpec<Float> = spring(dampingRatio = 1f, stiffness = 480f)
    val Header: SpringSpec<Float> = spring(dampingRatio = 0.90f, stiffness = 360f, visibilityThreshold = 0.001f)
    val Morph: SpringSpec<Float> = spring(dampingRatio = 0.88f, stiffness = 300f, visibilityThreshold = 0.0005f)
    val Snappy: SpringSpec<Float> = spring(dampingRatio = 0.82f, stiffness = 460f, visibilityThreshold = 0.001f)
    val ContainerOpen: SpringSpec<Float> = spring(dampingRatio = 0.88f, stiffness = 160f)
    val ContainerCloseEasing = CubicBezierEasing(0.26f, 0.04f, 0.0f, 1.0f)
    val RevealEasing = CubicBezierEasing(0.2f, 0.0f, 0.0f, 1.0f)
}

object KazeMotion {
    const val Launch = 1850
    const val Micro = 150
    const val Controls = 220
    const val Navigation = 300
    const val Ambient = 480

    fun <T> spec(personality: MotionPersonality, reduced: Boolean): FiniteAnimationSpec<T> = when {
        reduced -> tween(0)
        personality == MotionPersonality.SPRING -> spring(dampingRatio = 0.86f, stiffness = 360f)
        personality == MotionPersonality.SOFT -> spring(dampingRatio = 0.92f, stiffness = Spring.StiffnessLow)
        personality == MotionPersonality.DIRECTIONAL -> tween(260)
        else -> tween(320)
    }

    private fun offsetSpec(p: MotionPersonality): FiniteAnimationSpec<IntOffset> = when (p) {
        MotionPersonality.SPRING -> KazeSpringTokens.NavSlide
        MotionPersonality.SOFT -> spring(dampingRatio = 1f, stiffness = Spring.StiffnessLow)
        MotionPersonality.DIRECTIONAL -> tween(240)
        MotionPersonality.MINIMAL -> tween(Navigation)
    }

    /** Screen enter transition; each theme moves differently. */
    fun enter(p: MotionPersonality, reduced: Boolean): AnimatedContentTransitionScope<NavBackStackEntry>.() -> EnterTransition = {
        if (reduced) fadeIn(tween(0)) else when (p) {
            MotionPersonality.SPRING -> slideInHorizontally(offsetSpec(p)) { it / 4 } +
                fadeIn(KazeSpringTokens.NavFade) +
                scaleIn(initialScale = 0.97f, animationSpec = KazeSpringTokens.Morph)
            MotionPersonality.SOFT -> fadeIn(tween(340)) + scaleIn(initialScale = 0.95f, animationSpec = spring(1f, Spring.StiffnessLow))
            MotionPersonality.DIRECTIONAL -> slideInHorizontally(offsetSpec(p)) { it } + fadeIn(tween(120))
            MotionPersonality.MINIMAL -> fadeIn(tween(300))
        }
    }

    fun exit(p: MotionPersonality, reduced: Boolean): AnimatedContentTransitionScope<NavBackStackEntry>.() -> ExitTransition = {
        if (reduced) fadeOut(tween(0)) else when (p) {
            MotionPersonality.SPRING -> fadeOut(tween(190, easing = KazeSpringTokens.RevealEasing)) +
                scaleOut(targetScale = 0.94f, animationSpec = KazeSpringTokens.Morph)
            MotionPersonality.SOFT -> fadeOut(tween(240))
            MotionPersonality.DIRECTIONAL -> slideOutHorizontally(offsetSpec(p)) { -it / 3 } + fadeOut(tween(200))
            MotionPersonality.MINIMAL -> fadeOut(tween(220))
        }
    }

    fun popEnter(p: MotionPersonality, reduced: Boolean): AnimatedContentTransitionScope<NavBackStackEntry>.() -> EnterTransition = {
        if (reduced) fadeIn(tween(0)) else when (p) {
            MotionPersonality.SPRING -> fadeIn(KazeSpringTokens.NavFade) +
                scaleIn(initialScale = 0.94f, animationSpec = KazeSpringTokens.Morph)
            MotionPersonality.DIRECTIONAL -> slideInHorizontally(offsetSpec(p)) { -it / 3 } + fadeIn(tween(200))
            else -> fadeIn(tween(260)) + scaleIn(initialScale = 0.98f)
        }
    }

    fun popExit(p: MotionPersonality, reduced: Boolean): AnimatedContentTransitionScope<NavBackStackEntry>.() -> ExitTransition = {
        if (reduced) fadeOut(tween(0)) else when (p) {
            MotionPersonality.SPRING -> slideOutHorizontally(offsetSpec(p)) { it / 3 } +
                fadeOut(tween(190, easing = KazeSpringTokens.ContainerCloseEasing))
            MotionPersonality.SOFT -> fadeOut(tween(260)) + scaleOut(targetScale = 0.95f)
            MotionPersonality.DIRECTIONAL -> slideOutHorizontally(offsetSpec(p)) { it } + fadeOut(tween(120))
            MotionPersonality.MINIMAL -> fadeOut(tween(220))
        }
    }

    fun topLevelEnter(reduced: Boolean): EnterTransition =
        if (reduced) fadeIn(tween(0))
        else fadeIn(tween(210, easing = KazeSpringTokens.RevealEasing)) +
            scaleIn(initialScale = 0.985f, animationSpec = KazeSpringTokens.Header)

    fun topLevelExit(reduced: Boolean): ExitTransition =
        if (reduced) fadeOut(tween(0))
        else fadeOut(tween(150, easing = KazeSpringTokens.RevealEasing))

    fun sheetEnter(): EnterTransition = slideInVertically(KazeSpringTokens.NavSlide) { it / 3 } + fadeIn(KazeSpringTokens.NavFade)
    fun sheetExit(): ExitTransition = slideOutVertically { it / 3 } + fadeOut(tween(180))
}

/** Tactile press feedback: a short squash that respects reduced motion. */
fun Modifier.pressScale(interaction: MutableInteractionSource, pressed: Float = 0.96f): Modifier = composed {
    val isPressed by interaction.collectIsPressedAsState()
    val reduced = Kaze.reducedMotion
    val scale by animateFloatAsState(
        targetValue = if (isPressed && !reduced) pressed else 1f,
        animationSpec = KazeSpringTokens.Snappy,
        label = "press",
    )
    graphicsLayer { scaleX = scale; scaleY = scale }
}

/** Presión con inclinación sutil 3D para barras flotantes y tarjetas destacadas. */
fun Modifier.press3D(
    interaction: MutableInteractionSource,
    maxTilt: Float = 3.5f,
    pressedScale: Float = 0.975f,
): Modifier = composed {
    val isPressed by interaction.collectIsPressedAsState()
    val reduced = Kaze.reducedMotion
    val scale by animateFloatAsState(
        targetValue = if (isPressed && !reduced) pressedScale else 1f,
        animationSpec = KazeSpringTokens.Snappy,
        label = "press3d-scale",
    )
    val tilt by animateFloatAsState(
        targetValue = if (isPressed && !reduced) maxTilt else 0f,
        animationSpec = KazeSpringTokens.Snappy,
        label = "press3d-tilt",
    )
    graphicsLayer {
        scaleX = scale
        scaleY = scale
        rotationX = -tilt * 0.45f
        cameraDistance = 14f * density
    }
}

/** Registro persistente de claves ya animadas para evitar que el scroll hacia atrás re-dispare reveals. */
@Stable
class RevealSeenState(initial: Collection<String> = emptyList()) {
    private val seen = HashSet(initial)
    fun hasSeen(key: String): Boolean = key in seen
    fun markSeen(key: String) { seen.add(key) }

    companion object {
        val Saver: Saver<RevealSeenState, ArrayList<String>> = Saver(
            save = { ArrayList(it.seen) },
            restore = { RevealSeenState(it) },
        )
    }
}

@Composable
fun rememberRevealSeenState(): RevealSeenState =
    rememberSaveable(saver = RevealSeenState.Saver) { RevealSeenState() }

/**
 * Revelado suave una sola vez por clave usando ModulateAlpha (sin crear capas GPU offscreen por tarjeta).
 */
fun Modifier.revealOnAppear(
    key: String,
    seen: RevealSeenState,
    index: Int = 0,
    enabled: Boolean = true,
): Modifier = composed {
    val reduced = Kaze.reducedMotion
    val alreadySeen = remember(key) { seen.hasSeen(key) }
    if (reduced || !enabled || alreadySeen) return@composed this
    val progress = remember(key) { Animatable(0f) }
    LaunchedEffect(key) {
        seen.markSeen(key)
        delay((index.coerceAtMost(6) * 42L))
        progress.animateTo(1f, tween(420, easing = KazeSpringTokens.RevealEasing))
    }
    graphicsLayer {
        val p = progress.value
        alpha = p
        translationY = (1f - p) * 28f
        compositingStrategy = CompositingStrategy.ModulateAlpha
    }
}

/** Staggered reveal for list items the first time they compose. */
fun Modifier.staggeredReveal(index: Int, enabled: Boolean = true): Modifier = composed {
    val reduced = Kaze.reducedMotion
    if (reduced || !enabled) return@composed this
    val progress = remember { Animatable(0f) }
    LaunchedEffect(Unit) {
        delay((index.coerceAtMost(6) * 42L))
        progress.animateTo(1f, tween(420, easing = KazeSpringTokens.RevealEasing))
    }
    graphicsLayer {
        val p = progress.value
        alpha = p
        translationY = (1f - p) * 28f
        compositingStrategy = CompositingStrategy.ModulateAlpha
    }
}
