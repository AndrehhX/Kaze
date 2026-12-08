package com.kaze.mobile.ui

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.printToString
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.kaze.mobile.MainActivity
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Boots the real application (Hilt graph, Room, DataStore, WorkManager) and drives the main
 * guest flows. Catalogue steps hit the live AniList API, so this test needs network access.
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AppSmokeTest {
    @get:Rule val rule = createAndroidComposeRule<MainActivity>()

    private fun waitForText(text: String, timeout: Long = 30_000) = try {
        rule.waitUntil(timeout) { rule.onAllNodesWithText(text, substring = true, ignoreCase = true).fetchSemanticsNodes().isNotEmpty() }
    } catch (e: Throwable) {
        println("TREE-DUMP " + rule.onAllNodes(androidx.compose.ui.test.isRoot()).onFirst().printToString(maxDepth = 30))
        throw AssertionError("Timed out waiting for \"$text\"", e)
    }

    @Test fun guestJourney_onboardingHomeDiscoverSearchDetailLibraryProfileThemes() {
        // Onboarding
        waitForText("Tu universo de anime")
        rule.onNodeWithText("Continuar", ignoreCase = true).performClick()
        waitForText("Elige tu estilo visual")
        rule.onAllNodes(hasContentDescription("Cyber Pulse", substring = true)).onFirst().performClick()
        rule.onNodeWithText("Continuar", ignoreCase = true).performClick()
        waitForText("¿Qué te apasiona ver?")
        rule.onNodeWithText("Psicológico", ignoreCase = true).performClick()
        rule.onNodeWithText("Entrar a KAZE", ignoreCase = true).performClick()

        // Home loads real AniList data (Cyber Pulse uppercases labels)
        waitForText("TRENDING", 45_000)
        rule.onAllNodes(hasScrollToNodeAction()).onFirst().performScrollToNode(hasText("Populares de la temporada", ignoreCase = true))
        waitForText("Populares de la temporada")

        // Discover → Mood Explorer
        rule.onNodeWithText("Explorar", ignoreCase = true).performClick()
        waitForText("Explorador de emociones")
        rule.onNodeWithText("Explorador de emociones", ignoreCase = true).performClick()
        waitForText("¿Cómo quieres sentirte esta noche?")
        rule.onNodeWithContentDescription("Atrás").performClick()

        // Search → open a real detail page
        waitForText("Buscar entre más de 20,000 animes")
        rule.onNodeWithText("Buscar entre más de 20,000 animes", ignoreCase = true).performClick()
        rule.onNodeWithContentDescription("Buscar anime").performTextInput("Frieren")
        rule.onNodeWithContentDescription("Buscar anime").performImeAction()
        try { rule.waitUntil(45_000) { rule.onAllNodes(hasContentDescription("Frieren", substring = true)).fetchSemanticsNodes().isNotEmpty() } }
        catch (e: Throwable) {
            println("TREE-DUMP " + rule.onAllNodes(androidx.compose.ui.test.isRoot()).onFirst().printToString(maxDepth = 30))
            throw AssertionError("Search results for Frieren never appeared", e)
        }
        rule.onAllNodes(hasContentDescription("Frieren", substring = true)).onFirst().performClick()
        waitForText("Empezar a ver", 45_000)
        rule.onAllNodes(hasScrollToNodeAction()).onFirst().performScrollToNode(hasText("Detalles", ignoreCase = true))
        rule.onNodeWithText("Detalles", ignoreCase = true).performClick()
        rule.onAllNodes(hasScrollToNodeAction()).onFirst().performScrollToNode(hasText("Personajes", ignoreCase = true))
        waitForText("Personajes")
        rule.onAllNodes(hasScrollToNodeAction()).onFirst().performScrollToIndex(0)

        // Add to library from the detail page
        rule.onNodeWithText("Mi lista").performClick()
        waitForText("Estado")
        rule.onNodeWithText("Viendo", ignoreCase = true).performClick()
        rule.waitForIdle()
        androidx.test.espresso.Espresso.pressBack()
        rule.onNodeWithContentDescription("Atrás").performClick()
        rule.onNodeWithContentDescription("Atrás").performClick()

        // Library shows the persisted entry
        rule.onNodeWithText("Mis listas", ignoreCase = true).performClick()
        waitForText("Todos · 1")

        // Profile → Settings → Appearance → switch to Zen Studio
        rule.onNodeWithText("Perfil", ignoreCase = true).performClick()
        waitForText("Invitado")
        rule.onNodeWithContentDescription("Ajustes").performClick()
        waitForText("Ajustes")
        rule.onNodeWithText("Apariencia", ignoreCase = true).performClick()
        rule.onAllNodes(hasContentDescription("Zen Studio", substring = true)).onFirst().performClick()
        rule.waitForIdle()
        rule.onNode(hasScrollAction()).performScrollToNode(hasText("Reducir movimiento", ignoreCase = true))
        waitForText("Reducir movimiento")
    }
}
