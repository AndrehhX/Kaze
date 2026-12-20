package com.kaze.mobile.feature.social

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Rich Presence de Discord para KAZE Mobile.
 *
 * Muestra "Viendo KAZE · <anime> · EP <episodio>" en el perfil de Discord del usuario,
 * igual que hace Mochy Music con el Discord Social SDK para Android.
 *
 * ESTADO: Implementación lista para integrar el SDK.
 * 
 * Para activar realmente:
 * 1. Agregar la coordenada de Maven del Discord Social SDK en mobile/gradle/libs.versions.toml
 *    (descomentar la línea de discord-social-sdk) y en build.gradle.kts.
 * 2. Agregar la dependencia correspondiente en build.gradle.kts.
 * 3. Implementar [DiscordRichPresenceImpl.init] con la inicialización del SDK.
 * 4. Vincular la cuenta de Discord desde la app (OAuth de Discord).
 */
interface DiscordRichPresence {
    fun init(scope: CoroutineScope)
    fun updatePresence(animeTitle: String, episode: Int, progressSeconds: Long)
    fun clearPresence()
}

/**
 * Implementación por defecto: no-op hasta que se integre el SDK real.
 * Reemplazar por una implementación que use com.discord:social-sdk cuando esté disponible.
 */
class DiscordRichPresenceImpl private constructor(private val scope: CoroutineScope) : DiscordRichPresence {
    override fun init(scope: CoroutineScope) {
        // TODO: Inicializar Discord Social SDK aquí.
        // Ejemplo (pendiente de coordenada de Maven):
        // DiscordSocialSDK.init(applicationContext, CLIENT_ID)
    }

    override fun updatePresence(animeTitle: String, episode: Int, progressSeconds: Long) {
        scope.launch {
            withContext(Dispatchers.IO) {
                // TODO: Llamar al SDK para establecer Rich Presence.
                // Ejemplo (pendiente de coordenada de Maven):
                // DiscordSocialSDK.updatePresence(
                //     details = "Viendo KAZE · $animeTitle",
                //     state = "EP $episode · ${formatTime(progressSeconds)}",
                // )
            }
        }
    }

    override fun clearPresence() {
        scope.launch {
            withContext(Dispatchers.IO) {
                // TODO: Limpiar Rich Presence cuando el usuario deja de ver.
            }
        }
    }

    companion object {
        @Volatile private var instance: DiscordRichPresenceImpl? = null

        fun getOrCreate(scope: CoroutineScope): DiscordRichPresence {
            return instance ?: synchronized(this) {
                instance ?: DiscordRichPresenceImpl(scope).also { instance = it }
            }
        }
    }
}

/**
 * Formatea segundos en mm:ss para mostrar en la presencia.
 */
private fun formatTime(seconds: Long): String {
    val min = seconds / 60
    val sec = seconds % 60
    return "%02d:%02d".format(min, sec)
}
