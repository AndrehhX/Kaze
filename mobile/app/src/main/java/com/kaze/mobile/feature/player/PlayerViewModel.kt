@file:androidx.annotation.OptIn(markerClass = [androidx.media3.common.util.UnstableApi::class])

package com.kaze.mobile.feature.player

import android.content.Context
import android.net.Uri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.VideoSize
import androidx.media3.exoplayer.DecoderReuseEvaluation
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.analytics.AnalyticsListener
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import androidx.media3.exoplayer.upstream.DefaultBandwidthMeter
import androidx.media3.session.MediaSession
import com.kaze.mobile.core.common.Outcome
import com.kaze.mobile.core.di.ApplicationScope
import kotlinx.coroutines.CoroutineScope
import com.kaze.mobile.core.datastore.UserPreferencesRepository
import com.kaze.mobile.core.datastore.UserPrefs
import com.kaze.mobile.data.library.LibraryRepository
import com.kaze.mobile.data.library.ProgressRepository
import com.kaze.mobile.data.playback.DownloadRepository
import com.kaze.mobile.domain.playback.MediaProvider
import com.kaze.mobile.domain.playback.PlaybackSource
import com.kaze.mobile.domain.playback.PlaybackEntitlement
import com.kaze.mobile.feature.social.DiscordRichPresence
import com.kaze.mobile.feature.social.DiscordRichPresenceImpl
import com.kaze.mobile.domain.playback.SkipKind
import com.kaze.mobile.domain.playback.ServerOptionInfo
import com.kaze.mobile.domain.playback.SkipLogic
import com.kaze.mobile.domain.playback.SkipMarker
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import javax.inject.Inject

enum class FitMode(val label: String) { FIT("Ajustar"), FILL("Llenar"), ZOOM("Zoom") }

data class TrackOption(val id: String, val label: String, val selected: Boolean, val groupIndex: Int, val trackIndex: Int)

data class PlaybackStats(
    val resolution: String = "—",
    val videoBitrateKbps: Int? = null,
    val bandwidthEstimateKbps: Long? = null,
    val bufferAheadMs: Long = 0,
    val droppedFrames: Int = 0,
    val videoCodec: String? = null,
    val audioCodec: String? = null,
)

data class PlayerUi(
    val request: PlaybackRequest? = null,
    val source: PlaybackSource? = null,
    val isPlaying: Boolean = false,
    val buffering: Boolean = true,
    val ended: Boolean = false,
    val positionMs: Long = 0,
    val durationMs: Long = 0,
    val bufferedMs: Long = 0,
    val error: String? = null,
    val speed: Float = 1f,
    val volume: Float = 1f,
    val muted: Boolean = false,
    val videoAspect: Float = 16f / 9f,
    val qualities: List<TrackOption> = emptyList(),
    val autoQuality: Boolean = true,
    val audioTracks: List<TrackOption> = emptyList(),
    val textTracks: List<TrackOption> = emptyList(),
    val subtitlesOff: Boolean = false,
    val stats: PlaybackStats = PlaybackStats(),
    val activeSkip: SkipMarker? = null,
    val nextCountdown: Int? = null,
    val fitMode: FitMode = FitMode.FIT,
    val resumedFromMs: Long? = null,
    val speedBoost: Boolean = false,
    val currentAudioOption: String = "sub",
    val currentServerOption: String = "auto",
    val isDubbedAvailable: Boolean = false,
    val isEnglishDubAvailable: Boolean? = null,
    val availableServers: List<ServerOptionInfo> = emptyList(),
    val activeServerId: String? = null,
    val hasHardsub: Boolean = false,
    val offline: Boolean = false,
    val transientNotice: String? = null,
) {
    val hasNext: Boolean get() = request?.let { r -> r.totalEpisodes == null || r.episode < r.totalEpisodes } ?: false
    val hasPrevious: Boolean get() = (request?.episode ?: 1) > 1
}

/**
 * Owns the ExoPlayer and MediaSession for the player screen. Living in a ViewModel means
 * rotation and PiP transitions never rebuild the pipeline; [onCleared] releases everything.
 */
@HiltViewModel
class PlayerViewModel @Inject constructor(
    @ApplicationContext private val context: Context,
    private val provider: MediaProvider,
    private val progressRepo: ProgressRepository,
    private val library: LibraryRepository,
    private val prefsRepo: UserPreferencesRepository,
    val downloadRepo: DownloadRepository,
    private val umami: com.kaze.mobile.core.analytics.KazeAnalytics,
    @ApplicationScope private val appScope: CoroutineScope,
) : ViewModel() {

    private val discordPresence: DiscordRichPresence by lazy { DiscordRichPresenceImpl.getOrCreate(appScope, context) }

    private val trackSelector = DefaultTrackSelector(context)
    val player: ExoPlayer = ExoPlayer.Builder(context)
        .setTrackSelector(trackSelector)
        .setBandwidthMeter(DefaultBandwidthMeter.getSingletonInstance(context))
        .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true)
        .setHandleAudioBecomingNoisy(true)
        .setSeekBackIncrementMs(10_000)
        .setSeekForwardIncrementMs(10_000)
        .build()

    val session: MediaSession = MediaSession.Builder(context, player).setId("kaze-player").build()

    private val _ui = MutableStateFlow(PlayerUi())
    val ui: StateFlow<PlayerUi> = _ui.asStateFlow()
    val prefs: StateFlow<UserPrefs?> = prefsRepo.prefs.stateIn(viewModelScope, SharingStarted.Eagerly, null)

    private var tickJob: Job? = null
    private var countdownJob: Job? = null
    private var loadJob: Job? = null
    private var audioJob: Job? = null
    private var nextTriggered = false
    private var lastSavedAt = 0L
    private var markedEpisodeWatched = false
    private var skippedMarkers = mutableSetOf<SkipMarker>()
    private var audioSwitchGeneration = 0

    private val listener = object : Player.Listener {
        override fun onIsPlayingChanged(isPlaying: Boolean) {
            _ui.update { it.copy(isPlaying = isPlaying) }
            if (!isPlaying) saveProgress(force = true)
        }
        override fun onPlaybackStateChanged(state: Int) {
            _ui.update { it.copy(buffering = state == Player.STATE_BUFFERING, ended = state == Player.STATE_ENDED, durationMs = player.duration.coerceAtLeast(0)) }
            if (state == Player.STATE_READY) _ui.update { it.copy(error = null) }
            if (state == Player.STATE_ENDED) onEnded()
        }
        override fun onPlayerError(error: PlaybackException) {
            val currentSource = _ui.value.source
            val fallbackSource = currentSource?.proxyFallback()
            val currentItem = player.currentMediaItem
            val fallbackItem = if (fallbackSource != null && currentItem != null) {
                currentItem.buildUpon()
                    .setUri(fallbackSource.uri)
                    .setMimeType(fallbackSource.mimeType)
                    .build()
            } else null

            if (fallbackSource != null && fallbackItem != null) {
                val position = player.currentPosition.coerceAtLeast(0L)
                _ui.update { it.copy(source = fallbackSource, error = null, buffering = true) }
                player.setMediaItem(fallbackItem, position)
                player.prepare()
                player.playWhenReady = true
            } else {
                _ui.update { it.copy(error = describe(error), buffering = false) }
            }
        }
        override fun onVideoSizeChanged(videoSize: VideoSize) {
            if (videoSize.width > 0 && videoSize.height > 0) {
                _ui.update { it.copy(videoAspect = videoSize.width * videoSize.pixelWidthHeightRatio / videoSize.height, stats = it.stats.copy(resolution = "${videoSize.width}×${videoSize.height}")) }
            }
        }
        override fun onTracksChanged(tracks: Tracks) = refreshTracks(tracks)
        override fun onPlaybackParametersChanged(p: PlaybackParameters) { _ui.update { it.copy(speed = p.speed) } }
        override fun onVolumeChanged(volume: Float) { _ui.update { it.copy(volume = volume, muted = volume == 0f) } }
    }

    private val analytics = object : AnalyticsListener {
        override fun onBandwidthEstimate(eventTime: AnalyticsListener.EventTime, totalLoadTimeMs: Int, totalBytesLoaded: Long, bitrateEstimate: Long) {
            _ui.update { it.copy(stats = it.stats.copy(bandwidthEstimateKbps = bitrateEstimate / 1000)) }
        }
        override fun onDroppedVideoFrames(eventTime: AnalyticsListener.EventTime, droppedFrames: Int, elapsedMs: Long) {
            _ui.update { it.copy(stats = it.stats.copy(droppedFrames = it.stats.droppedFrames + droppedFrames)) }
        }
        override fun onVideoInputFormatChanged(eventTime: AnalyticsListener.EventTime, format: Format, decoderReuseEvaluation: DecoderReuseEvaluation?) {
            _ui.update { it.copy(stats = it.stats.copy(videoBitrateKbps = format.bitrate.takeIf { b -> b > 0 }?.div(1000), videoCodec = format.codecs ?: format.sampleMimeType)) }
        }
        override fun onAudioInputFormatChanged(eventTime: AnalyticsListener.EventTime, format: Format, decoderReuseEvaluation: DecoderReuseEvaluation?) {
            _ui.update { it.copy(stats = it.stats.copy(audioCodec = format.codecs ?: format.sampleMimeType)) }
        }
    }

    init {
        player.addListener(listener)
        player.addAnalyticsListener(analytics)
    }

    fun start(request: PlaybackRequest) {
        if (_ui.value.request == request) return
        load(request)
    }

    private fun load(
        request: PlaybackRequest,
        audio: String? = null,
        server: String? = null,
        resumeProgress: Boolean = true,
    ) {
        tickJob?.cancel()
        loadJob?.cancel()
        audioJob?.cancel()
        saveProgress(force = true)
        player.stop()
        countdownJob?.cancel()
        markedEpisodeWatched = false
        skippedMarkers.clear()
        nextTriggered = false
        val initialAudio = audio ?: _ui.value.currentAudioOption
        val initialServer = server ?: _ui.value.currentServerOption
        _ui.update {
            PlayerUi(
                request = request,
                fitMode = it.fitMode,
                speed = it.speed,
                currentAudioOption = initialAudio,
                currentServerOption = initialServer,
            )
        }
        loadJob = viewModelScope.launch {
            val p = prefsRepo.prefs.filterNotNull().first()
            val effectiveAudio = audio ?: p.preferredAudio.ifBlank { "sub" }
            val effectiveServer = server ?: p.preferredServer.ifBlank { "auto" }
            val effectiveFit = runCatching { FitMode.valueOf(p.playerFitMode) }.getOrDefault(FitMode.FIT)
            val serverArg = effectiveServer.takeIf { it == "fast" || it == "clean" }
            umami.screen("/ver/${request.animeId}/${request.episode}", "${request.title} · EP ${request.episode}")
            umami.event("episodio_reproducido", mapOf("anime" to request.title, "animeId" to request.animeId, "episodio" to request.episode, "audio" to effectiveAudio, "servidor" to effectiveServer, "app" to true, "sin_conexion" to downloadRepo.isDownloaded(request.animeId, request.episode)))
            // Descargado: se reproduce desde el teléfono, sin internet.
            downloadRepo.offlineItem(request.animeId, request.episode, request.title)?.let { offline ->
                val offAudio = downloadRepo.offlineAudio(request.animeId, request.episode) ?: effectiveAudio
                val item = offline.buildUpon()
                    .setMediaMetadata(MediaMetadata.Builder().setTitle("${request.title} · EP ${request.episode}").setArtist("Descargado").setArtworkUri(request.coverUrl?.let(Uri::parse)).build())
                    .build()
                val src = PlaybackSource(
                    uri = item.localConfiguration?.uri?.toString().orEmpty(), mimeType = item.localConfiguration?.mimeType ?: "application/x-mpegURL",
                    mediaTitle = "Descargado", attribution = "Reproducción sin conexión",
                    entitlement = PlaybackEntitlement.Licensed("offline", Long.MAX_VALUE),
                    audioLanguage = when (offAudio) { "latino" -> "es-419"; "ingles" -> "en"; else -> "ja" }, isDubbedAvailable = false,
                )
                applyTextPreferences(p)
                val resume = if (resumeProgress) progressRepo.get(request.animeId, request.episode)?.takeIf { !it.completed && it.positionMs > 10_000 }?.positionMs else null
                player.setMediaSource(DefaultMediaSourceFactory(downloadRepo.playbackDataSourceFactory).createMediaSource(item), resume ?: 0L)
                player.setPlaybackSpeed(p.playbackSpeed)
                player.prepare()
                player.playWhenReady = true
                _ui.update { it.copy(source = src, resumedFromMs = resume, speed = p.playbackSpeed, fitMode = effectiveFit, isDubbedAvailable = false, currentAudioOption = offAudio, currentServerOption = effectiveServer, offline = true) }
                startTicker()
                // Descargado: los marcadores no viajan con el archivo; se piden si hay red.
                launch {
                    val r = provider.resolve(request.animeId, request.episode, request.title, preferredAudio = effectiveAudio, preferredServer = serverArg)
                    if (r is Outcome.Success && r.value.skipMarkers.isNotEmpty()) {
                        _ui.update { it.copy(source = it.source?.copy(skipMarkers = r.value.skipMarkers)) }
                    }
                }
                return@launch
            }
            when (val r = provider.resolve(request.animeId, request.episode, request.title, preferredAudio = effectiveAudio, preferredServer = serverArg)) {
                is Outcome.Failure -> { _ui.update { it.copy(error = r.error.userMessage, buffering = false, currentAudioOption = effectiveAudio, currentServerOption = effectiveServer, fitMode = effectiveFit) }; discordPresence.clearPresence() }
                is Outcome.Success -> {
                    val src = r.value
                    val (resolvedAudio, nextEnglishAvail, fallbackNotice) = resolveEffectiveAudio(_ui.value, src, effectiveAudio)
                    val item = buildMediaItem(request, src)
                    applyTextPreferences(p)
                    val resume = if (resumeProgress) progressRepo.get(request.animeId, request.episode)
                        ?.takeIf { !it.completed && it.positionMs > 10_000 }?.positionMs else null
                    player.setMediaItem(item, resume ?: 0L)
                    player.setPlaybackSpeed(p.playbackSpeed)
                    player.prepare()
                    player.playWhenReady = true
                    _ui.update {
                        it.copy(
                            source = src,
                            resumedFromMs = resume,
                            speed = p.playbackSpeed,
                            fitMode = effectiveFit,
                            isDubbedAvailable = src.isDubbedAvailable,
                            isEnglishDubAvailable = nextEnglishAvail,
                            availableServers = src.availableServers,
                            activeServerId = src.currentServer,
                            hasHardsub = src.hasHardsub,
                            currentAudioOption = resolvedAudio,
                            currentServerOption = effectiveServer,
                            transientNotice = fallbackNotice,
                        )
                    }
                    discordPresence.updatePresence(request.title, request.episode, player.currentPosition, request.coverUrl)
                    startTicker()
                }
            }
        }
    }

    private fun buildMediaItem(request: PlaybackRequest, src: PlaybackSource): MediaItem =
        MediaItem.Builder()
            .setUri(src.uri)
            .setMimeType(src.mimeType)
            .setMediaId("${request.animeId}:${request.episode}")
            .setMediaMetadata(
                MediaMetadata.Builder()
                    .setTitle("${request.title} · EP ${request.episode}")
                    .setArtist(src.mediaTitle)
                    .setArtworkUri(request.coverUrl?.let(Uri::parse))
                    .build()
            )
            .setSubtitleConfigurations(src.subtitles.map { s ->
                MediaItem.SubtitleConfiguration.Builder(Uri.parse(s.url)).setMimeType(s.mimeType).setLanguage(s.language).setLabel(s.label).build()
            })
            .build()

    private fun applyTextPreferences(p: UserPrefs) {
        player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
            .clearOverridesOfType(C.TRACK_TYPE_TEXT)
            .setPreferredTextLanguage(p.preferredSubtitleLanguage ?: "es")
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, !p.subtitlesEnabled)
            .build()
    }

    private fun resolveEffectiveAudio(
        current: PlayerUi,
        src: PlaybackSource,
        requestedAudio: String,
    ): Triple<String, Boolean?, String?> {
        val fellBackToSub = requestedAudio != "sub" && src.audioLanguage.equals("ja", ignoreCase = true)
        val effectiveAudio = if (fellBackToSub) "sub" else requestedAudio
        val nextEnglishAvail = src.isEnglishDubAvailable
            ?: if (requestedAudio == "ingles" && fellBackToSub) false else current.isEnglishDubAvailable
        val notice = if (fellBackToSub) {
            val langLabel = if (requestedAudio == "latino") "español" else "inglés"
            "Sin doblaje en $langLabel para este episodio. Reproduciendo en japonés."
        } else null
        return Triple(effectiveAudio, nextEnglishAvail, notice)
    }

    fun clearTransientNotice() = _ui.update { it.copy(transientNotice = null) }

    fun quickToggleSubtitles() {
        val currentEnabled = if (_ui.value.textTracks.isEmpty()) {
            prefs.value?.subtitlesEnabled ?: true
        } else {
            !_ui.value.subtitlesOff && _ui.value.textTracks.any { it.selected }
        }
        val nextEnabled = !currentEnabled
        val builder = player.trackSelectionParameters.buildUpon()
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, !nextEnabled)
        if (nextEnabled) {
            builder.setPreferredTextLanguage(prefs.value?.preferredSubtitleLanguage ?: "es")
        }
        player.trackSelectionParameters = builder.build()
        viewModelScope.launch { prefsRepo.setSubtitlesEnabled(nextEnabled) }
        val notice = when {
            !nextEnabled && _ui.value.hasHardsub -> "Subtítulos externos desactivados (video con subs integrados)"
            !nextEnabled -> "Subtítulos desactivados"
            _ui.value.textTracks.isEmpty() && _ui.value.hasHardsub -> "Subtítulos activados · sin pistas extra"
            else -> "Subtítulos activados"
        }
        _ui.update { it.copy(subtitlesOff = !nextEnabled, transientNotice = notice) }
    }

    fun switchAudio(audio: String) {
        val previousAudio = _ui.value.currentAudioOption
        if (audio == previousAudio) return
        val r = _ui.value.request ?: return
        val server = _ui.value.currentServerOption
        val serverArg = server.takeIf { it == "fast" || it == "clean" }
        val generation = ++audioSwitchGeneration
        val currentPos = player.currentPosition
        val currentSpeed = _ui.value.speed
        val hasCurrentSource = _ui.value.source != null
        _ui.update { it.copy(currentAudioOption = audio, buffering = true) }
        audioJob?.cancel()
        audioJob = viewModelScope.launch {
            when (val res = provider.resolve(r.animeId, r.episode, r.title, preferredAudio = audio, preferredServer = serverArg)) {
                is Outcome.Failure -> {
                    if (generation != audioSwitchGeneration) return@launch
                    if (hasCurrentSource) {
                        val label = when (audio) { "latino" -> "español latino"; "ingles" -> "inglés"; else -> "japonés" }
                        _ui.update {
                            it.copy(
                                currentAudioOption = previousAudio,
                                buffering = false,
                                transientNotice = "No hay fuente disponible en $label. Manteniendo audio anterior.",
                            )
                        }
                    } else {
                        _ui.update { it.copy(currentAudioOption = previousAudio, error = res.error.userMessage, buffering = false) }
                    }
                }
                is Outcome.Success -> {
                    if (generation != audioSwitchGeneration) return@launch
                    val src = res.value
                    val (resolvedAudio, nextEnglishAvail, fallbackNotice) = resolveEffectiveAudio(_ui.value, src, audio)
                    if (resolvedAudio == audio) prefsRepo.setPreferredAudio(audio)
                    val p = prefs.value ?: prefsRepo.prefs.filterNotNull().first()
                    applyTextPreferences(p)
                    player.setMediaItem(buildMediaItem(r, src), currentPos)
                    player.setPlaybackSpeed(currentSpeed)
                    player.prepare()
                    player.playWhenReady = true
                    _ui.update {
                        it.copy(
                            source = src,
                            error = null,
                            buffering = false,
                            isDubbedAvailable = src.isDubbedAvailable,
                            isEnglishDubAvailable = nextEnglishAvail,
                            availableServers = src.availableServers,
                            activeServerId = src.currentServer,
                            hasHardsub = src.hasHardsub,
                            currentAudioOption = resolvedAudio,
                            transientNotice = fallbackNotice,
                        )
                    }
                }
            }
        }
    }

    fun switchServer(server: String) {
        val previousServer = _ui.value.currentServerOption
        if (server == previousServer) return
        val r = _ui.value.request ?: return
        val audio = _ui.value.currentAudioOption
        val serverArg = server.takeIf { it == "fast" || it == "clean" }
        val generation = ++audioSwitchGeneration
        val currentPos = player.currentPosition
        val currentSpeed = _ui.value.speed
        val hasCurrentSource = _ui.value.source != null
        _ui.update { it.copy(currentServerOption = server, buffering = true) }
        audioJob?.cancel()
        audioJob = viewModelScope.launch {
            when (val res = provider.resolve(r.animeId, r.episode, r.title, preferredAudio = audio, preferredServer = serverArg)) {
                is Outcome.Failure -> {
                    if (generation != audioSwitchGeneration) return@launch
                    if (hasCurrentSource) {
                        _ui.update {
                            it.copy(
                                currentServerOption = previousServer,
                                buffering = false,
                                transientNotice = "Ese servidor no respondió. Manteniendo reproducción actual.",
                            )
                        }
                    } else {
                        _ui.update { it.copy(currentServerOption = previousServer, error = res.error.userMessage, buffering = false) }
                    }
                }
                is Outcome.Success -> {
                    if (generation != audioSwitchGeneration) return@launch
                    val src = res.value
                    prefsRepo.setPreferredServer(server)
                    val p = prefs.value ?: prefsRepo.prefs.filterNotNull().first()
                    applyTextPreferences(p)
                    player.setMediaItem(buildMediaItem(r, src), currentPos)
                    player.setPlaybackSpeed(currentSpeed)
                    player.prepare()
                    player.playWhenReady = true
                    _ui.update {
                        it.copy(
                            source = src,
                            error = null,
                            buffering = false,
                            isDubbedAvailable = src.isDubbedAvailable,
                            isEnglishDubAvailable = src.isEnglishDubAvailable ?: it.isEnglishDubAvailable,
                            availableServers = src.availableServers,
                            activeServerId = src.currentServer,
                            hasHardsub = src.hasHardsub,
                            currentServerOption = server,
                            transientNotice = "Cambiado a ${src.mediaTitle}",
                        )
                    }
                }
            }
        }
    }

    fun downloadCurrentEpisode() {
        val r = _ui.value.request ?: return
        downloadRepo.startDownload(r.animeId, r.episode, r.title, r.coverUrl, _ui.value.currentAudioOption, r.bannerUrl, r.totalEpisodes)
    }

    private fun startTicker() {
        tickJob?.cancel()
        tickJob = viewModelScope.launch {
            while (isActive) {
                val pos = player.currentPosition
                val skip = _ui.value.source?.let { SkipLogic.activeMarker(pos, it.skipMarkers) }
                _ui.update {
                    it.copy(
                        positionMs = pos,
                        durationMs = player.duration.coerceAtLeast(0),
                        bufferedMs = player.bufferedPosition,
                        activeSkip = skip,
                        stats = it.stats.copy(bufferAheadMs = (player.bufferedPosition - pos).coerceAtLeast(0)),
                    )
                }
                if (skip != null && skip.kind == SkipKind.INTRO && prefs.value?.skipIntroAutomatically == true && skip !in skippedMarkers) {
                    skippedMarkers += skip
                    player.seekTo(skip.endMs)
                }
                val durationNow = player.duration
                if (durationNow > 0 && _ui.value.hasNext && prefs.value?.autoNext != false) {
                    val credits = _ui.value.source?.skipMarkers?.firstOrNull { it.kind == SkipKind.CREDITS }
                    val triggerAt = (credits?.startMs ?: (durationNow - 20_000L)).coerceAtLeast(0L)
                    if (!nextTriggered && pos >= triggerAt) {
                        nextTriggered = true
                        startCountdown()
                    } else if (nextTriggered && countdownJob?.isActive != true && pos < triggerAt - 10_000L) {
                        nextTriggered = false
                    }
                }
                if (player.isPlaying) saveProgress(force = false)
                delay(if (player.isPlaying) 250 else 750)
            }
        }
    }

    private fun saveProgress(force: Boolean) {
        val r = _ui.value.request ?: return
        if (_ui.value.source == null) return
        val now = System.currentTimeMillis()
        if (!force && now - lastSavedAt < 5_000) return
        lastSavedAt = now
        val pos = player.currentPosition
        val dur = player.duration
        if (dur <= 0) return
        val shouldMarkWatched = !markedEpisodeWatched && pos >= dur * 0.92
        if (shouldMarkWatched) markedEpisodeWatched = true
        val audio = _ui.value.currentAudioOption
        val hasNext = _ui.value.hasNext
        appScope.launch {
            progressRepo.save(r.animeId, r.episode, r.title, r.coverUrl, r.bannerUrl, pos, dur)
            if (shouldMarkWatched) {
                library.recordEpisodeWatched(r.animeId, r.episode, r.title, r.coverUrl, r.bannerUrl, r.totalEpisodes)
                umami.event("episodio_completado", mapOf("anime" to r.title, "animeId" to r.animeId, "episodio" to r.episode, "audio" to audio, "app" to true))
                // Descarga inteligente: termina uno descargado → baja el siguiente y borra el visto.
                if (prefs.value?.smartDownloads == true && downloadRepo.isDownloaded(r.animeId, r.episode)) {
                    if (hasNext) downloadRepo.startDownload(r.animeId, r.episode + 1, r.title, r.coverUrl, audio, r.bannerUrl, r.totalEpisodes)
                    downloadRepo.deleteDownload("${r.animeId}:${r.episode}")
                }
            }
        }
    }

    private fun onEnded() {
        saveProgress(force = true)
        val ui = _ui.value
        if (!ui.hasNext || prefs.value?.autoNext == false) return
        if (!nextTriggered) {
            nextTriggered = true
            startCountdown()
        }
    }

    private fun startCountdown() {
        countdownJob?.cancel()
        val episode = _ui.value.request ?: return
        countdownJob = viewModelScope.launch {
            for (s in 8 downTo 1) { _ui.update { it.copy(nextCountdown = s) }; delay(1_000) }
            _ui.update { it.copy(nextCountdown = null) }
            if (_ui.value.request == episode) next()
        }
    }

    fun cancelAutoNext() { countdownJob?.cancel(); _ui.update { it.copy(nextCountdown = null) } }

    // ---------------- Controls ----------------
    fun togglePlay() { if (player.isPlaying) player.pause() else { if (player.playbackState == Player.STATE_ENDED) player.seekTo(0); player.play() } }
    fun play() = player.play()
    fun pause() = player.pause()
    fun seekTo(ms: Long) { player.seekTo(ms.coerceIn(0, player.duration.coerceAtLeast(0))); _ui.update { it.copy(positionMs = player.currentPosition) } }
    fun seekBy(deltaMs: Long) = seekTo(player.currentPosition + deltaMs)
    fun next() { _ui.value.request?.takeIf { _ui.value.hasNext }?.let { load(it.copy(episode = it.episode + 1), resumeProgress = false) } }
    fun previous() { _ui.value.request?.takeIf { _ui.value.hasPrevious }?.let { load(it.copy(episode = it.episode - 1)) } }
    fun retry() { _ui.update { it.copy(error = null, buffering = true) }; player.prepare(); player.play() }
    fun skip(marker: SkipMarker) { skippedMarkers += marker; seekTo(marker.endMs) }
    fun setFitMode(m: FitMode) {
        _ui.update { it.copy(fitMode = m) }
        viewModelScope.launch { prefsRepo.setPlayerFitMode(m.name) }
    }
    fun cycleFitMode() = setFitMode(FitMode.entries[(_ui.value.fitMode.ordinal + 1) % FitMode.entries.size])

    fun setSpeed(s: Float) {
        player.setPlaybackSpeed(s)
        viewModelScope.launch { prefsRepo.setPlaybackSpeed(s) }
    }

    /** Long-press "hold for 2x": temporary, never persisted. */
    fun setSpeedBoost(on: Boolean) {
        val base = prefs.value?.playbackSpeed ?: 1f
        player.setPlaybackSpeed(if (on) (base * 2f).coerceAtMost(3f) else base)
        _ui.update { it.copy(speedBoost = on) }
    }

    fun setSubtitleScale(v: Float) = viewModelScope.launch { prefsRepo.setSubtitleScale(v) }
    fun setAmbient(v: Boolean) = viewModelScope.launch { prefsRepo.setAmbientMode(v) }
    fun setAutoNext(v: Boolean) = viewModelScope.launch { prefsRepo.setAutoNext(v) }
    fun setSkipIntro(v: Boolean) = viewModelScope.launch { prefsRepo.setSkipIntroAutomatically(v) }
    fun setSubtitleBackground(v: Boolean) = viewModelScope.launch { prefsRepo.setSubtitleBackground(v) }
    fun setAmbientIntensity(v: Float) = viewModelScope.launch { prefsRepo.setAmbientIntensity(v) }

    fun toggleMute() { player.volume = if (player.volume > 0f) 0f else 1f }

    fun selectQuality(option: TrackOption?) {
        val builder = player.trackSelectionParameters.buildUpon()
        if (option == null) builder.clearOverridesOfType(C.TRACK_TYPE_VIDEO)
        else player.currentTracks.groups.getOrNull(option.groupIndex)?.let { g -> builder.setOverrideForType(TrackSelectionOverride(g.mediaTrackGroup, option.trackIndex)) }
        player.trackSelectionParameters = builder.build()
    }

    fun selectAudio(option: TrackOption) {
        val g = player.currentTracks.groups.getOrNull(option.groupIndex) ?: return
        player.trackSelectionParameters = player.trackSelectionParameters.buildUpon().setOverrideForType(TrackSelectionOverride(g.mediaTrackGroup, option.trackIndex)).build()
    }

    fun selectText(option: TrackOption?) {
        val builder = player.trackSelectionParameters.buildUpon()
        if (option == null) {
            builder.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
            viewModelScope.launch { prefsRepo.setSubtitlesEnabled(false) }
        } else {
            val g = player.currentTracks.groups.getOrNull(option.groupIndex) ?: return
            builder.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false).setOverrideForType(TrackSelectionOverride(g.mediaTrackGroup, option.trackIndex))
            viewModelScope.launch {
                prefsRepo.setSubtitlesEnabled(true)
                g.getTrackFormat(option.trackIndex).language?.let { lang -> prefsRepo.setSubtitleLanguage(lang) }
            }
        }
        player.trackSelectionParameters = builder.build()
    }

    private fun refreshTracks(tracks: Tracks) {
        val videos = mutableListOf<TrackOption>()
        val audios = mutableListOf<TrackOption>()
        val texts = mutableListOf<TrackOption>()
        tracks.groups.forEachIndexed { gi, group ->
            for (ti in 0 until group.length) {
                if (!group.isTrackSupported(ti)) continue
                val f = group.getTrackFormat(ti)
                val selected = group.isTrackSelected(ti)
                when (group.type) {
                    C.TRACK_TYPE_VIDEO -> if (f.height > 0) videos += TrackOption("v$gi:$ti", "${f.height}p" + (f.bitrate.takeIf { it > 0 }?.let { " · ${it / 1000} kbps" } ?: ""), selected, gi, ti)
                    C.TRACK_TYPE_AUDIO -> audios += TrackOption("a$gi:$ti", listOfNotNull(f.label, f.language?.uppercase(), f.channelCount.takeIf { it > 0 }?.let { if (it > 2) "$it.1ch" else "${it}ch" }).joinToString(" · ").ifEmpty { "Audio ${audios.size + 1}" }, selected, gi, ti)
                    C.TRACK_TYPE_TEXT -> texts += TrackOption("t$gi:$ti", f.label ?: f.language ?: "Subtítulos ${texts.size + 1}", selected, gi, ti)
                }
            }
        }
        val params = player.trackSelectionParameters
        _ui.update {
            it.copy(
                qualities = videos.distinctBy { v -> v.label }.sortedByDescending { v -> v.label.substringBefore('p').toIntOrNull() ?: 0 },
                autoQuality = params.overrides.keys.none { k -> k.type == C.TRACK_TYPE_VIDEO },
                audioTracks = audios,
                textTracks = texts,
                subtitlesOff = C.TRACK_TYPE_TEXT in params.disabledTrackTypes,
            )
        }
    }

    private fun describe(e: PlaybackException): String = when (e.errorCode) {
        PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED, PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT -> "Problema de red al reproducir. Revisa tu conexión e inténtalo de nuevo."
        PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS -> "El servidor de video rechazó la conexión. Prueba otro servidor o reintenta."
        PlaybackException.ERROR_CODE_DECODER_INIT_FAILED, PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED -> "Tu dispositivo no puede decodificar este formato de video."
        else -> "Error de reproducción (${e.errorCodeName})"
    }

    fun onBackground() { saveProgress(force = true) }

    override fun onCleared() {
        saveProgress(force = true)
        tickJob?.cancel()
        countdownJob?.cancel()
        discordPresence.clearPresence()
        player.removeListener(listener)
        session.release()
        player.release()
    }
}
