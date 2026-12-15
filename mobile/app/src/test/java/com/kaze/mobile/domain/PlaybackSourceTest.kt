package com.kaze.mobile.domain

import com.kaze.mobile.domain.playback.PlaybackEntitlement
import com.kaze.mobile.domain.playback.PlaybackSource
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PlaybackSourceTest {
    private fun source(fallbackUri: String?) = PlaybackSource(
        uri = "https://cdn.example/video.mp4",
        mimeType = "video/mp4",
        mediaTitle = "Episode",
        attribution = "Orunei",
        entitlement = PlaybackEntitlement.Licensed("orunei", Long.MAX_VALUE),
        fallbackUri = fallbackUri,
    )

    @Test
    fun proxyFallbackSwitchesSourceAndCanOnlyBeUsedOnce() {
        val fallback = source("https://worker.example/api/stream/proxy?url=video").proxyFallback()

        assertEquals("https://worker.example/api/stream/proxy?url=video", fallback?.uri)
        assertNull(fallback?.fallbackUri)
        assertNull(fallback?.proxyFallback())
    }

    @Test
    fun proxyFallbackIsUnavailableWhenMissingOrSameAsPrimary() {
        assertNull(source(null).proxyFallback())
        assertNull(source("https://cdn.example/video.mp4").proxyFallback())
    }
}
