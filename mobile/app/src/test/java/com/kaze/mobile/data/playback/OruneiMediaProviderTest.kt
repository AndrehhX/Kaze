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
}
