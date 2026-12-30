package com.kaze.mobile.core.designsystem.haptics

import android.content.Context
import android.os.Build
import android.os.SystemClock
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.view.HapticFeedbackConstants
import android.view.View
import androidx.annotation.RequiresApi
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.hapticfeedback.HapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalView

/** Sensaciones táctiles calibradas para navegación, controles de video y acciones clave de KAZE. */
enum class KazeHapticCue {
    TAP,
    TICK,
    PLAY,
    PAUSE,
    SKIP,
    TOGGLE_ON,
    TOGGLE_OFF,
    FAVORITE,
    SHEET_OPEN,
    SHEET_CLOSE,
    LONG_PRESS,
    CONFIRM,
    REJECT,
    EDGE_BUMP,
}

val LocalKazeHaptics = staticCompositionLocalOf { KazeHaptics(null) { false } }

@Composable
fun rememberKazeHaptics(enabledProvider: () -> Boolean): KazeHaptics {
    val view = LocalView.current
    return remember(view, enabledProvider) { KazeHaptics(view, enabledProvider) }
}

/**
 * Motor háptico unificado: usa primitivas LRA en Android 11+ (tick, click, thud, low_tick)
 * con fallback waveform en API 26–29 y View.performHapticFeedback como respaldo seguro.
 */
@Stable
class KazeHaptics internal constructor(
    private val view: View?,
    private val enabledProvider: () -> Boolean,
) : HapticFeedback {
    private val vibrator: Vibrator? = view?.context?.applicationContext?.resolveVibrator()
    private val hasVibrator: Boolean = runCatching { vibrator?.hasVibrator() == true }.getOrDefault(false)
    private val hasAmplitude: Boolean = hasVibrator &&
        runCatching { vibrator?.hasAmplitudeControl() == true }.getOrDefault(false)

    private val supportsBasicPrimitives: Boolean = hasVibrator &&
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
        runCatching { supportsBasicPrimitivesApi30(vibrator!!) }.getOrDefault(false)

    private val supportsRichPrimitives: Boolean = supportsBasicPrimitives &&
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
        runCatching { supportsRichPrimitivesApi31(vibrator!!) }.getOrDefault(false)

    @Volatile private var lastFiredMs: Long = 0L
    @Volatile private var lastCue: KazeHapticCue? = null

    fun play(cue: KazeHapticCue) {
        if (!enabledProvider()) return
        val now = SystemClock.uptimeMillis()
        val minGap = if (cue == KazeHapticCue.TICK) 8L else 18L
        if (now - lastFiredMs < minGap && (lastCue == cue || cue == KazeHapticCue.TAP || cue == KazeHapticCue.TICK)) {
            return
        }
        lastFiredMs = now
        lastCue = cue

        val vib = vibrator
        if (hasVibrator && vib != null) {
            val played = runCatching {
                val effect = buildEffect(cue) ?: return@runCatching false
                vibrateTouch(vib, effect)
                true
            }.getOrDefault(false)
            if (played) return
        }
        fallbackViewHaptic(cue)
    }

    override fun performHapticFeedback(hapticFeedbackType: HapticFeedbackType) {
        val cue = when (hapticFeedbackType) {
            HapticFeedbackType.LongPress -> KazeHapticCue.LONG_PRESS
            HapticFeedbackType.TextHandleMove,
            HapticFeedbackType.SegmentTick,
            HapticFeedbackType.SegmentFrequentTick -> KazeHapticCue.TICK
            HapticFeedbackType.Confirm -> KazeHapticCue.CONFIRM
            HapticFeedbackType.Reject -> KazeHapticCue.REJECT
            HapticFeedbackType.ToggleOn -> KazeHapticCue.TOGGLE_ON
            HapticFeedbackType.ToggleOff -> KazeHapticCue.TOGGLE_OFF
            HapticFeedbackType.GestureThresholdActivate -> KazeHapticCue.PLAY
            HapticFeedbackType.GestureEnd -> KazeHapticCue.SHEET_CLOSE
            else -> KazeHapticCue.TAP
        }
        play(cue)
    }

    private fun buildEffect(cue: KazeHapticCue): VibrationEffect? {
        if (supportsBasicPrimitives && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return buildPrimitiveEffect(cue)
        }
        if (hasAmplitude) {
            return buildWaveformEffect(cue)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            return buildPredefinedEffect(cue)
        }
        val duration = when (cue) {
            KazeHapticCue.TICK -> 5L
            KazeHapticCue.TAP, KazeHapticCue.TOGGLE_OFF, KazeHapticCue.SHEET_CLOSE -> 8L
            KazeHapticCue.PLAY, KazeHapticCue.PAUSE, KazeHapticCue.SKIP,
            KazeHapticCue.TOGGLE_ON, KazeHapticCue.SHEET_OPEN, KazeHapticCue.EDGE_BUMP -> 12L
            KazeHapticCue.FAVORITE, KazeHapticCue.LONG_PRESS, KazeHapticCue.CONFIRM, KazeHapticCue.REJECT -> 16L
        }
        return VibrationEffect.createOneShot(duration, VibrationEffect.DEFAULT_AMPLITUDE)
    }

    @RequiresApi(Build.VERSION_CODES.R)
    private fun buildPrimitiveEffect(cue: KazeHapticCue): VibrationEffect {
        val click = VibrationEffect.Composition.PRIMITIVE_CLICK
        val tick = VibrationEffect.Composition.PRIMITIVE_TICK
        val thud = if (supportsRichPrimitives && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            VibrationEffect.Composition.PRIMITIVE_THUD
        } else click
        val lowTick = if (supportsRichPrimitives && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            VibrationEffect.Composition.PRIMITIVE_LOW_TICK
        } else tick
        val comp = VibrationEffect.startComposition()
        when (cue) {
            KazeHapticCue.TAP -> comp.addPrimitive(tick, 0.32f)
            KazeHapticCue.TICK -> comp.addPrimitive(lowTick, 0.24f)
            KazeHapticCue.PLAY -> {
                comp.addPrimitive(tick, 0.26f)
                comp.addPrimitive(click, 0.56f, 18)
            }
            KazeHapticCue.PAUSE -> comp.addPrimitive(click, 0.44f)
            KazeHapticCue.SKIP -> {
                comp.addPrimitive(click, 0.42f)
                comp.addPrimitive(tick, 0.28f, 24)
            }
            KazeHapticCue.TOGGLE_ON -> {
                comp.addPrimitive(lowTick, 0.26f)
                comp.addPrimitive(click, 0.50f, 16)
            }
            KazeHapticCue.TOGGLE_OFF -> comp.addPrimitive(lowTick, 0.36f)
            KazeHapticCue.FAVORITE -> {
                comp.addPrimitive(tick, 0.38f)
                comp.addPrimitive(thud, 0.62f, 54)
            }
            KazeHapticCue.SHEET_OPEN -> comp.addPrimitive(thud, 0.40f)
            KazeHapticCue.SHEET_CLOSE -> comp.addPrimitive(lowTick, 0.28f)
            KazeHapticCue.LONG_PRESS -> comp.addPrimitive(thud, 0.54f)
            KazeHapticCue.CONFIRM -> {
                comp.addPrimitive(tick, 0.36f)
                comp.addPrimitive(click, 0.56f, 40)
            }
            KazeHapticCue.REJECT -> {
                comp.addPrimitive(thud, 0.48f)
                comp.addPrimitive(thud, 0.48f, 48)
            }
            KazeHapticCue.EDGE_BUMP -> comp.addPrimitive(thud, 0.34f)
        }
        return comp.compose()
    }

    private fun buildWaveformEffect(cue: KazeHapticCue): VibrationEffect = when (cue) {
        KazeHapticCue.TICK -> VibrationEffect.createOneShot(5L, 32)
        KazeHapticCue.TAP, KazeHapticCue.SHEET_CLOSE -> VibrationEffect.createOneShot(7L, 46)
        KazeHapticCue.TOGGLE_OFF -> VibrationEffect.createOneShot(8L, 48)
        KazeHapticCue.PAUSE -> VibrationEffect.createOneShot(10L, 72)
        KazeHapticCue.PLAY -> VibrationEffect.createWaveform(longArrayOf(0, 6, 16, 11), intArrayOf(0, 42, 0, 96), -1)
        KazeHapticCue.SKIP -> VibrationEffect.createWaveform(longArrayOf(0, 9, 22, 6), intArrayOf(0, 68, 0, 38), -1)
        KazeHapticCue.TOGGLE_ON -> VibrationEffect.createWaveform(longArrayOf(0, 5, 15, 10), intArrayOf(0, 36, 0, 82), -1)
        KazeHapticCue.FAVORITE -> VibrationEffect.createWaveform(longArrayOf(0, 9, 54, 15), intArrayOf(0, 64, 0, 116), -1)
        KazeHapticCue.SHEET_OPEN -> VibrationEffect.createOneShot(11L, 58)
        KazeHapticCue.LONG_PRESS -> VibrationEffect.createOneShot(14L, 86)
        KazeHapticCue.CONFIRM -> VibrationEffect.createWaveform(longArrayOf(0, 8, 40, 12), intArrayOf(0, 56, 0, 102), -1)
        KazeHapticCue.REJECT -> VibrationEffect.createWaveform(longArrayOf(0, 12, 42, 12), intArrayOf(0, 90, 0, 90), -1)
        KazeHapticCue.EDGE_BUMP -> VibrationEffect.createOneShot(9L, 50)
    }

    @RequiresApi(Build.VERSION_CODES.Q)
    private fun buildPredefinedEffect(cue: KazeHapticCue): VibrationEffect = when (cue) {
        KazeHapticCue.TICK, KazeHapticCue.SHEET_CLOSE -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK)
        KazeHapticCue.FAVORITE, KazeHapticCue.LONG_PRESS, KazeHapticCue.REJECT -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_HEAVY_CLICK)
        else -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_CLICK)
    }

    private fun vibrateTouch(vibrator: Vibrator, effect: VibrationEffect) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            vibrateWithAttributes(vibrator, effect)
        } else {
            vibrator.vibrate(effect)
        }
    }

    @RequiresApi(Build.VERSION_CODES.TIRAMISU)
    private fun vibrateWithAttributes(vibrator: Vibrator, effect: VibrationEffect) {
        val attrs = VibrationAttributes.Builder().setUsage(VibrationAttributes.USAGE_TOUCH).build()
        vibrator.vibrate(effect, attrs)
    }

    private fun fallbackViewHaptic(cue: KazeHapticCue) {
        val v = view ?: return
        val constant = when (cue) {
            KazeHapticCue.LONG_PRESS -> HapticFeedbackConstants.LONG_PRESS
            KazeHapticCue.TICK -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) HapticFeedbackConstants.TEXT_HANDLE_MOVE else HapticFeedbackConstants.CLOCK_TICK
            KazeHapticCue.CONFIRM -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.VIRTUAL_KEY
            KazeHapticCue.REJECT -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) HapticFeedbackConstants.REJECT else HapticFeedbackConstants.LONG_PRESS
            else -> HapticFeedbackConstants.VIRTUAL_KEY
        }
        runCatching { v.performHapticFeedback(constant) }
    }
}

@RequiresApi(Build.VERSION_CODES.R)
private fun supportsBasicPrimitivesApi30(vibrator: Vibrator): Boolean =
    vibrator.areAllPrimitivesSupported(
        VibrationEffect.Composition.PRIMITIVE_CLICK,
        VibrationEffect.Composition.PRIMITIVE_TICK,
    )

@RequiresApi(Build.VERSION_CODES.S)
private fun supportsRichPrimitivesApi31(vibrator: Vibrator): Boolean =
    vibrator.areAllPrimitivesSupported(
        VibrationEffect.Composition.PRIMITIVE_THUD,
        VibrationEffect.Composition.PRIMITIVE_LOW_TICK,
    )

private fun Context.resolveVibrator(): Vibrator? = runCatching {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        resolveVibratorApi31(this)
    } else {
        @Suppress("DEPRECATION")
        getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
    }
}.getOrNull()

@RequiresApi(Build.VERSION_CODES.S)
private fun resolveVibratorApi31(context: Context): Vibrator? =
    context.getSystemService(VibratorManager::class.java)?.defaultVibrator
