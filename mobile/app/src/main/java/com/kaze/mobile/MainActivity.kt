package com.kaze.mobile

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ObjectAnimator
import android.content.Intent
import android.os.Bundle
import android.view.View
import android.view.animation.PathInterpolator
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.windowsizeclass.ExperimentalMaterial3WindowSizeClassApi
import androidx.compose.material3.windowsizeclass.calculateWindowSizeClass
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.toArgb
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.lifecycle.ViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewModelScope
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.kaze.mobile.core.datastore.UserPreferencesRepository
import com.kaze.mobile.core.datastore.UserPrefs
import com.kaze.mobile.core.designsystem.components.KazeLaunchGateState
import com.kaze.mobile.core.designsystem.components.KazeLaunchIntro
import com.kaze.mobile.core.designsystem.components.LocalKazeLaunchGate
import com.kaze.mobile.core.designsystem.theme.Kaze
import com.kaze.mobile.core.designsystem.theme.KazeBackdrop
import com.kaze.mobile.core.designsystem.theme.KazePalettes
import com.kaze.mobile.core.designsystem.theme.KazeTheme
import com.kaze.mobile.data.backend.AuthRepository
import com.kaze.mobile.data.backend.AuthState
import com.kaze.mobile.data.backend.PostgresSubscription
import com.kaze.mobile.data.backend.RealtimeClient
import com.kaze.mobile.data.backend.RealtimeEvent
import com.kaze.mobile.navigation.KazeAppShell
import com.kaze.mobile.navigation.HomeRoute
import com.kaze.mobile.navigation.SocialShell
import com.kaze.mobile.notifications.KazeRefreshWorker
import dagger.hilt.android.AndroidEntryPoint
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject
import androidx.activity.viewModels

@HiltViewModel
class AppViewModel @Inject constructor(prefs: UserPreferencesRepository) : ViewModel() {
    /** Null until DataStore has been read once — the splash stays up so the wrong theme never flashes. */
    val prefs: StateFlow<UserPrefs?> = prefs.prefs.stateIn(viewModelScope, SharingStarted.Eagerly, null)
}

@AndroidEntryPoint
class MainActivity : ComponentActivity() {

    private companion object {
        var activityWasCreated = false
    }

    private val appVm: AppViewModel by viewModels()
    private var launcherReturns by mutableStateOf(0)
    @Inject lateinit var social: SocialShell
    @Inject lateinit var deepLinks: DeepLinkRouter
    @Inject lateinit var auth: AuthRepository
    @Inject lateinit var realtime: RealtimeClient
    @Inject lateinit var analytics: com.kaze.mobile.core.analytics.KazeAnalytics
    @Inject lateinit var sessionCleaner: com.kaze.mobile.data.backend.SessionCleaner

    @OptIn(ExperimentalMaterial3WindowSizeClassApi::class)
    override fun onCreate(savedInstanceState: Bundle?) {
        val splash = installSplashScreen()
        super.onCreate(savedInstanceState)
        splash.setKeepOnScreenCondition { appVm.prefs.value == null }
        val fromLauncher = !activityWasCreated && savedInstanceState == null &&
            intent.action == Intent.ACTION_MAIN && intent.data == null
        activityWasCreated = true
        var systemSplashExited by mutableStateOf(!fromLauncher)
        if (fromLauncher) splash.setOnExitAnimationListener { provider ->
            val fade = ObjectAnimator.ofFloat(provider.view, View.ALPHA, 1f, 0f).apply {
                duration = 90L
                interpolator = PathInterpolator(0.4f, 0f, 1f, 1f)
                addListener(object : AnimatorListenerAdapter() {
                    override fun onAnimationEnd(animation: Animator) {
                        provider.remove()
                        systemSplashExited = true
                    }
                })
            }
            fade.start()
        }
        if (savedInstanceState == null) deepLinks.handleAuthCallback(intent)
        observeNotifications()
        // Al cerrar sesión o entrar con otra cuenta, los datos de la anterior no deben quedar.
        lifecycleScope.launch {
            auth.state.collectLatest { state ->
                when (state) {
                    is AuthState.SignedIn -> sessionCleaner.onSignedIn(state.user.id)
                    AuthState.SignedOut -> sessionCleaner.onSignedOut()
                    AuthState.NotConfigured -> {}
                }
            }
        }

        setContent {
            val prefs by appVm.prefs.collectAsStateWithLifecycle()
            val p = prefs ?: return@setContent
            val themeId = p.effectiveTheme(isSystemInDarkTheme())
            val palette = KazePalettes.of(themeId)
            DisposableEffect(themeId) {
                val bars = if (themeId.isDark) SystemBarStyle.dark(android.graphics.Color.TRANSPARENT)
                else SystemBarStyle.light(android.graphics.Color.TRANSPARENT, palette.text.toArgb())
                enableEdgeToEdge(statusBarStyle = bars, navigationBarStyle = bars)
                window.setBackgroundDrawable(android.graphics.drawable.ColorDrawable(palette.background.toArgb()))
                onDispose { }
            }
            KazeTheme(
                themeId = themeId,
                reducedMotion = p.reducedMotion,
                ambientEffects = p.ambientEffects,
                wallpaperAccent = p.wallpaperAccent,
                highContrast = p.highContrast,
                hapticsEnabled = p.hapticsEnabled,
            ) {
                val nav = rememberNavController()
                val session by auth.state.collectAsStateWithLifecycle()
                deepLinks.Bind(nav)
                val entry by nav.currentBackStackEntryAsState()
                val reduce = Kaze.reducedMotion
                var introPending by remember { mutableStateOf(fromLauncher && p.onboardingDone && !reduce) }
                val launchGate = remember { KazeLaunchGateState(plays = fromLauncher && p.onboardingDone && !reduce) }
                val atHome = entry?.destination?.hasRoute<HomeRoute>() ?: true
                val introVisible = introPending && atHome && !reduce
                var brandBounds by remember { mutableStateOf<Rect?>(null) }
                LaunchedEffect(launcherReturns) {
                    if (launcherReturns > 0 && p.onboardingDone && !atHome) {
                        if (!nav.popBackStack<HomeRoute>(inclusive = false)) {
                            nav.navigate(HomeRoute) { launchSingleTop = true }
                        }
                    }
                }
                LaunchedEffect(atHome, reduce) {
                    if (!atHome || reduce) {
                        introPending = false
                        launchGate.done = true
                    }
                }
                androidx.compose.runtime.CompositionLocalProvider(LocalKazeLaunchGate provides launchGate) {
                    Box(Modifier.fillMaxSize()) {
                        KazeBackdrop(Modifier.fillMaxSize())
                        KazeAppShell(
                            nav = nav,
                            widthClass = calculateWindowSizeClass(this@MainActivity).widthSizeClass,
                            startOnboarding = !p.onboardingDone,
                            signedIn = session is AuthState.SignedIn,
                            social = social,
                            analytics = analytics,
                            hideHomeBrandMark = introVisible,
                            onHomeBrandPositioned = if (introVisible) ({ brandBounds = it }) else null,
                        )
                        if (introVisible) KazeLaunchIntro(
                            canStart = { systemSplashExited },
                            brandPosition = { brandBounds },
                            onFinished = { introPending = false },
                            gateState = launchGate,
                        )
                        com.kaze.mobile.feature.update.UpdatePrompt(ready = !introVisible)
                    }
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (intent.action == Intent.ACTION_MAIN && intent.data == null) {
            launcherReturns++
            return
        }
        if (!deepLinks.handleAuthCallback(intent)) deepLinks.dispatch(intent)
    }

    override fun onStart() {
        super.onStart()
        KazeRefreshWorker.requestRefresh(this)
    }

    private fun observeNotifications() = lifecycleScope.launch {
        repeatOnLifecycle(Lifecycle.State.STARTED) {
            auth.state.collectLatest { state ->
                val user = (state as? AuthState.SignedIn)?.user?.id ?: return@collectLatest
                val channel = realtime.channel("android-notices:$user",
                    listOf(PostgresSubscription("INSERT", "notifications", "user_id=eq.$user")), presenceKey = null)
                KazeRefreshWorker.requestSocialRefresh(applicationContext)
                channel.connect()
                try {
                    channel.events.collect { event ->
                        if (event == RealtimeEvent.Joined || event is RealtimeEvent.PostgresChange) {
                            KazeRefreshWorker.requestSocialRefresh(applicationContext)
                        }
                    }
                } finally {
                    channel.close()
                }
            }
        }
    }
}
