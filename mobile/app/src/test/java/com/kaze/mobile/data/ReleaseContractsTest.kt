package com.kaze.mobile.data

import com.kaze.mobile.core.security.TokenStore
import com.kaze.mobile.data.backend.AuthState
import com.kaze.mobile.data.backend.PartyRepository
import com.kaze.mobile.data.backend.RealtimeClient
import com.kaze.mobile.data.backend.SupabaseClient
import com.kaze.mobile.data.backend.SupabaseConfig
import com.kaze.mobile.core.common.Outcome
import com.kaze.mobile.domain.social.AppNotification
import com.kaze.mobile.domain.playback.PlaybackEntitlement
import com.kaze.mobile.domain.playback.PlaybackSource
import com.kaze.mobile.domain.playback.ServerOptionInfo
import com.kaze.mobile.feature.party.PartyAudio
import com.kaze.mobile.feature.update.AppVersionInfo
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.TimeUnit

class ReleaseContractsTest {
    private lateinit var server: MockWebServer
    private lateinit var auth: SupabaseClient
    private lateinit var parties: PartyRepository
    private val json = Json { ignoreUnknownKeys = true }
    private val session = """
        {"access_token":"test-access","refresh_token":"test-refresh","expires_in":3600,
         "user":{"id":"guest","email_confirmed_at":"2026-12-17T00:00:00Z"}}
    """.trimIndent()

    @Before
    fun setUp() {
        server = MockWebServer().apply { start() }
        val http = OkHttpClient.Builder().addInterceptor { chain ->
            val request = chain.request()
            check(request.url.host == "kaze.invalid")
            val localUrl = server.url(request.url.encodedPath).newBuilder()
                .encodedQuery(request.url.encodedQuery).build()
            chain.proceed(request.newBuilder().url(localUrl).build())
        }.build()
        val tokens = object : TokenStore {
            private val values = mutableMapOf<String, String>()
            override fun get(key: String): String? = values[key]
            override fun put(key: String, value: String?) {
                if (value == null) values.remove(key) else values[key] = value
            }
            override fun clear(vararg keys: String) {
                keys.forEach(values::remove)
            }
        }
        auth = SupabaseClient(http, json, tokens, SupabaseConfig("https://kaze.invalid", "public-test"))
        parties = PartyRepository(auth, RealtimeClient(http, json, auth), json)
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun googleReturnsASessionAfterAnS256Exchange() = runTest {
        val authorize = auth.googleSignInUrl().toHttpUrl()
        assertEquals("/auth/v1/authorize", authorize.encodedPath)
        assertEquals("google", authorize.queryParameter("provider"))
        assertEquals("kaze://auth-callback", authorize.queryParameter("redirect_to"))
        assertEquals("s256", authorize.queryParameter("code_challenge_method"))

        server.enqueue(MockResponse().setBody(session))
        assertEquals("google", auth.exchangeCode("kaze-test-auth-code"))
        val request = nextRequest()
        assertEquals("/auth/v1/token", request.requestUrl?.encodedPath)
        assertEquals("pkce", request.requestUrl?.queryParameter("grant_type"))
        val body = json.parseToJsonElement(request.body.readUtf8()).jsonObject
        assertEquals("kaze-test-auth-code", body.getValue("auth_code").jsonPrimitive.content)
        val verifier = body.getValue("code_verifier").jsonPrimitive.content
        val digest = MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.US_ASCII))
        assertEquals(Base64.getUrlEncoder().withoutPadding().encodeToString(digest),
            authorize.queryParameter("code_challenge"))
        assertEquals("guest", (auth.auth.value as AuthState.SignedIn).user.id)
    }

    @Test
    fun invitationOpensTheShortRoomIdCreatedByTheWeb() = runTest {
        val notification = json.decodeFromString(AppNotification.serializer(), """
            {"id":"notice","kind":"watch_party_invite","created_at":"2026-12-17T00:00:00Z",
             "payload":{"room_id":"wp-1797465600000","title":"Sala de prueba"}}
        """.trimIndent())
        val roomId = checkNotNull(notification.destination).substringAfter(':')
        assertTrue(notification.isPartyInvitation)
        signIn()
        server.enqueue(MockResponse().setBody("""
            [{"id":"wp-1797465600000","code":"abcdef123456","host_id":"host",
              "series_id":"154587","episode_id":"1"}]
        """.trimIndent()))
        server.enqueue(MockResponse().setResponseCode(201))

        val result = parties.join("https://kaze.invalid/watch-parties/$roomId?from=invite")
        assertTrue(result is Outcome.Success)
        assertEquals(roomId, (result as Outcome.Success).value.id)
        assertEquals("(id.eq.$roomId,code.eq.$roomId)", nextRequest().requestUrl?.queryParameter("or"))
        val participant = json.parseToJsonElement(nextRequest().body.readUtf8()).jsonObject
        assertEquals(roomId, participant.getValue("room_id").jsonPrimitive.content)
        assertEquals("guest", participant.getValue("role").jsonPrimitive.content)
    }

    @Test
    fun manualCodesStillMatchWithoutCaseSensitivity() = runTest {
        signIn()
        server.enqueue(MockResponse().setBody("""
            [{"id":"3a50754e-7778-4206-a0f5-f557a17ed596","code":"abcdef123456","host_id":"host"}]
        """.trimIndent()))
        server.enqueue(MockResponse().setResponseCode(201))

        val result = parties.join(" ABCDEF123456 ")
        assertEquals("3a50754e-7778-4206-a0f5-f557a17ed596", (result as Outcome.Success).value.id)
        assertEquals("(id.eq.ABCDEF123456,code.eq.abcdef123456)", nextRequest().requestUrl?.queryParameter("or"))
    }

    @Test
    fun versionNoticeReturnsForTheNextReleaseAfterDeferral() {
        val released = AppVersionInfo(versionCode = 14, versionName = "0.5.9")
        assertTrue(released.isPending(installed = 13, deferred = null))
        assertFalse(released.isPending(installed = 14, deferred = null))
        assertFalse(released.isPending(installed = 13, deferred = 14))
        assertTrue(released.copy(versionCode = 15).isPending(installed = 13, deferred = 14))
        assertTrue(released.copy(minVersionCode = 14).isPending(installed = 13, deferred = 14))
    }

    @Test
    fun roomAudioRejectsTheWrongLanguageReturnedByTheProvider() {
        val source = PlaybackSource("https://kaze.invalid/video", "video/mp4", "Test", "",
            PlaybackEntitlement.Licensed("test", 0), audioLanguage = "ja", isDubbedAvailable = true)
        assertTrue(PartyAudio.SUB.matches(source))
        assertFalse(PartyAudio.LATINO.matches(source))
        assertTrue(PartyAudio.LATINO.matches(source.copy(audioLanguage = "es-419")))
        assertFalse(PartyAudio.SUB.matches(source.copy(audioLanguage = "es-419")))
        assertTrue(PartyAudio.ENGLISH.matches(source.copy(audioLanguage = "en")))
        assertFalse(PartyAudio.ENGLISH.matches(source))
    }

    @Test
    fun playbackSourceCarriesWebServerOptionsEnglishAvailabilityAndHardsub() {
        val source = PlaybackSource(
            uri = "https://kaze.invalid/master.m3u8",
            mimeType = "application/x-mpegURL",
            mediaTitle = "1080p · HLS",
            attribution = "Orunei Streaming",
            entitlement = PlaybackEntitlement.Licensed("orunei", Long.MAX_VALUE),
            audioLanguage = "en",
            isDubbedAvailable = false,
            isEnglishDubAvailable = true,
            availableServers = listOf(
                ServerOptionInfo("fast", "1080p", "HLS", "Streaming por segmentos", verified = true),
                ServerOptionInfo("clean", "720p", "MP4 Directo", "Directo desde el CDN, sin proxy", verified = false),
            ),
            currentServer = "fast",
            hasHardsub = true,
        )
        assertFalse(source.isDubbedAvailable)
        assertEquals(true, source.isEnglishDubAvailable)
        assertEquals("fast", source.currentServer)
        assertTrue(source.hasHardsub)
        assertEquals(2, source.availableServers.size)
    }

    private suspend fun signIn() {
        server.enqueue(MockResponse().setBody(session))
        auth.signIn("guest@kaze.invalid", "test-password")
        nextRequest()
    }

    private fun nextRequest() = checkNotNull(server.takeRequest(5, TimeUnit.SECONDS))
}
