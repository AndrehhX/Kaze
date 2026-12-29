package com.kaze.mobile.feature.community

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import com.kaze.mobile.core.designsystem.components.KazeChip
import com.kaze.mobile.core.designsystem.components.KazeGlassTopBar
import com.kaze.mobile.core.designsystem.components.KazeQuickAvatar
import com.kaze.mobile.core.designsystem.components.kazeAtmosphere
import com.kaze.mobile.core.designsystem.haptics.KazeHapticCue
import com.kaze.mobile.core.designsystem.haptics.LocalKazeHaptics
import com.kaze.mobile.core.designsystem.motion.KazeMotion
import com.kaze.mobile.core.designsystem.theme.Kaze

data class CommunityTab(val title: String, val content: @Composable () -> Unit)

/** Community hub: AniList reviews are always available; KAZE social tabs are added by the shell. */
@Composable
fun CommunityScreen(
    onOpenAnime: (Int) -> Unit,
    extraTabs: List<CommunityTab>,
    avatarUrl: String? = null,
    displayName: String = "Invitado",
    pendingAlerts: Int = 0,
    onOpenProfileMenu: (() -> Unit)? = null,
) {
    var tab by rememberSaveable { mutableIntStateOf(0) }
    val reviewsVm: AniListReviewsViewModel = hiltViewModel()
    val tabs = extraTabs + CommunityTab("Reseñas de AniList") { AniListReviewsList(reviewsVm, onOpenAnime) }
    val c = Kaze.colors
    val haptics = LocalKazeHaptics.current
    val reduced = Kaze.reducedMotion
    Column(Modifier.fillMaxSize().kazeAtmosphere(c.accent, focus = 0.95f)) {
        KazeGlassTopBar(
            title = "Comunidad",
            collapseProgress = { 0f },
            trailing = if (onOpenProfileMenu != null) ({
                KazeQuickAvatar(
                    avatarUrl = avatarUrl,
                    displayName = displayName,
                    hasBadge = pendingAlerts > 0,
                    onClick = onOpenProfileMenu,
                )
            }) else null,
        )
        LazyRow(contentPadding = PaddingValues(horizontal = 16.dp, vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            itemsIndexed(tabs) { i, t ->
                KazeChip(
                    t.title,
                    selected = i == tab.coerceAtMost(tabs.lastIndex),
                    onClick = {
                        haptics.play(KazeHapticCue.TICK)
                        tab = i
                    },
                )
            }
        }
        AnimatedContent(
            tab.coerceAtMost(tabs.lastIndex),
            transitionSpec = {
                fadeIn(tween(if (reduced) 0 else KazeMotion.Controls)) togetherWith fadeOut(tween(if (reduced) 0 else KazeMotion.Micro))
            },
            label = "community-tab",
        ) { i -> tabs[i].content() }
    }
}
