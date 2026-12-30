package com.kaze.mobile.ui.shared

import android.util.LruCache
import androidx.compose.animation.AnimatedVisibilityScope
import androidx.compose.animation.BoundsTransform
import androidx.compose.animation.ExperimentalSharedTransitionApi
import androidx.compose.animation.SharedTransitionScope
import androidx.compose.animation.core.spring
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import com.kaze.mobile.core.designsystem.theme.LocalReducedMotion
import com.kaze.mobile.domain.model.Anime

@OptIn(ExperimentalSharedTransitionApi::class)
val LocalSharedTransitionScope = compositionLocalOf<SharedTransitionScope?> { null }
val LocalNavAnimatedScope = compositionLocalOf<AnimatedVisibilityScope?> { null }

/**
 * Caché de vista previa (equivalente a containerTransformCover de Mochy):
 * permite que la ficha de un anime pinte portada, banner, color y título en el frame 0
 * mientras se descarga el resto de metadatos de AniList.
 */
object CoverPreviewCache {
    private val cache = LruCache<Int, Anime>(36)

    fun rememberAnime(anime: Anime) {
        cache.put(anime.id, anime)
    }

    fun get(animeId: Int): Anime? = cache.get(animeId)
}

@OptIn(ExperimentalSharedTransitionApi::class)
private val PosterBoundsTransform = BoundsTransform { _, _ ->
    spring(dampingRatio = 0.88f, stiffness = 220f)
}

/**
 * Signature interaction #2 — poster expansion: the tapped poster morphs into the
 * detail header. Keys include the rail name so the same anime in two rails never collides.
 */
@OptIn(ExperimentalSharedTransitionApi::class)
fun Modifier.sharedPoster(key: String?): Modifier = composed {
    val shared = LocalSharedTransitionScope.current
    val anim = LocalNavAnimatedScope.current
    if (key == null || shared == null || anim == null || LocalReducedMotion.current) return@composed this
    with(shared) {
        this@composed.sharedElement(
            sharedContentState = rememberSharedContentState("poster-$key"),
            animatedVisibilityScope = anim,
            boundsTransform = PosterBoundsTransform,
        )
    }
}

/** Transición de contenedor completo para tarjetas de ajustes, colecciones y herramientas. */
@OptIn(ExperimentalSharedTransitionApi::class)
fun Modifier.kazeSharedCard(key: String?): Modifier = composed {
    val shared = LocalSharedTransitionScope.current
    val anim = LocalNavAnimatedScope.current
    if (key == null || shared == null || anim == null || LocalReducedMotion.current) return@composed this
    with(shared) {
        this@composed.sharedBounds(
            sharedContentState = rememberSharedContentState("card-$key"),
            animatedVisibilityScope = anim,
            boundsTransform = PosterBoundsTransform,
        )
    }
}
