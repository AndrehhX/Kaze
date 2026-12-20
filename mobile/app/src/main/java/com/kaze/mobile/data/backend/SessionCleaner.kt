package com.kaze.mobile.data.backend

import com.kaze.mobile.core.database.KazeDatabase
import com.kaze.mobile.core.security.TokenStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Mantiene los datos locales atados a la cuenta que los generó.
 *
 * - Al cerrar sesión: se tira lo efímero (perfil en memoria y caché HTTP).
 * - Al entrar con OTRA cuenta: se borran biblioteca, colecciones, progreso, actividad y logros,
 *   para que la cuenta nueva no herede nada de la anterior (antes quedaba hasta reiniciar).
 *
 * La biblioteca "local-first" del mismo usuario se conserva: solo se borra si la cuenta cambia.
 */
@Singleton
class SessionCleaner @Inject constructor(
    private val db: KazeDatabase,
    private val social: SocialRepository,
    private val store: TokenStore,
) {
    suspend fun onSignedIn(userId: String) {
        val previous = store.get(KEY_LAST_USER)
        if (previous != null && previous != userId) wipeForAccountChange()
        store.put(KEY_LAST_USER, userId)
        social.clearCache()
    }

    suspend fun onSignedOut() {
        social.clearCache()
        withContext(Dispatchers.IO) { db.cacheDao().clear() }
    }

    private suspend fun wipeForAccountChange() = withContext(Dispatchers.IO) {
        db.libraryDao().clearAll()
        db.collectionDao().clearAll()
        db.playbackDao().clearAll()
        db.activityDao().clearAll()
        db.activityDao().clearAchievements()
        db.cacheDao().clear()
    }

    private companion object {
        const val KEY_LAST_USER = "kaze.lastUser"
    }
}
