package com.kaze.mobile.feature.onboarding

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.kaze.mobile.core.designsystem.components.KazeButton
import com.kaze.mobile.core.designsystem.components.KazeButtonKind
import com.kaze.mobile.core.designsystem.components.KazeChip
import com.kaze.mobile.core.designsystem.components.KazeMascot
import com.kaze.mobile.core.designsystem.components.KazeWindMark
import com.kaze.mobile.core.designsystem.components.MascotPose
import com.kaze.mobile.core.designsystem.components.kazeAmbientLight
import com.kaze.mobile.core.designsystem.haptics.KazeHapticCue
import com.kaze.mobile.core.designsystem.haptics.LocalKazeHaptics
import com.kaze.mobile.core.designsystem.motion.KazeSpringTokens
import com.kaze.mobile.core.designsystem.theme.Kaze
import com.kaze.mobile.core.designsystem.theme.KazeThemeId
import com.kaze.mobile.domain.model.AniListCatalog
import com.kaze.mobile.feature.settings.SettingsViewModel
import com.kaze.mobile.feature.settings.ThemePreviewCard

@Composable
fun OnboardingScreen(onDone: () -> Unit, vm: SettingsViewModel = hiltViewModel()) {
    val prefs by vm.state.collectAsStateWithLifecycle()
    var step by rememberSaveable { mutableIntStateOf(0) }
    var genres by rememberSaveable { mutableStateOf(setOf<String>()) }
    val c = Kaze.colors
    val reduced = Kaze.reducedMotion
    val haptics = LocalKazeHaptics.current

    Column(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing).padding(24.dp)) {
        Row(Modifier.fillMaxWidth().padding(top = 6.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
            repeat(3) { i ->
                val active = i == step
                val width by animateDpAsState(
                    targetValue = if (active) 32.dp else 10.dp,
                    animationSpec = if (reduced) tween(0) else spring(dampingRatio = 0.78f, stiffness = 420f),
                    label = "step-dot",
                )
                Box(
                    Modifier
                        .padding(horizontal = 4.dp)
                        .height(5.dp)
                        .width(width)
                        .clip(CircleShape)
                        .background(if (i <= step) c.primary else c.text.copy(alpha = 0.18f)),
                )
            }
        }
        AnimatedContent(
            step,
            Modifier.weight(1f),
            transitionSpec = {
                if (reduced) fadeIn(tween(0)) togetherWith fadeOut(tween(0))
                else {
                    val forward = targetState > initialState
                    (slideInHorizontally(KazeSpringTokens.NavSlide) { if (forward) it / 3 else -it / 3 } +
                        fadeIn(KazeSpringTokens.NavFade)) togetherWith
                        (slideOutHorizontally(KazeSpringTokens.NavSlide) { if (forward) -it / 4 else it / 4 } +
                            fadeOut(tween(180)))
                }
            },
            label = "onboarding",
        ) { s ->
            when (s) {
                0 -> Welcome()
                1 -> Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = 24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("Elige tu estilo visual", style = Kaze.type.headline, color = c.text, modifier = Modifier.semantics { heading() })
                    Text("Cada tema transforma formas, tipografía y movimiento. Puedes cambiarlo en cualquier momento en Ajustes.", style = Kaze.type.body, color = c.textMuted)
                    Spacer(Modifier.height(4.dp))
                    KazeThemeId.entries.chunked(2).forEach { row ->
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            row.forEach { id ->
                                ThemePreviewCard(id, prefs?.theme == id, Modifier.weight(1f)) {
                                    haptics.play(KazeHapticCue.TICK)
                                    vm.setTheme(id)
                                }
                            }
                        }
                    }
                }
                else -> Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = 24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("¿Qué te apasiona ver?", style = Kaze.type.headline, color = c.text, modifier = Modifier.semantics { heading() })
                    Text("Elige tus géneros favoritos para personalizar tus recomendaciones. Se guardan de forma privada en tu dispositivo.", style = Kaze.type.body, color = c.textMuted)
                    Spacer(Modifier.height(4.dp))
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        AniListCatalog.genres.filterNot { it == "Ecchi" }.forEach { g ->
                            KazeChip(
                                com.kaze.mobile.domain.model.genreLabel(g),
                                selected = g in genres,
                                onClick = {
                                    haptics.play(KazeHapticCue.TICK)
                                    genres = if (g in genres) genres - g else genres + g
                                },
                            )
                        }
                    }
                }
            }
        }
        Spacer(Modifier.height(12.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            if (step > 0) KazeButton("Atrás", { step-- }, kind = KazeButtonKind.Secondary)
            else KazeButton("Omitir", { vm.completeOnboarding(emptySet()); onDone() }, kind = KazeButtonKind.Ghost)
            KazeButton(
                if (step < 2) "Continuar" else "Entrar a KAZE",
                {
                    if (step < 2) {
                        haptics.play(KazeHapticCue.TAP)
                        step++
                    } else {
                        haptics.play(KazeHapticCue.CONFIRM)
                        vm.completeOnboarding(genres)
                        onDone()
                    }
                },
                modifier = Modifier.weight(1f),
                minHeight = 52.dp,
            )
        }
    }
}

@Composable
private fun Welcome() {
    val c = Kaze.colors
    val reveal = remember { Animatable(0f) }
    val reduced = Kaze.reducedMotion
    LaunchedEffect(Unit) {
        if (reduced) reveal.snapTo(1f)
        else reveal.animateTo(1f, tween(900, easing = KazeSpringTokens.RevealEasing))
    }
    val floatOffset by if (reduced) remember { mutableStateOf(0f) } else rememberInfiniteTransition(label = "mascot-float").animateFloat(
        initialValue = -5f,
        targetValue = 5f,
        animationSpec = infiniteRepeatable(tween(2600, easing = FastOutSlowInEasing), RepeatMode.Reverse),
        label = "float-y",
    )
    Column(
        Modifier.fillMaxSize(),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            Modifier
                .size(188.dp)
                .kazeAmbientLight(c.primary, if (c.isLight) 0.16f else 0.30f, centerX = 0.5f, centerY = 0.5f)
                .graphicsLayer {
                    val p = reveal.value
                    alpha = p
                    val s = 0.84f + 0.16f * p
                    scaleX = s
                    scaleY = s
                    translationY = if (reduced) 0f else floatOffset.dp.toPx()
                },
            contentAlignment = Alignment.Center,
        ) {
            KazeMascot(size = 152.dp, pose = MascotPose.Cheer)
        }
        Spacer(Modifier.height(10.dp))
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.graphicsLayer {
                alpha = reveal.value
                translationY = (1f - reveal.value) * 28f
            },
        ) {
            KazeWindMark(Modifier.size(30.dp))
            Text("KAZE", style = Kaze.type.display, color = c.text)
            Text("風", style = Kaze.type.headline, color = c.accent)
        }
        Spacer(Modifier.height(10.dp))
        Text(
            "Tu universo de anime. En cualquier lugar.",
            style = Kaze.type.title,
            color = c.text,
            textAlign = TextAlign.Center,
            modifier = Modifier.graphicsLayer {
                alpha = reveal.value
                translationY = (1f - reveal.value) * 34f
            },
        )
        Spacer(Modifier.height(14.dp))
        Text(
            "Explora todo el catálogo de anime, mantén tu biblioteca personal sin conexión y sincroniza tu progreso en todos tus dispositivos.",
            style = Kaze.type.body,
            color = c.textMuted,
            textAlign = TextAlign.Center,
            modifier = Modifier.graphicsLayer {
                alpha = reveal.value
                translationY = (1f - reveal.value) * 40f
            },
        )
    }
}
