package com.kaze.mobile.feature.social

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.IBinder
import android.os.Process
import android.util.Log
import com.discord.socialsdk.rpc.IDiscordRpcCallback
import com.discord.socialsdk.rpc.IDiscordRpcConnection
import com.discord.socialsdk.rpc.IDiscordRpcService
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.UUID

/**
 * Rich Presence de Discord para KAZE Mobile.
 *
 * Muestra "Viendo KAZE · <anime> · EP <episodio>" en el perfil de Discord del usuario,
 * igual que hace Mochy Music, hablando directamente con el servicio RPC que publica
 * la app de Discord para Android (AIDL `com.discord.socialsdk.rpc.IDiscordRpcService`
 * + frames JSON del protocolo RPC clásico).
 *
 * Es best-effort: si Discord no está instalado o el servicio no responde, no pasa nada.
 */
interface DiscordRichPresence {
    fun updatePresence(animeTitle: String, episode: Int, positionMs: Long, coverUrl: String?)
    fun clearPresence()
}

class DiscordRichPresenceImpl private constructor(
    private val scope: CoroutineScope,
    private val context: Context,
) : DiscordRichPresence {

    private val pid = Process.myPid().toLong()

    @Volatile private var service: IDiscordRpcService? = null
    @Volatile private var connection: IDiscordRpcConnection? = null
    @Volatile private var binding = false
    private var bound = false
    private var lastFrame: String? = null

    private val callback = object : IDiscordRpcCallback.Stub() {
        override fun onFrame(frame: String) {
            // Respuestas del handshake (READY/PONG): no hay nada que contestar.
        }

        override fun onClose(code: Int, message: String) {
            Log.d(TAG, "Discord cerró la conexión RPC: $code $message")
            connection = null
        }
    }

    private val serviceConnection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName?, binder: IBinder?) {
            val svc = IDiscordRpcService.Stub.asInterface(binder) ?: return
            service = svc
            runCatching {
                connection = svc.connect(pid, APP_ID, callback)
                // Handshake del protocolo RPC clásico.
                connection?.sendFrame("""{"v":1,"client_id":"$APP_ID"}""")
            }.onFailure { Log.d(TAG, "No se pudo abrir la conexión RPC: ${it.message}") }
        }

        override fun onServiceDisconnected(name: ComponentName?) {
            service = null
            connection = null
            bound = false
        }
    }

    private fun ensureBound() {
        if (bound || binding) return
        binding = true
        runCatching {
            val intent = Intent(RPC_ACTION)
            val target = context.packageManager.queryIntentServices(intent, 0).firstOrNull()
            if (target == null) return // Discord no está instalado.
            intent.setPackage(target.serviceInfo.packageName)
            bound = context.bindService(intent, serviceConnection, Context.BIND_AUTO_CREATE)
        }.onFailure { Log.d(TAG, "bindService falló: ${it.message}") }
        binding = false
    }

    private fun send(json: JSONObject) {
        val frame = json.toString()
        if (frame == lastFrame) return
        lastFrame = frame
        ensureBound()
        val conn = connection ?: return
        runCatching { conn.sendFrame(frame) }
            .onFailure { Log.d(TAG, "sendFrame falló: ${it.message}"); connection = null }
    }

    override fun updatePresence(animeTitle: String, episode: Int, positionMs: Long, coverUrl: String?) {
        scope.launch(Dispatchers.Default) {
            val assets = JSONObject()
            if (!coverUrl.isNullOrBlank() && coverUrl.startsWith("https://")) {
                // Discord acepta una URL externa y la proxya él mismo (la convierte en mp:).
                assets.put("large_image", coverUrl.take(300))
                    .put("large_text", animeTitle.take(128))
                // Sin small_image a propósito: mezclar URL externa + clave registrada
                // puede hacer que algunos clientes descarten la actividad entera.
            } else {
                // Respaldo: assets fijos subidos al portal (chibi grande, logo pequeño).
                assets.put("large_image", "watching").put("large_text", "KAZE")
                    .put("small_image", "kaze").put("small_text", "orunei.sbs")
            }
            val activity = JSONObject()
                .put("type", 3) // 3 = viendo (Watching): "Viendo KAZE"; Mochy usa 2 (Listening) por ser música
                .put("details", "Viendo ${animeTitle.take(100)}".take(128))
                .put("state", "EP $episode · KAZE".take(128))
                .put("assets", assets)
                .put("timestamps", JSONObject().put("start", System.currentTimeMillis() - positionMs))
            send(JSONObject()
                .put("cmd", "SET_ACTIVITY")
                .put("args", JSONObject().put("pid", pid).put("activity", activity))
                .put("nonce", UUID.randomUUID().toString()))
        }
    }

    override fun clearPresence() {
        scope.launch(Dispatchers.Default) {
            lastFrame = null
            send(JSONObject()
                .put("cmd", "SET_ACTIVITY")
                .put("args", JSONObject().put("pid", pid).put("activity", JSONObject.NULL))
                .put("nonce", UUID.randomUUID().toString()))
        }
    }

    fun release() {
        runCatching { connection?.disconnect() }
        if (bound) runCatching { context.unbindService(serviceConnection) }
        bound = false
        connection = null
        service = null
    }

    companion object {
        private const val TAG = "KazeDiscordPresence"
        private const val APP_ID = "1583932743056752693" // Aplicación KAZE en el portal de Discord
        private const val RPC_ACTION = "com.discord.socialsdk.rpc.IDiscordRpcService"

        @Volatile private var instance: DiscordRichPresenceImpl? = null

        fun getOrCreate(scope: CoroutineScope, context: Context): DiscordRichPresenceImpl =
            instance ?: synchronized(this) {
                instance ?: DiscordRichPresenceImpl(scope, context).also { instance = it }
            }
    }
}
