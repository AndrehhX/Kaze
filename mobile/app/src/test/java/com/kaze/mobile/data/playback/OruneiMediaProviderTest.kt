package com.kaze.mobile.data.playback

import com.kaze.mobile.core.common.KazeError
import com.kaze.mobile.core.common.Outcome
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class OruneiMediaProviderTest {
    private lateinit var server: MockWebServer
    private lateinit var provider: OruneiMediaProvider

    @Before
    fun setUp() {
        server = MockWebServer().apply { start() }
        provider = OruneiMediaProvider(
            http = OkHttpClient(),
            json = Json { ignoreUnknownKeys = true },
        ).apply {
            sessionEndpoint = server.url("/api/playback/session").toString()
            av1CapabilityCheck = { false }
        }
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun unavailableSessionReturnsErrorInsteadOfDemoVideo() = runTest {
        server.enqueue(MockResponse().setResponseCode(503))

        val result = provider.resolve(3010, 1, "The Legend of Zorro", "sub")

        assertTrue(result is Outcome.Failure)
        assertEquals(503, (result as Outcome.Failure).error.let { (it as KazeError.Server).code })
        assertEquals(1, server.requestCount)
    }

    @Test
    fun responseWithoutPlayableGrantReturnsNotFound() = runTest {
        server.enqueue(MockResponse().setBody("""{"grant":null}"""))

        val result = provider.resolve(3010, 1, "The Legend of Zorro", "sub")

        assertTrue(result is Outcome.Failure)
        assertTrue((result as Outcome.Failure).error is KazeError.NotFound)
    }

    @Test
    fun mapsWebServerOptionsEnglishAvailabilityAndHardsub() = runTest {
        val body = """
            {
              "grant": {
                "sessionId": "21-1",
                "asset": {
                  "id": "aniflow-1",
                  "kind": "hls",
                  "src": "https://cdn.example/master.m3u8",
                  "duration": 1440,
                  "subtitles": [{"src": "https://cdn.example/en.vtt", "lang": "en", "label": "English"}],
                  "markers": []
                },
                "audioLanguage": "en",
                "serverName": "AniFlow (Hardsub)",
                "isDubbedAvailable": false,
                "isEnglishDubAvailable": true,
                "currentServer": "fast",
                "availableServers": [
                  {"id": "fast", "name": "1080p", "badge": "HLS", "description": "Streaming por segmentos", "verified": true},
                  {"id": "clean", "name": "720p", "badge": "MP4 Directo", "description": "Directo desde el CDN, sin proxy", "verified": false}
                ]
              }
            }
        """.trimIndent()
        server.enqueue(MockResponse().setBody(body))

        val result = provider.resolve(21, 1, "One Piece", "ingles")

        assertTrue(result is Outcome.Success)
        val src = (result as Outcome.Success).value
        assertFalse(src.isDubbedAvailable)
        assertEquals(true, src.isEnglishDubAvailable)
        assertEquals("fast", src.currentServer)
        assertEquals("1080p · HLS", src.mediaTitle)
        assertTrue(src.hasHardsub)
        assertEquals(2, src.availableServers.size)
        assertEquals("MP4 Directo", src.availableServers[1].badge)
        assertEquals(false, src.availableServers[1].verified)
        assertEquals("en", src.subtitles.first().language)
    }

    @Test
    fun leavesEnglishAvailabilityUnknownWhenOmittedInSubResponse() = runTest {
        val body = """
            {
              "grant": {
                "asset": {"kind": "mp4", "src": "https://cdn.example/ep.mp4"},
                "audioLanguage": "ja",
                "serverName": "AnimeAV1 1080p",
                "isDubbedAvailable": false
              }
            }
        """.trimIndent()
        server.enqueue(MockResponse().setBody(body))

        val result = provider.resolve(21, 1, "One Piece", "sub")

        assertTrue(result is Outcome.Success)
        val src = (result as Outcome.Success).value
        assertNull(src.isEnglishDubAvailable)
        assertEquals("clean", src.currentServer)
        assertFalse(src.hasHardsub)
    }
}
