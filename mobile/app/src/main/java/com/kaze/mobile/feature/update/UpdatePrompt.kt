package com.kaze.mobile.feature.update

import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Download
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.kaze.mobile.BuildConfig
import com.kaze.mobile.core.designsystem.components.KazeButton
import com.kaze.mobile.core.designsystem.components.KazeButtonKind
import com.kaze.mobile.core.designsystem.components.KazeWindMark
import com.kaze.mobile.core.designsystem.components.kazeGlass
import com.kaze.mobile.core.designsystem.motion.KazeMotion
import com.kaze.mobile.core.designsystem.theme.Kaze
import com.kaze.mobile.core.network.NetworkMonitor
import com.kaze.mobile.data.anilist.await
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import okhttp3.CacheControl
import okhttp3.OkHttpClient
import okhttp3.Request
import javax.inject.Inject

/**
 * Archivo publicado junto a la APK en la VPS (www.orunei.sbs/app-version.json).
 * Para avisar de una versión nueva basta con subir la APK y aumentar `versionCode` aquí.
 */
@Serializable
data class AppVersionInfo(
    val versionCode: Int,
    val versionName: String = "",
    val url: String = "https://www.orunei.sbs/kaze.apk",
    val notes: String = "",
    /** Versiones por debajo de este número no pueden seguir usándose: el aviso no se puede cerrar. */
    val minVersionCode: Int = 0,
) {
    fun isPending(installed: Int, deferred: Int?) =
        versionCode > installed && (versionCode != deferred || minVersionCode > installed)
}

@HiltViewModel
class UpdateViewModel @Inject constructor(
    private val http: OkHttpClient,
    private val json: Json,
    private val network: NetworkMonitor,
) : ViewModel() {
    private val _available = MutableStateFlow<AppVersionInfo?>(null)
    val available: StateFlow<AppVersionInfo?> = _available.asStateFlow()
    private val _status = MutableStateFlow(UpdateCheckStatus())
    val status: StateFlow<UpdateCheckStatus> = _status.asStateFlow()

    private var check: Job? = null
    private var checkedAt: Long? = null
    private var deferred: Int? = null

    init {
        viewModelScope.launch { network.isOnline.filter { it }.collect { refresh(force = true) } }
    }

    fun refresh(force: Boolean = false) {
        if (check?.isActive == true) return
        if (!network.isOnlineNow()) {
            if (force) _status.value = UpdateCheckStatus(failed = true)
            return
        }
        if (!force && checkedAt?.let { SystemClock.elapsedRealtime() - it < 60_000 } == true) return
        check = viewModelScope.launch {
            _status.value = UpdateCheckStatus(checking = true)
            val info = try {
                withContext(Dispatchers.IO) {
                    // El parámetro `t` evita la caché de Cloudflare (que guarda este archivo varias horas).
                    val req = Request.Builder().url("$VERSION_URL?t=${System.currentTimeMillis() / 60_000}").cacheControl(CacheControl.FORCE_NETWORK).build()
                    http.newCall(req).await().use { res ->
                        res.body?.takeIf { res.isSuccessful }?.let { json.decodeFromString(AppVersionInfo.serializer(), it.string()) }
                    }
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                null
            }
            if (info != null) {
                checkedAt = SystemClock.elapsedRealtime()
                _available.value = info.takeIf { it.isPending(BuildConfig.VERSION_CODE, deferred) }
            }
            _status.value = UpdateCheckStatus(
                checked = info != null, failed = info == null,
                latest = info?.takeIf { it.versionCode > BuildConfig.VERSION_CODE },
            )
        }
    }

    fun dismiss() {
        deferred = _available.value?.versionCode
        _available.value = null
    }

    fun openAvailable() {
        _available.value = _status.value.latest
    }

    companion object { const val VERSION_URL = "https://www.orunei.sbs/app-version.json" }
}

data class UpdateCheckStatus(
    val checking: Boolean = false,
    val checked: Boolean = false,
    val failed: Boolean = false,
    val latest: AppVersionInfo? = null,
)

/** Aviso al abrir la app cuando hay una versión más nueva publicada en la web. */
@Composable
fun UpdatePrompt(ready: Boolean, vm: UpdateViewModel = hiltViewModel()) {
    LifecycleResumeEffect(vm) {
        vm.refresh()
        onPauseOrDispose {}
    }
    val info by vm.available.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val reduced = Kaze.reducedMotion
    val update = info?.takeIf { ready }
    val required = update != null && BuildConfig.VERSION_CODE < update.minVersionCode
    val openDownload: (AppVersionInfo) -> Boolean = { version ->
        val uri = Uri.parse(version.url)
        val safeUri = if (uri.scheme == "https" && uri.host in setOf("www.orunei.sbs", "orunei.sbs")) uri
            else Uri.parse("https://www.orunei.sbs/kaze.apk")
        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, safeUri)) }.isSuccess
    }
    AnimatedContent(
        targetState = update?.takeUnless { required },
        transitionSpec = {
            val enter = if (reduced) fadeIn(tween(0))
                else fadeIn(tween(KazeMotion.Controls)) + slideInVertically(tween(KazeMotion.Navigation)) { -it / 3 }
            enter togetherWith fadeOut(tween(if (reduced) 0 else KazeMotion.Micro))
        },
        label = "aviso de versión",
    ) { available ->
        if (available != null) UpdateCard(
            available, Modifier.windowInsetsPadding(WindowInsets.statusBars).padding(horizontal = 14.dp, vertical = 8.dp),
            onLater = vm::dismiss, onDownload = {
                val opened = openDownload(available)
                if (opened) vm.dismiss()
                opened
            },
        )
    }
    if (required && update != null) Dialog(
        onDismissRequest = {},
        properties = DialogProperties(dismissOnBackPress = false, dismissOnClickOutside = false),
    ) {
        UpdateCard(update, Modifier, onLater = null, onDownload = { openDownload(update) })
    }
}

@Composable
private fun UpdateCard(version: AppVersionInfo, modifier: Modifier, onLater: (() -> Unit)?, onDownload: () -> Boolean) {
    val c = Kaze.colors
    var failed by remember(version.versionCode) { mutableStateOf(false) }
    val label = version.versionName.ifBlank { version.versionCode.toString() }
    Column(
        modifier.fillMaxWidth().kazeGlass(RoundedCornerShape(26.dp), c.accent).padding(16.dp)
            .semantics { liveRegion = LiveRegionMode.Polite },
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            KazeWindMark(Modifier.size(42.dp))
            Column {
                Text("KAZE $label", style = Kaze.type.overline, color = c.textMuted)
                Text(if (onLater == null) "Actualiza para seguir usando KAZE" else "Tu próxima versión está lista",
                    style = Kaze.type.title, color = c.text)
            }
        }
        if (version.notes.isNotBlank()) Text(version.notes.trim(), style = Kaze.type.body, color = c.textMuted,
            maxLines = 5, overflow = TextOverflow.Ellipsis)
        if (failed) Text("No se pudo abrir la descarga.", style = Kaze.type.bodySmall, color = c.error)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            KazeButton("Descargar APK", { failed = !onDownload() }, icon = Icons.Filled.Download)
            onLater?.let { KazeButton("Más tarde", it, kind = KazeButtonKind.Ghost) }
        }
    }
}
