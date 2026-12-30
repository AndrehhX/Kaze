package com.kaze.mobile.navigation

import androidx.compose.animation.ExperimentalSharedTransitionApi
import androidx.compose.animation.SharedTransitionLayout
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.windowsizeclass.WindowWidthSizeClass
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavDestination.Companion.hierarchy
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.navDeepLink
import androidx.navigation.toRoute
import com.kaze.mobile.core.designsystem.components.ChromeScrollCollapseState
import com.kaze.mobile.core.designsystem.components.KazeGlassState
import com.kaze.mobile.core.designsystem.components.LocalChromeScrollCollapse
import com.kaze.mobile.core.designsystem.components.LocalKazeGlassState
import com.kaze.mobile.core.designsystem.components.kazeGlassRoot
import com.kaze.mobile.core.designsystem.motion.KazeMotion
import com.kaze.mobile.core.designsystem.theme.Kaze
import com.kaze.mobile.domain.model.Anime
import com.kaze.mobile.feature.player.KazeMiniPlayerBar
import com.kaze.mobile.feature.profile.ProfileIdentity
import com.kaze.mobile.feature.profile.ProfileQuickSheet
import com.kaze.mobile.ui.shared.CoverPreviewCache
import com.kaze.mobile.feature.community.AniListReviewsScreen
import com.kaze.mobile.feature.community.CommunityScreen
import com.kaze.mobile.feature.community.CommunityTab
import com.kaze.mobile.feature.detail.DetailScreen
import com.kaze.mobile.feature.detail.EpisodesScreen
import com.kaze.mobile.feature.discover.DiscoverScreen
import com.kaze.mobile.feature.discover.MoodScreen
import com.kaze.mobile.feature.discover.RouletteScreen
import com.kaze.mobile.feature.discover.SearchScreen
import com.kaze.mobile.feature.discover.SeasonalScreen
import com.kaze.mobile.feature.discover.SimilarityScreen
import com.kaze.mobile.feature.home.HomeScreen
import com.kaze.mobile.feature.library.CollectionDetailScreen
import com.kaze.mobile.feature.library.CollectionsScreen
import com.kaze.mobile.feature.library.DnaScreen
import com.kaze.mobile.feature.library.HistoryScreen
import com.kaze.mobile.feature.library.LibraryScreen
import com.kaze.mobile.feature.onboarding.OnboardingScreen
import com.kaze.mobile.feature.profile.AchievementsScreen
import com.kaze.mobile.feature.profile.EditLocalProfileScreen
import com.kaze.mobile.feature.profile.ProfileScreen
import com.kaze.mobile.feature.profile.ProfileStatsScreen
import com.kaze.mobile.feature.settings.AppearanceScreen
import com.kaze.mobile.feature.settings.SettingsScreen
import com.kaze.mobile.ui.shared.LocalNavAnimatedScope
import com.kaze.mobile.ui.shared.LocalSharedTransitionScope

/** Hooks the social/backend layer plugs into the shell (kept separate so guest mode stays fully functional). */
interface SocialShell {
    @Composable fun GlobalEffects(nav: NavHostController)
    @Composable fun HomeFriendsRail(onOpenAnime: (Int) -> Unit, onFriends: () -> Unit)
    @Composable fun ProfileAccountCard(nav: NavHostController)
    @Composable fun profileIdentity(): com.kaze.mobile.feature.profile.ProfileIdentity?
    @Composable fun pendingAlertsCount(): Int = 0
    fun communityTabs(nav: NavHostController): List<CommunityTab>
    fun NavGraphBuilder.socialDestinations(nav: NavHostController, columns: Int)
    val hasAccountScreens: Boolean
}

@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
fun KazeAppShell(
    nav: NavHostController,
    widthClass: WindowWidthSizeClass,
    startOnboarding: Boolean,
    signedIn: Boolean,
    social: SocialShell,
    analytics: com.kaze.mobile.core.analytics.KazeAnalytics? = null,
    hideHomeBrandMark: Boolean = false,
    onHomeBrandPositioned: ((Rect) -> Unit)? = null,
) {
    val sessionSignedIn by rememberUpdatedState(signedIn)
    val homeMarkHidden by rememberUpdatedState(hideHomeBrandMark)
    val homeMarkPositioned by rememberUpdatedState(onHomeBrandPositioned)
    val backStack by nav.currentBackStackEntryAsState()
    // Estadísticas: cada pantalla cuenta como una visita en Umami ("/anime/154587", "/mis-listas"…).
    androidx.compose.runtime.LaunchedEffect(backStack) {
        val e = backStack ?: return@LaunchedEffect
        val name = e.destination.route?.substringBefore('/')?.substringBefore('?')?.substringAfterLast('.')?.removeSuffix("Route") ?: return@LaunchedEffect
        val slug = SCREEN_SLUGS[name] ?: name.replace(Regex("([a-z])([A-Z])"), "$1-$2").lowercase()
        val id = runCatching { e.arguments?.get("id")?.toString() }.getOrNull()
        val tab = runCatching { e.arguments?.getString("tab") }.getOrNull()
        analytics?.screen("/" + slug + (id?.let { "/$it" } ?: "") + (tab?.let { "/$it" } ?: ""), name)
    }
    val dest = backStack?.destination
    val selected = TopLevel.entries.indexOfFirst { t -> dest?.hierarchy?.any { it.hasRoute(t.route::class) } == true }
    val isTopLevel = selected >= 0
    val columns = when (widthClass) { WindowWidthSizeClass.Expanded -> 6; WindowWidthSizeClass.Medium -> 4; else -> 3 }
    val useRail = widthClass != WindowWidthSizeClass.Compact
    val motion = Kaze.style.motion
    val reduced = Kaze.reducedMotion
    val density = LocalDensity.current
    val imeInsets = WindowInsets.ime
    val keyboardVisible by remember(imeInsets, density) { derivedStateOf { imeInsets.getBottom(density) > 0 } }
    val glassState = remember { KazeGlassState() }
    val collapseState = remember { ChromeScrollCollapseState() }
    var showQuickProfile by remember { mutableStateOf(false) }
    val profileId = social.profileIdentity() ?: ProfileIdentity(
        displayName = "Invitado",
        username = null,
        bio = "",
        avatarUrl = null,
        bannerUrl = null,
        theme = null,
        isGuest = true,
    )
    val pendingAlerts = social.pendingAlertsCount()
    val scrollCollapseConnection = remember(collapseState) {
        object : NestedScrollConnection {
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                if (source == NestedScrollSource.UserInput && available.y != 0f) {
                    collapseState.onVerticalDelta(available.y)
                }
                return Offset.Zero
            }

            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
                if (source == NestedScrollSource.UserInput && available.y > 16f && collapseState.collapsed) {
                    collapseState.expand()
                }
                return Offset.Zero
            }
        }
    }

    fun goTop(t: TopLevel) {
        collapseState.expand()
        nav.navigate(t.route) {
            popUpTo(nav.graph.findStartDestination().id) { saveState = true }
            launchSingleTop = true
            restoreState = true
        }
    }
    // Sin launchSingleTop: desde una ficha, abrir otro anime (relacionados, recomendaciones) tiene que apilar
    // una ficha nueva. Con singleTop, Navigation reutilizaba la ficha actual y el anime no cambiaba.
    // Solo se ignora el toque si ya estás en la ficha de ese mismo anime (doble toque).
    fun isCurrentAnime(id: Int) = nav.currentBackStackEntry?.let { e ->
        e.destination.hasRoute(AnimeRoute::class) && runCatching { e.toRoute<AnimeRoute>().id }.getOrNull() == id
    } == true
    val openAnime: (Anime, String?) -> Unit = { a, key ->
        if (!isCurrentAnime(a.id)) {
            CoverPreviewCache.rememberAnime(a)
            nav.navigate(AnimeRoute(a.id, key))
        }
    }
    val openId: (Int) -> Unit = { id -> if (!isCurrentAnime(id)) nav.navigate(AnimeRoute(id)) }

    CompositionLocalProvider(
        LocalKazeGlassState provides glassState,
        LocalChromeScrollCollapse provides collapseState,
    ) {
        Row(Modifier.fillMaxSize()) {
            if (useRail && isTopLevel) KazeNavRail(selected, ::goTop)
            Box(Modifier.weight(1f).nestedScroll(scrollCollapseConnection)) {
                Box(
                    Modifier
                        .fillMaxSize()
                        .kazeGlassRoot(glassState, active = { isTopLevel && !keyboardVisible }),
                ) {
                    SharedTransitionLayout {
                        CompositionLocalProvider(LocalSharedTransitionScope provides this) {
                            NavHost(
                                navController = nav,
                                startDestination = if (startOnboarding) OnboardingRoute else HomeRoute,
                                enterTransition = {
                                    if (initialState.isTopLevelDestination() && targetState.isTopLevelDestination()) {
                                        KazeMotion.topLevelEnter(reduced)
                                    } else {
                                        KazeMotion.enter(motion, reduced).invoke(this)
                                    }
                                },
                                exitTransition = {
                                    if (initialState.isTopLevelDestination() && targetState.isTopLevelDestination()) {
                                        KazeMotion.topLevelExit(reduced)
                                    } else {
                                        KazeMotion.exit(motion, reduced).invoke(this)
                                    }
                                },
                                popEnterTransition = {
                                    if (initialState.isTopLevelDestination() && targetState.isTopLevelDestination()) {
                                        KazeMotion.topLevelEnter(reduced)
                                    } else {
                                        KazeMotion.popEnter(motion, reduced).invoke(this)
                                    }
                                },
                                popExitTransition = {
                                    if (initialState.isTopLevelDestination() && targetState.isTopLevelDestination()) {
                                        KazeMotion.topLevelExit(reduced)
                                    } else {
                                        KazeMotion.popExit(motion, reduced).invoke(this)
                                    }
                                },
                            ) {
                                screen<OnboardingRoute> {
                                    OnboardingScreen(onDone = { nav.navigate(HomeRoute) { popUpTo(OnboardingRoute) { inclusive = true } } })
                                }
                                screen<HomeRoute> {
                                    HomeScreen(
                                        onOpenAnime = openAnime,
                                        onSearch = { nav.navigate(SearchRoute()) },
                                        onNotifications = { nav.navigate(NotificationsRoute) },
                                        onSeasonal = { nav.navigate(SeasonalRoute()) },
                                        onSeeAll = { genre -> nav.navigate(SearchRoute(genre = genre)) },
                                        friendsSection = { social.HomeFriendsRail(openId) { nav.navigate(FriendsRoute) } },
                                        hideBrandMark = homeMarkHidden,
                                        onBrandPositioned = homeMarkPositioned,
                                        avatarUrl = profileId.avatarUrl,
                                        displayName = profileId.displayName,
                                        pendingAlerts = pendingAlerts,
                                        onOpenProfileMenu = { showQuickProfile = true },
                                    )
                                }
                                screen<DiscoverRoute> {
                                    DiscoverScreen(
                                        columns = (columns / 1.5).toInt().coerceAtLeast(2),
                                        onSearch = { nav.navigate(SearchRoute()) },
                                        onGenre = { nav.navigate(SearchRoute(genre = it)) },
                                        onMood = { nav.navigate(MoodRoute) },
                                        onRoulette = { nav.navigate(RouletteRoute) },
                                        onSeasonal = { nav.navigate(SeasonalRoute()) },
                                        onSimilarity = { nav.navigate(SimilarityRoute(LIBRARY_SEED_FALLBACK)) },
                                        onDna = { if (sessionSignedIn) nav.navigate(DnaRoute) else nav.navigate(LoginRoute) },
                                        avatarUrl = profileId.avatarUrl,
                                        displayName = profileId.displayName,
                                        pendingAlerts = pendingAlerts,
                                        onOpenProfileMenu = { showQuickProfile = true },
                                    )
                                }
                                screen<LibraryRoute>(deepLinks = listOf(navDeepLink<LibraryRoute>(basePath = "kaze://lists"))) { entry ->
                                    LibraryScreen(
                                        initialTab = entry.toRoute<LibraryRoute>().tab,
                                        signedIn = sessionSignedIn,
                                        onLogin = { nav.navigate(LoginRoute) },
                                        columns = columns, onOpen = openId,
                                        onOpenCollection = { nav.navigate(CollectionRoute(it)) }, onDna = { nav.navigate(DnaRoute) },
                                        onSync = { nav.navigate(ConnectedAccountsRoute) },
                                        onBrowse = { goTop(TopLevel.DISCOVER) },
                                        avatarUrl = profileId.avatarUrl,
                                        displayName = profileId.displayName,
                                        pendingAlerts = pendingAlerts,
                                        onOpenProfileMenu = { showQuickProfile = true },
                                    )
                                }
                                screen<CommunityRoute> {
                                    CommunityScreen(
                                        onOpenAnime = openId,
                                        extraTabs = social.communityTabs(nav),
                                        avatarUrl = profileId.avatarUrl,
                                        displayName = profileId.displayName,
                                        pendingAlerts = pendingAlerts,
                                        onOpenProfileMenu = { showQuickProfile = true },
                                    )
                                }
                                screen<ProfileRoute> {
                                    ProfileScreen(
                                        identity = social.profileIdentity(),
                                        onSettings = { nav.navigate(SettingsRoute) },
                                        onEdit = { nav.navigate(EditProfileRoute) },
                                        onAchievements = { nav.navigate(AchievementsRoute) },
                                        onStats = { nav.navigate(ProfileStatsRoute) },
                                        onFriends = { nav.navigate(FriendsRoute) },
                                        onOpenAnime = openAnime,
                                        accountCard = { social.ProfileAccountCard(nav) },
                                    )
                                }

                                screen<AnimeRoute>(deepLinks = listOf(navDeepLink<AnimeRoute>(basePath = "kaze://anime"))) {
                                    DetailScreen(
                                        onBack = { nav.popBackStack() },
                                        onOpenAnime = openAnime,
                                        onEpisodes = { nav.navigate(EpisodesRoute(it)) },
                                        onGenre = { nav.navigate(SearchRoute(genre = it)) },
                                        onTag = { nav.navigate(SearchRoute(tag = it)) },
                                        onReviews = { id, title -> nav.navigate(ReviewsRoute(id, title)) },
                                        onWriteReview = { id, title -> nav.navigate(WriteReviewRoute(id, title)) },
                                        onSimilarity = { nav.navigate(SimilarityRoute(it)) },
                                        onWatchTogether = { a -> nav.navigate(PartiesRoute(a.id, a.displayTitle, a.coverUrl)) },
                                        expanded = widthClass == WindowWidthSizeClass.Expanded,
                                    )
                                }
                                screen<EpisodesRoute> { EpisodesScreen(onBack = { nav.popBackStack() }) }
                                screen<SearchRoute> { SearchScreen(onBack = { nav.popBackStack() }, onOpenAnime = openAnime, columns = columns) }
                                screen<SeasonalRoute> { SeasonalScreen(onBack = { nav.popBackStack() }, onOpenAnime = openAnime, columns = columns) }
                                screen<MoodRoute> { MoodScreen(onBack = { nav.popBackStack() }, onOpenAnime = openAnime) }
                                screen<RouletteRoute> { RouletteScreen(onBack = { nav.popBackStack() }, onOpenAnime = openAnime) }
                                screen<SimilarityRoute> { SimilarityScreen(onBack = { nav.popBackStack() }, onOpenAnime = openAnime) }
                                screen<CollectionsRoute> { CollectionsScreen(onBack = { nav.popBackStack() }, onOpen = { nav.navigate(CollectionRoute(it)) }) }
                                screen<CollectionRoute> { CollectionDetailScreen(onBack = { nav.popBackStack() }, onOpenAnime = openId) }
                                screen<DnaRoute> { DnaScreen(onBack = { nav.popBackStack() }, onBrowse = { goTop(TopLevel.DISCOVER) }) }
                                screen<HistoryRoute> { HistoryScreen(onBack = { nav.popBackStack() }, onOpen = openId) }
                                screen<ReviewsRoute> { entry ->
                                    AniListReviewsScreen(entry.toRoute<ReviewsRoute>().title, onBack = { nav.popBackStack() }, onOpenAnime = openId)
                                }
                                screen<AchievementsRoute> { AchievementsScreen(onBack = { nav.popBackStack() }) }
                                screen<ProfileStatsRoute> { ProfileStatsScreen(onBack = { nav.popBackStack() }) }
                                screen<SettingsRoute> {
                                    SettingsScreen(
                                        onBack = { nav.popBackStack() },
                                        onAppearance = { nav.navigate(AppearanceRoute) },
                                        onPrivacy = if (social.hasAccountScreens) ({ nav.navigate(PrivacyRoute) }) else null,
                                        onConnected = if (social.hasAccountScreens) ({ nav.navigate(ConnectedAccountsRoute) }) else null,
                                        onAccount = if (social.hasAccountScreens) ({ nav.navigate(AccountRoute) }) else null,
                                    )
                                }
                                screen<AppearanceRoute> { AppearanceScreen(onBack = { nav.popBackStack() }) }
                                if (!social.hasAccountScreens) screen<EditProfileRoute> { EditLocalProfileScreen(onBack = { nav.popBackStack() }) }
                                with(social) { socialDestinations(nav, columns) }
                            }
                        }
                    }
                }
                social.GlobalEffects(nav)
                if (!useRail) {
                    Column(
                        modifier = Modifier.align(Alignment.BottomCenter),
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        if (isTopLevel && !keyboardVisible) {
                            KazeMiniPlayerBar(
                                signedIn = sessionSignedIn,
                                onOpenAnime = openId,
                            )
                        }
                        androidx.compose.animation.AnimatedVisibility(
                            visible = isTopLevel && !keyboardVisible,
                            enter = if (reduced || keyboardVisible) EnterTransition.None else
                                slideInVertically(tween(KazeMotion.Controls)) { it / 2 } + fadeIn(tween(KazeMotion.Controls)),
                            exit = if (reduced || keyboardVisible) ExitTransition.None else
                                slideOutVertically(tween(KazeMotion.Micro)) { it / 2 } + fadeOut(tween(KazeMotion.Micro)),
                        ) {
                            KazeBottomBar(
                                selected = selected.coerceAtLeast(0),
                                onSelect = ::goTop,
                                onExploreDoubleTap = { nav.navigate(SearchRoute()) },
                            )
                        }
                    }
                }
            }
        }
        if (showQuickProfile) {
            ProfileQuickSheet(
                identity = profileId,
                pendingAlerts = pendingAlerts,
                onDismiss = { showQuickProfile = false },
                onOpenProfile = { goTop(TopLevel.PROFILE) },
                onEditProfile = { nav.navigate(EditProfileRoute) },
                onSettings = { nav.navigate(SettingsRoute) },
                onNotifications = { nav.navigate(NotificationsRoute) },
                onAccountAction = {
                    if (profileId.isGuest) nav.navigate(LoginRoute)
                    else nav.navigate(ConnectedAccountsRoute)
                },
            )
        }
    }
}

private fun NavBackStackEntry.isTopLevelDestination(): Boolean =
    TopLevel.entries.any { t -> destination.hierarchy.any { it.hasRoute(t.route::class) } }

private val SCREEN_SLUGS = mapOf(
    "Home" to "inicio", "Discover" to "explorar", "Library" to "mis-listas", "Community" to "comunidad", "Profile" to "perfil",
    "Anime" to "anime", "Episodes" to "episodios", "Search" to "buscar", "Seasonal" to "temporada", "Settings" to "ajustes",
)

/** Similarity Explorer opened from Discover starts from Frieren (AniList id 154587) unless a title is chosen. */
const val LIBRARY_SEED_FALLBACK = 154587

/** composable<T> that also publishes its AnimatedVisibilityScope for shared-element transitions. */
inline fun <reified T : Any> NavGraphBuilder.screen(
    deepLinks: List<androidx.navigation.NavDeepLink> = emptyList(),
    noinline content: @Composable (androidx.navigation.NavBackStackEntry) -> Unit,
) {
    composable<T>(deepLinks = deepLinks) { entry ->
        // Las pantallas se graban dentro del RenderNode raíz de kazeGlassRoot. Una superficie
        // hija no puede volver a dibujar ese mismo RenderNode: al regresar de una ficha a una
        // pestaña se formaba una referencia circular que cerraba la app. El cristal exterior
        // (barra inferior, mini-reproductor y hoja rápida) mantiene el desenfoque en vivo.
        CompositionLocalProvider(
            LocalNavAnimatedScope provides this,
            LocalKazeGlassState provides null,
        ) { content(entry) }
    }
}
