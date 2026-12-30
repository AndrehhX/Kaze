package com.kaze.mobile.core.designsystem.motion

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalContext
import com.kaze.mobile.core.designsystem.theme.Kaze
import com.kaze.mobile.core.designsystem.theme.LocalAmbientEffects

/**
 * Inclinación suavizada del teléfono en rango -1..1 (x = roll, y = pitch).
 * Se desactiva automáticamente con movimiento reducido o si el dispositivo no tiene sensor.
 */
@Composable
fun rememberDeviceTilt(enabled: Boolean = true): State<Offset> {
    val context = LocalContext.current
    val active = enabled && LocalAmbientEffects.current && !Kaze.reducedMotion
    val state = remember { mutableStateOf(Offset.Zero) }
    DisposableEffect(context, active) {
        if (!active) {
            state.value = Offset.Zero
            return@DisposableEffect onDispose {}
        }
        val manager = context.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
            ?: return@DisposableEffect onDispose {}
        val sensor = manager.getDefaultSensor(Sensor.TYPE_GRAVITY)
            ?: manager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
            ?: return@DisposableEffect onDispose {}
        var smoothX = 0f
        var smoothY = 0f
        val listener = object : SensorEventListener {
            override fun onSensorChanged(event: SensorEvent) {
                val rawX = (event.values[0] / 5.5f).coerceIn(-1f, 1f)
                val rawY = ((event.values[1] - 4.5f) / 5.5f).coerceIn(-1f, 1f)
                smoothX += (rawX - smoothX) * 0.14f
                smoothY += (rawY - smoothY) * 0.14f
                state.value = Offset(smoothX, smoothY)
            }
            override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit
        }
        runCatching { manager.registerListener(listener, sensor, SensorManager.SENSOR_DELAY_GAME) }
        onDispose { runCatching { manager.unregisterListener(listener) } }
    }
    return state
}
