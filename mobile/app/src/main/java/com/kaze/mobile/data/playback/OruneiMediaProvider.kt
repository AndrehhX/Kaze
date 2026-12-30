package com.kaze.mobile.data.playback

import android.media.MediaCodecList
import android.net.Uri
import android.util.Log
import androidx.media3.common.MimeTypes
import com.kaze.mobile.core.common.KazeError
import com.kaze.mobile.core.common.Outcome
import com.kaze.mobile.core.common.toKazeError
import com.kaze.mobile.data.anilist.await
import com.kaze.mobile.domain.playback.MediaAvailability
import com.kaze.mobile.domain.playback.MediaProvider
import com.kaze.mobile.domain.playback.PlaybackEntitlement
import com.kaze.mobile.domain.playback.PlaybackSource
import com.kaze.mobile.domain.playback.ServerOptionInfo
import com.kaze.mobile.domain.playback.SideloadedSubtitle
import com.kaze.mobile.domain.playback.SkipKind
import com.kaze.mobile.domain.playback.SkipMarker
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import javax.inject.Inject
import javax.inject.Singleton

@Serializable
private data class SessionPayload(
    val seriesId: String,
    val episodeId: String,
    val preferredAudio: String = "sub",
    val preferredServer: String? = null,
    /** "av1" pide el MP4 1080p; "h264" se queda en el MP4 720p compatible. */
    val codecPreference: String? = null,
)

/**
 * ¿Decodifica este móvil AV1? El MP4 1080p de AnimeAV1 está en AV1; en móviles sin
 * decodificador (Android antiguo) pedimos H.264 para que no se quede en negro.
 */
private fun supportsAv1(): Boolean = runCatching {
    MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.any { info ->
        !info.isEncoder && info.supportedTypes.any { it.equals("video/av01", ignoreCase = true) }
    }
}.getOrDefault(false)

@Serializable
private data class SubtitlePayload(
    val src: String? = null,
    val url: String? = null,
    val lang: String? = null,
    val language: String? = null,
    val label: String? = "Español",
)

@Serializable
private data class MarkerPayload(
    val kind: String = "intro",
    val start: Double = 0.0,
    val end: Double = 0.0,
)

@Serializable
private data class AssetPayload(
    val id: String? = null,
    val kind: String = "hls",
    val src: String = "",
    /**
     * URL directa al CDN de origen (sin proxy). El servidor la rellena solo para MP4
     * cuyo host acepta peticiones sin `Referer`; ExoPlayer no manda `Referer`, así que
     * reproducirla cuesta 0 peticiones al Worker y 0 ancho de banda de la VPS.
     */
    val direct: String? = null,
    /** URL proxificada de respaldo si la directa falla (enlace caducado, host caído). */
    val fallbackSrc: String? = null,
    val duration: Long = 0,
    val subtitles: List<SubtitlePayload> = emptyList(),
    val markers: List<MarkerPayload> = emptyList(),
)

@Serializable
private data class EpisodePayload(
    val id: String = "",
    val number: Int = 1,
    val title: String? = null,
)

@Serializable
private data class ServerOptionPayload(
    val id: String = "",
    val name: String = "",
    val badge: String = "",
    val description: String = "",
    val verified: Boolean? = null,
)

@Serializable
private data class GrantPayload(
    val sessionId: String? = null,
    val episode: EpisodePayload? = null,
    val asset: AssetPayload,
    val audioLanguage: String? = null,
    val serverName: String? = null,
    val isDubbedAvailable: Boolean? = null,
    val isEnglishDubAvailable: Boolean? = null,
    val availableServers: List<ServerOptionPayload> = emptyList(),
    val currentServer: String? = null,
    val expiresAt: Long? = null,
)

@Serializable
private data class PlaybackResponse(
    val grant: GrantPayload? = null,
    val error: String? = null,
    val reason: String? = null,
)

/**
 * Production media provider connecting directly to Orunei's playback session API.
 * Supports choosing between Japanese (SUB) and Latin Spanish (DUB), automated AniSkip markers,
 * and offline playback of downloaded episodes. Unavailable streams return an error instead of
 * substituting unrelated demo media.
 */
@Singleton
class OruneiMediaProvider @Inject constructor(
    private val http: OkHttpClient,
    private val json: Json,
) : MediaProvider {

    override val id = "orunei-streaming"

    internal var av1CapabilityCheck: () -> Boolean = ::supportsAv1
    internal var sessionEndpoint = "https://www.orunei.sbs/api/playback/session"
    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    override suspend fun availability(animeId: Int, episode: Int): MediaAvailability =
        MediaAvailability.AVAILABLE_LICENSED

    override suspend fun resolve(animeId: Int, episode: Int, animeTitle: String): Outcome<PlaybackSource> =
        resolve(animeId, episode, animeTitle, preferredAudio = "sub")

    override suspend fun resolve(
        animeId: Int,
        episode: Int,
        animeTitle: String,
        preferredAudio: String,
    ): Outcome<PlaybackSource> = resolve(animeId, episode, animeTitle, preferredAudio, preferredServer = null)

    override suspend fun resolve(
        animeId: Int,
        episode: Int,
        animeTitle: String,
        preferredAudio: String,
        preferredServer: String?,
    ): Outcome<PlaybackSource> = withContext(Dispatchers.IO) {
        val serverParam = when (preferredServer?.lowercase()) {
            "fast", "clean" -> preferredServer.lowercase()
            else -> null
        }
        // Las descargas se reproducen desde PlayerViewModel (DownloadRepository.offlineItem).
        // 2. Request live streaming session from Orunei
        try {
            val payload = SessionPayload(
                seriesId = animeId.toString(),
                episodeId = episode.toString(),
                preferredAudio = preferredAudio,
                preferredServer = serverParam,
                codecPreference = if (av1CapabilityCheck()) "av1" else "h264",
            )
            val body = json.encodeToString(SessionPayload.serializer(), payload)
            val request = Request.Builder()
                .url(sessionEndpoint)
                .post(body.toRequestBody(jsonMediaType))
                .header("Accept", "application/json")
                .header("Content-Type", "application/json")
                .build()

            val response = http.newCall(request).await()
            response.use { res ->
                if (!res.isSuccessful) {
                    Log.w("OruneiMediaProvider", "Session API returned ${res.code} for anime $animeId episode $episode")
                    return@withContext Outcome.Failure(KazeError.Server(res.code, null))
                }

                val text = res.body?.string().orEmpty()
                val result = json.decodeFromString(PlaybackResponse.serializer(), text)
                val grant = result.grant
                if (grant == null || grant.asset.src.isBlank()) {
                    Log.w("OruneiMediaProvider", "No playable grant for anime $animeId episode $episode")
                    return@withContext Outcome.Failure(KazeError.NotFound("streaming para este episodio"))
                }

                val asset = grant.asset
                // MP4 directo primero (sin proxy): mismo fichero, pero sin gastar peticiones
                // del Worker ni ancho de banda de la VPS. El proxy queda como respaldo.
                val playUrl = asset.direct?.takeIf { it.isNotBlank() } ?: asset.src
                val mimeType = if (asset.kind.equals("hls", ignoreCase = true) || playUrl.contains(".m3u8")) {
                    MimeTypes.APPLICATION_M3U8
                } else {
                    MimeTypes.VIDEO_MP4
                }

                val subs = asset.subtitles.mapNotNull { s ->
                    val subUrl = s.src ?: s.url ?: return@mapNotNull null
                    val subMime = if (subUrl.contains(".srt", ignoreCase = true)) {
                        MimeTypes.APPLICATION_SUBRIP
                    } else {
                        MimeTypes.TEXT_VTT
                    }
                    SideloadedSubtitle(
                        url = subUrl,
                        language = (s.lang ?: s.language)?.takeIf { it.isNotBlank() } ?: "es",
                        label = s.label ?: "Español",
                        mimeType = subMime,
                    )
                }

                val markers = asset.markers.map { m ->
                    val isIntro = m.kind.equals("intro", ignoreCase = true) || m.kind.equals("op", ignoreCase = true)
                    SkipMarker(
                        kind = if (isIntro) SkipKind.INTRO else SkipKind.CREDITS,
                        startMs = (m.start * 1000).toLong(),
                        endMs = (m.end * 1000).toLong(),
                        source = "AniSkip",
                    )
                }

                val servers = grant.availableServers
                    .filter { it.id.isNotBlank() && it.name.isNotBlank() }
                    .map { ServerOptionInfo(it.id, it.name, it.badge, it.description, it.verified) }
                val resolvedServer = grant.currentServer?.takeIf { it == "fast" || it == "clean" }
                    ?: if (asset.kind.equals("mp4", ignoreCase = true)) "clean" else "fast"
                val hasHardsub = grant.serverName?.contains("hardsub", ignoreCase = true) == true
                val activeOption = servers.firstOrNull { it.id == resolvedServer }
                val serverLabel = activeOption?.let {
                    buildString {
                        append(it.name)
                        if (it.verified == false) append("†")
                        if (it.badge.isNotBlank()) {
                            append(" · ")
                            append(it.badge)
                        }
                    }
                } ?: grant.serverName?.takeIf { it.isNotBlank() }
                    ?: if (asset.kind.equals("mp4", ignoreCase = true)) "MP4 Directo" else "HLS"
                val expires = grant.expiresAt ?: (System.currentTimeMillis() + 6 * 3600_000)

                Outcome.Success(
                    PlaybackSource(
                        uri = playUrl,
                        fallbackUri = asset.fallbackSrc?.takeIf { asset.direct?.isNotBlank() == true },
                        mimeType = mimeType,
                        mediaTitle = serverLabel,
                        attribution = "Orunei Streaming",
                        entitlement = PlaybackEntitlement.Licensed("orunei", expires),
                        subtitles = subs,
                        skipMarkers = markers,
                        demoNotice = null,
                        audioLanguage = grant.audioLanguage,
                        isDubbedAvailable = grant.isDubbedAvailable ?: false,
                        isEnglishDubAvailable = grant.isEnglishDubAvailable,
                        availableServers = servers,
                        currentServer = resolvedServer,
                        hasHardsub = hasHardsub,
                    )
                )
            }
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.w("OruneiMediaProvider", "Error resolving anime $animeId episode $episode", e)
            Outcome.Failure(e.toKazeError())
        }
    }
}
