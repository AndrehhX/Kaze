package com.kaze.mobile.notifications

import android.Manifest
import android.content.Intent
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.kaze.mobile.core.designsystem.components.KazeButton
import com.kaze.mobile.core.designsystem.components.KazeButtonKind
import com.kaze.mobile.core.designsystem.components.kazeGlass
import com.kaze.mobile.core.designsystem.theme.Kaze

@Composable
fun NotificationAccessCard(modifier: Modifier = Modifier, showTest: Boolean = false) {
    val context = LocalContext.current
    val notifier = remember(context) { NotificationHelper(context.applicationContext) }
    var allowed by remember { mutableStateOf(notifier.canPost()) }
    var channels by remember { mutableStateOf(KazeChannel.entries.count(notifier::isChannelEnabled)) }
    var asked by rememberSaveable { mutableStateOf(false) }
    var status by rememberSaveable { mutableStateOf<String?>(null) }
    val request = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        allowed = notifier.canPost()
        channels = KazeChannel.entries.count(notifier::isChannelEnabled)
        if (allowed) KazeRefreshWorker.requestRefresh(context, force = true)
    }
    LifecycleResumeEffect(notifier) {
        allowed = notifier.canPost()
        channels = KazeChannel.entries.count(notifier::isChannelEnabled)
        onPauseOrDispose {}
    }
    if (allowed && channels == KazeChannel.entries.size && !showTest) return
    val c = Kaze.colors
    val settings: () -> Unit = {
        val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
        runCatching { context.startActivity(intent) }.onFailure { status = "No se pudieron abrir los ajustes de Android." }
    }
    Column(
        modifier.fillMaxWidth().kazeGlass(Kaze.style.cardShape, c.secondary).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            when {
                !allowed -> "Avisos apagados en Android"
                channels == 0 -> "Todos los canales están apagados"
                channels < KazeChannel.entries.size -> "Algunos avisos están apagados"
                else -> "Avisos activados"
            }, style = Kaze.type.titleSmall, color = c.text,
        )
        if (!allowed) Text("Actívalos para recibir alertas en tu celular.", style = Kaze.type.bodySmall, color = c.textMuted)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (!allowed && Build.VERSION.SDK_INT >= 33 && !asked) KazeButton("Activar", {
                asked = true
                request.launch(Manifest.permission.POST_NOTIFICATIONS)
            }, icon = Icons.Filled.Notifications)
            KazeButton("Ajustes de Android", settings, kind = KazeButtonKind.Secondary)
            if (showTest && allowed && channels > 0) KazeButton("Probar aviso", {
                val channel = KazeChannel.entries.firstOrNull(notifier::isChannelEnabled)
                val sent = channel?.let {
                    notifier.createChannels()
                    notifier.post(it, 0x4b415a45, "Aviso de prueba de KAZE", "Las alertas de KAZE pueden llegar a este dispositivo.", "kaze://notifications")
                } == true
                status = if (sent) "Aviso enviado. Abre el panel de notificaciones." else "No se pudo mostrar el aviso."
            }, kind = KazeButtonKind.Ghost)
        }
        status?.let { Text(it, style = Kaze.type.bodySmall, color = c.textMuted,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }) }
    }
}
