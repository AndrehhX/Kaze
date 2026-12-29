package com.kaze.mobile.notifications

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.hilt.work.HiltWorker
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import com.kaze.mobile.MainActivity
import com.kaze.mobile.R
import com.kaze.mobile.core.common.Outcome
import com.kaze.mobile.core.datastore.UserPreferencesRepository
import com.kaze.mobile.data.anilist.AniListRepository
import com.kaze.mobile.data.backend.SocialRepository
import com.kaze.mobile.data.library.LibraryRepository
import com.kaze.mobile.domain.model.LibraryStatus
import coil3.SingletonImageLoader
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowHardware
import coil3.toBitmap
import dagger.assisted.Assisted
import dagger.assisted.AssistedInject
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.time.Instant
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton

enum class KazeChannel(val id: String, val nameRes: Int, val descRes: Int, val importance: Int) {
    SOCIAL("social", R.string.channel_social, R.string.channel_social_desc, NotificationManager.IMPORTANCE_DEFAULT),
    PARTIES("parties", R.string.channel_parties, R.string.channel_parties_desc, NotificationManager.IMPORTANCE_HIGH),
    EPISODES("episodes", R.string.channel_episodes, R.string.channel_episodes_desc, NotificationManager.IMPORTANCE_DEFAULT),
}

@Singleton
class NotificationHelper @Inject constructor(@ApplicationContext private val context: Context) {

    fun createChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = context.getSystemService(NotificationManager::class.java) ?: return
        KazeChannel.entries.forEach { ch ->
            nm.createNotificationChannel(NotificationChannel(ch.id, context.getString(ch.nameRes), ch.importance).apply { description = context.getString(ch.descRes) })
        }
    }

    fun canPost(): Boolean =
        NotificationManagerCompat.from(context).areNotificationsEnabled() &&
            (Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)

    /** Posts a deep-linked notification; [deepLink] must be a kaze:// content link. */
    @android.annotation.SuppressLint("MissingPermission") // guarded by canPost(), which checks POST_NOTIFICATIONS
    fun post(channel: KazeChannel, id: Int, title: String, text: String, deepLink: String, target: Intent? = null, largeIcon: Bitmap? = null): Boolean {
        if (!canPost() || !isChannelEnabled(channel)) return false
        val intent = (target ?: Intent(Intent.ACTION_VIEW, Uri.parse(deepLink), context, MainActivity::class.java))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        val pi = PendingIntent.getActivity(context, 31 * channel.id.hashCode() + id, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n = NotificationCompat.Builder(context, channel.id)
            .setSmallIcon(R.drawable.ic_stat_kaze)
            .setContentTitle(title)
            .setContentText(text)
            .setLargeIcon(largeIcon)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setContentIntent(pi)
            .setAutoCancel(true)
            .setOnlyAlertOnce(true)
            .build()
        return runCatching { NotificationManagerCompat.from(context).notify(channel.id, id, n) }.isSuccess
    }

    fun isChannelEnabled(channel: KazeChannel): Boolean =
        context.getSystemService(NotificationManager::class.java)?.getNotificationChannel(channel.id)?.importance !=
            NotificationManager.IMPORTANCE_NONE

    fun clearSocial(id: String?) {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        val socialTags = setOf(KazeChannel.SOCIAL.id, KazeChannel.PARTIES.id)
        manager.activeNotifications.filter { it.tag in socialTags && (id == null || it.id == id.hashCode()) }
            .forEach { manager.cancel(it.tag, it.id) }
    }
}

/**
 * Actualización programada por Android y al volver al primer plano.
 *  - new episodes: AniList airing schedule for titles the user is WATCHING (real data only)
 *  - social/party: unread rows from the KAZE backend notifications table (if signed in)
 * There is no fake push service. Real-time push via FCM is documented as a backend extension.
 */
@HiltWorker
class KazeRefreshWorker @AssistedInject constructor(
    @Assisted context: Context,
    @Assisted params: WorkerParameters,
    private val prefs: UserPreferencesRepository,
    private val library: LibraryRepository,
    private val anilist: AniListRepository,
    private val social: SocialRepository,
    private val notifier: NotificationHelper,
) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result = refreshLock.withLock {
        if (!notifier.canPost()) return@withLock Result.success()
        val p = prefs.prefs.first()
        val store = applicationContext.getSharedPreferences("kaze_worker", Context.MODE_PRIVATE)
        val now = System.currentTimeMillis()
        val nowSec = now / 1000
        var retry = false

        val account = social.activeAccountId
        if (account != null && (p.notifySocial || p.notifyParties)) {
            val key = "social_checkpoint_$account"
            val legacy = store.getLong("social_checked_$account", nowSec - 86_400) * 1000
            val since = Instant.ofEpochMilli(store.getLong(key, legacy).coerceIn(now - 2 * 86_400_000L, now))
            val until = Instant.ofEpochMilli(now)
            when (val result = social.unreadSince(since.toString(), until.toString())) {
                is Outcome.Success -> if (account == social.activeAccountId) {
                    result.value.forEach { n ->
                        val isParty = n.isPartyInvitation
                        if ((isParty && p.notifyParties) || (!isParty && p.notifySocial)) {
                            val room = n.destination?.takeIf { it.startsWith("party:") }?.substringAfter(':')
                            val link = if (room != null) "kaze://party/${Uri.encode(room)}" else "kaze://notifications"
                            val channel = if (isParty) KazeChannel.PARTIES else KazeChannel.SOCIAL
                            if (notifier.isChannelEnabled(channel)) {
                                val posted = notifier.post(channel, n.id.hashCode(),
                                    n.title, n.body.ifBlank { "Abre tu bandeja de KAZE." }, link)
                                retry = retry || !posted
                            }
                        }
                    }
                    if (!retry) store.edit().putLong(key, now).apply()
                }
                is Outcome.Failure -> retry = true
            }
        }

        if (p.notifyEpisodes && !inputData.getBoolean(SOCIAL_ONLY, false)) {
            val owner = account ?: "local"
            val key = "episodes_checked_$owner"
            val legacy = store.getLong("episodes_checked", store.getLong("last_check", nowSec - 3600))
            val episodeSince = store.getLong(key, legacy).coerceIn(nowSec - 2 * 86_400, nowSec)
            // Lo que estás viendo (la app lo agrega sola a "Viendo" al terminar un episodio).
            val watching = library.snapshot().filter { it.status == LibraryStatus.WATCHING || it.status == LibraryStatus.REWATCHING }
            if (watching.isNotEmpty()) {
                val progressById = watching.associate { it.animeId to it.progress }
                // Margen para que el episodio ya esté en el servidor cuando llegue el aviso.
                val r = anilist.airingFor(watching.map { it.animeId }, episodeSince - SOURCE_DELAY_SEC, nowSec - SOURCE_DELAY_SEC)
                if (r is Outcome.Success && account == social.activeAccountId) {
                    r.value
                        // Solo si vas al día (viste el anterior): como Crunchyroll, "ya salió el siguiente".
                        .filter { slot -> progressById[slot.anime.id] == slot.episode - 1 }
                        .forEach { slot ->
                            val a = slot.anime
                            val image = cover(a.coverUrl)
                            if (account != social.activeAccountId) return@withLock Result.success()
                            notifier.post(
                                KazeChannel.EPISODES, a.id * 1000 + slot.episode,
                                "Nuevo episodio · ${a.displayTitle}",
                                "Episodio ${slot.episode} emitido según el calendario de AniList.",
                                "kaze://anime/${a.id}", largeIcon = image,
                            )
                        }
                    store.edit().putLong(key, nowSec).apply()
                } else if (r is Outcome.Failure) retry = true
            } else {
                store.edit().putLong(key, nowSec).apply()
            }
        }
        if (retry) Result.retry() else Result.success()
    }

    private suspend fun cover(url: String?): Bitmap? = if (url == null) null else try {
        val req = ImageRequest.Builder(applicationContext).data(url).size(256).allowHardware(false).build()
        (SingletonImageLoader.get(applicationContext).execute(req) as? SuccessResult)?.image?.toBitmap()
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        null
    }

    companion object {
        private const val SOURCE_DELAY_SEC = 20 * 60L
        private const val SOCIAL_ONLY = "social_only"
        private val refreshLock = Mutex()
        private val network = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

        fun schedule(context: Context) {
            val req = PeriodicWorkRequestBuilder<KazeRefreshWorker>(30, TimeUnit.MINUTES)
                .setConstraints(network)
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork("kaze-refresh", ExistingPeriodicWorkPolicy.UPDATE, req)
        }

        fun requestSocialRefresh(context: Context) {
            val request = OneTimeWorkRequestBuilder<KazeRefreshWorker>().setConstraints(network)
                .setInitialDelay(1, TimeUnit.SECONDS).setInputData(workDataOf(SOCIAL_ONLY to true)).build()
            WorkManager.getInstance(context).enqueueUniqueWork("kaze-refresh-social", ExistingWorkPolicy.APPEND_OR_REPLACE, request)
        }

        fun requestRefresh(context: Context, force: Boolean = false) {
            val store = context.getSharedPreferences("kaze_worker", Context.MODE_PRIVATE)
            val now = System.currentTimeMillis()
            if (!force && now - store.getLong("foreground_requested", 0L) in 0L..120_000L) return
            store.edit().putLong("foreground_requested", now).apply()
            WorkManager.getInstance(context).enqueueUniqueWork(
                "kaze-refresh-now", ExistingWorkPolicy.KEEP,
                OneTimeWorkRequestBuilder<KazeRefreshWorker>().setConstraints(network).build(),
            )
        }
    }
}
