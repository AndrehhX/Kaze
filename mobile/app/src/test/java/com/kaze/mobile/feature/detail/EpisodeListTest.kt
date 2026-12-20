package com.kaze.mobile.feature.detail

import com.kaze.mobile.domain.model.Anime
import com.kaze.mobile.domain.model.AnimeDetail
import com.kaze.mobile.domain.model.StreamingEpisode
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class EpisodeListTest {

    private fun detail(
        totalEpisodes: Int? = 12,
        nextEpisode: Int? = null,
        streaming: List<StreamingEpisode> = emptyList(),
    ) = AnimeDetail(
        anime = Anime(
            id = 1,
            title = "Test Anime",
            episodes = totalEpisodes,
            nextEpisode = nextEpisode,
        ),
        synonyms = emptyList(),
        source = null,
        startDate = null,
        endDate = null,
        meanScore = null,
        siteUrl = null,
        characters = emptyList(),
        staff = emptyList(),
        relations = emptyList(),
        recommendations = emptyList(),
        reviews = emptyList(),
        externalLinks = emptyList(),
        streamingEpisodes = streaming,
        rankings = emptyList(),
        scoreDistribution = emptyList(),
    )

    // --- availableEpisodes() ---

    @Test
    fun availableEpisodes_usesTotalWhenNoNextAiring() {
        val d = detail(totalEpisodes = 12, nextEpisode = null)
        assertEquals(12, d.availableEpisodes())
    }

    @Test
    fun availableEpisodes_capsAtTotalWhenNextAiringIsObsolete() {
        // Serie de 12 caps pero AniList dice que el "próximo" es 17 (dato viejo).
        // Antes: devolvía 16 (fantasmas 13-16). Ahora: devuelve 12.
        val d = detail(totalEpisodes = 12, nextEpisode = 17)
        assertEquals(12, d.availableEpisodes())
    }

    @Test
    fun availableEpisodes_usesNextMinusOneWhenBelowTotal() {
        // Serie en emisión: total 24, próximo 5 → disponible hasta 4.
        val d = detail(totalEpisodes = 24, nextEpisode = 5)
        assertEquals(4, d.availableEpisodes())
    }

    @Test
    fun availableEpisodes_nextMinusOneExceedsTotal_capsAtTotal() {
        // total 12, nextEpisode 20 → min(12, 19) = 12
        val d = detail(totalEpisodes = 12, nextEpisode = 20)
        assertEquals(12, d.availableEpisodes())
    }

    @Test
    fun availableEpisodes_totalNull_usesNextMinusOne() {
        val d = detail(totalEpisodes = null, nextEpisode = 8)
        assertEquals(7, d.availableEpisodes())
    }

    // --- officialEpisodes() ---

    @Test
    fun officialEpisodes_filtersEpisodesAboveTotal() {
        val d = detail(
            totalEpisodes = 12,
            streaming = listOf(
                StreamingEpisode("Episode 1 - Inicio", null, "http://a", "site"),
                StreamingEpisode("Episode 12 - Final", null, "http://b", "site"),
                // Episodio 13 es fantasma (supera el total de 12)
                StreamingEpisode("Episode 13 - Otro", null, "http://c", "site"),
            ),
        )
        val official = d.officialEpisodes()
        assertEquals(2, official.size)
        assertTrue(official.containsKey(1))
        assertTrue(official.containsKey(12))
        assertTrue(!official.containsKey(13))
    }

    @Test
    fun officialEpisodes_noTotal_keepsAll() {
        val d = detail(
            totalEpisodes = null,
            streaming = listOf(
                StreamingEpisode("Episode 5 - Medio", null, "http://a", "site"),
                StreamingEpisode("Episode 9 - Tardío", null, "http://b", "site"),
            ),
        )
        val official = d.officialEpisodes()
        assertEquals(2, official.size)
    }

    @Test
    fun officialEpisodes_contaminatedTitle_returnsEmpty() {
        val d = detail(
            totalEpisodes = 12,
            streaming = listOf(
                StreamingEpisode("Ryomen Sukuna - Episodio 1", null, "http://a", "site"),
            ),
        )
        assertTrue(d.officialEpisodes().isEmpty())
    }
}
