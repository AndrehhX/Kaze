package com.kaze.mobile.feature.social

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Block
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.DoneAll
import androidx.compose.material.icons.filled.Flag
import androidx.compose.material.icons.filled.Group
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.PersonAdd
import androidx.compose.material.icons.filled.PersonRemove
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil3.compose.AsyncImage
import com.kaze.mobile.core.common.KazeError
import com.kaze.mobile.core.designsystem.components.AnimeImage
import com.kaze.mobile.core.designsystem.components.EmptyState
import com.kaze.mobile.core.designsystem.components.ErrorState
import com.kaze.mobile.core.designsystem.components.KazeButton
import com.kaze.mobile.core.designsystem.components.KazeButtonKind
import com.kaze.mobile.core.designsystem.components.KazeCard
import com.kaze.mobile.core.designsystem.components.KazeChip
import com.kaze.mobile.core.designsystem.components.KazeIconButton
import com.kaze.mobile.core.designsystem.components.KazeMascot
import com.kaze.mobile.core.designsystem.components.MascotEmptyState
import com.kaze.mobile.core.designsystem.components.MascotPose
import com.kaze.mobile.core.designsystem.components.KazeSpinner
import com.kaze.mobile.core.designsystem.components.KazeTopBar
import com.kaze.mobile.core.designsystem.components.SectionHeader
import com.kaze.mobile.core.designsystem.components.SkeletonBlock
import com.kaze.mobile.core.designsystem.components.kazeAtmosphere
import com.kaze.mobile.core.designsystem.components.kazeGlass
import com.kaze.mobile.core.designsystem.haptics.KazeHapticCue
import com.kaze.mobile.core.designsystem.haptics.LocalKazeHaptics
import com.kaze.mobile.core.designsystem.motion.pressScale
import com.kaze.mobile.core.designsystem.theme.Kaze
import com.kaze.mobile.core.designsystem.theme.KazePalettes
import com.kaze.mobile.core.designsystem.theme.KazeThemeId
import com.kaze.mobile.data.backend.parseIsoMillis
import com.kaze.mobile.domain.model.AniListCatalog
import com.kaze.mobile.domain.social.Activity
import com.kaze.mobile.domain.social.Profile
import com.kaze.mobile.domain.sync.ConflictChoice
import com.kaze.mobile.domain.sync.SyncConflict
import com.kaze.mobile.domain.sync.SyncPlan
import com.kaze.mobile.feature.auth.AuthField
import com.kaze.mobile.feature.auth.BackendNotConfiguredCard
import com.kaze.mobile.feature.library.Field
import com.kaze.mobile.feature.settings.ToggleRow
import com.kaze.mobile.notifications.NotificationAccessCard
import java.text.DateFormat
import java.util.Date

@Composable
fun Avatar(p: Profile?, size: Int = 44) {
    val c = Kaze.colors
    val theme = p?.profileTheme?.let { KazeThemeId.fromKey(it) }?.let { KazePalettes.of(it) } ?: c
    Box(Modifier.size(size.dp).clip(CircleShape).background(Brush.linearGradient(listOf(theme.primary, theme.accent))), contentAlignment = Alignment.Center) {
        if (p?.avatarUrl != null) AnimeImage(p.avatarUrl, null, Modifier.fillMaxSize())
        else Text((p?.name ?: "?").take(1).uppercase(), style = Kaze.type.title, color = c.onPrimary)
    }
}

@Composable
fun PersonRow(p: Profile, onClick: () -> Unit, trailing: @Composable () -> Unit = {}) {
    Row(Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = "Open ${p.name}'s profile", onClick = onClick).padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Avatar(p)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(p.name, style = Kaze.type.titleSmall, color = Kaze.colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text("@${p.username}", style = Kaze.type.bodySmall, color = Kaze.colors.textMuted)
        }
        trailing()
    }
}

fun relativeTime(iso: String?): String {
    val ms = parseIsoMillis(iso)
    if (ms == 0L) return ""
    val diff = (System.currentTimeMillis() - ms) / 1000
    return when {
        diff < 60 -> "ahora mismo"
        diff < 3600 -> "hace ${diff / 60} min"
        diff < 86_400 -> "hace ${diff / 3600} h"
        diff < 7 * 86_400 -> "hace ${diff / 86_400} d"
        else -> DateFormat.getDateInstance(DateFormat.MEDIUM).format(Date(ms))
    }
}

fun describeActivity(a: Activity): String = when (a.type) {
    "added" -> "agregó ${a.animeTitle} a su lista"
    "completed" -> "completó ${a.animeTitle}"
    "progress" -> "vio ${a.detail ?: "un episodio"} de ${a.animeTitle}"
    "rated" -> "calificó ${a.animeTitle} ${a.detail ?: ""}"
    "review_posted" -> "reseñó ${a.animeTitle}"
    "party_hosted" -> "inició una sala compartida para ${a.animeTitle}"
    "favorited" -> "marcó como favorito ${a.animeTitle}"
    else -> a.animeTitle ?: a.type
}

@Composable
private fun SignedOutNotice(onLogin: () -> Unit, configured: Boolean) {
    Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (!configured) BackendNotConfiguredCard()
        else EmptyState("Inicia sesión para usar amigos", "Amigos, solicitudes y actividad se guardan en tu cuenta KAZE.", icon = Icons.Filled.Group, action = "Iniciar sesión", onAction = onLogin)
    }
}

// =========================================================== Friends

@Composable
fun FriendsScreen(onBack: () -> Unit, onOpenUser: (String) -> Unit, onRequests: () -> Unit, onLogin: () -> Unit, signedIn: Boolean, configured: Boolean, vm: FriendsViewModel = hiltViewModel()) {
    val friends by vm.friends.collectAsStateWithLifecycle()
    val incoming by vm.incoming.collectAsStateWithLifecycle()
    val search by vm.search.collectAsStateWithLifecycle()
    var query by rememberSaveable { mutableStateOf("") }
    var confirm by remember { mutableStateOf<Pair<String, Profile>?>(null) }
    val snackbar = remember { SnackbarHostState() }
    LaunchedEffect(Unit) { vm.messages.collect { snackbar.showSnackbar(it) } }
    LaunchedEffect(query) { kotlinx.coroutines.delay(350); if (signedIn) vm.search(query) }
    val c = Kaze.colors
    Box(Modifier.fillMaxSize()) {
        LazyColumn(contentPadding = PaddingValues(bottom = 120.dp)) {
            item { KazeTopBar("Amigos", onBack, actions = { KazeIconButton(Icons.Filled.PersonAdd, "Solicitudes de amistad (${incoming.data?.size ?: 0})", onRequests) }) }
            if (!signedIn) { item { SignedOutNotice(onLogin, configured) }; return@LazyColumn }
            item {
                Column(Modifier.padding(horizontal = 16.dp)) { AuthField("Busca personas por usuario", query, { query = it.take(24) }) }
            }
            if (query.length >= 2) {
                item { SectionHeader("Resultados de búsqueda") }
                if (search.loading) item { Box(Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) { KazeSpinner() } }
                items(search.data.orEmpty(), key = { "s-${it.id}" }) { p ->
                    PersonRow(p, { onOpenUser(p.id) }) { KazeIconButton(Icons.Filled.PersonAdd, "Enviar solicitud de amistad a ${p.name}", { vm.send(p) }, tint = c.primary) }
                }
                if (!search.loading && search.data.orEmpty().isEmpty()) item { Text("Ningún usuario coincide con \"$query\".", style = Kaze.type.bodySmall, color = c.textMuted, modifier = Modifier.padding(horizontal = 20.dp)) }
            }
            (incoming.data?.size ?: 0).takeIf { it > 0 }?.let { n ->
                item { KazeCard(Modifier.fillMaxWidth().padding(16.dp), onClick = onRequests) { Text(if (n == 1) "1 solicitud de amistad pendiente →" else "$n solicitudes de amistad pendientes →", style = Kaze.type.title, color = c.primary) } }
            }
            item { SectionHeader("Tus amigos", subtitle = friends.data?.let { "${it.size} amigos" }) }
            when {
                friends.loading && friends.data == null -> item { Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) { KazeSpinner() } }
                friends.error != null -> item { ErrorState(friends.error!!.userMessage, onRetry = { vm.refresh() }, offline = friends.error is KazeError.Offline) }
                friends.data.orEmpty().isEmpty() -> item { EmptyState("Aún no tienes amigos", "Busca personas arriba y envía una solicitud.", icon = Icons.Filled.Group) }
                else -> items(friends.data.orEmpty(), key = { it.id }) { p ->
                    PersonRow(p, { onOpenUser(p.id) }) {
                        KazeIconButton(Icons.Filled.PersonRemove, "Quitar a ${p.name}", { confirm = "remove" to p }, tint = c.textMuted)
                        KazeIconButton(Icons.Filled.Block, "Bloquear a ${p.name}", { confirm = "block" to p }, tint = c.error)
                    }
                }
            }
        }
        SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter).padding(bottom = 96.dp))
    }
    confirm?.let { (action, p) ->
        AlertDialog(
            onDismissRequest = { confirm = null },
            title = { Text(if (action == "block") "¿Bloquear a ${p.name}?" else "¿Quitar a ${p.name}?") },
            text = { Text(if (action == "block") "No podrá ver tu perfil ni tus reseñas ni enviarte solicitudes. También se elimina la amistad." else "Puedes enviarle una nueva solicitud después.") },
            confirmButton = { TextButton({ if (action == "block") vm.block(p) else vm.remove(p); confirm = null }) { Text(if (action == "block") "Bloquear" else "Quitar", color = c.error) } },
            dismissButton = { TextButton({ confirm = null }) { Text("Cancelar") } },
            containerColor = c.surface,
        )
    }
}

@Composable
fun FriendRequestsScreen(onBack: () -> Unit, onOpenUser: (String) -> Unit, vm: FriendsViewModel = hiltViewModel()) {
    val incoming by vm.incoming.collectAsStateWithLifecycle()
    val outgoing by vm.outgoing.collectAsStateWithLifecycle()
    val blocked by vm.blocked.collectAsStateWithLifecycle()
    var tab by rememberSaveable { mutableIntStateOf(0) }
    val c = Kaze.colors
    Column(Modifier.fillMaxSize()) {
        KazeTopBar("Solicitudes de amistad", onBack)
        Row(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            KazeChip("Recibidas ${incoming.data?.size ?: 0}", selected = tab == 0, onClick = { tab = 0 })
            KazeChip("Enviadas ${outgoing.data?.size ?: 0}", selected = tab == 1, onClick = { tab = 1 })
            KazeChip("Bloqueadas", selected = tab == 2, onClick = { tab = 2 })
        }
        LazyColumn(contentPadding = PaddingValues(bottom = 120.dp)) {
            when (tab) {
                0 -> {
                    if (incoming.data.orEmpty().isEmpty() && !incoming.loading) item { EmptyState("Sin solicitudes", "Cuando alguien te agregue, aparecerá aquí.") }
                    items(incoming.data.orEmpty(), key = { it.id }) { r ->
                        r.sender?.let { p -> PersonRow(p, { onOpenUser(p.id) }) {
                            KazeIconButton(Icons.Filled.Check, "Aceptar a ${p.name}", { vm.accept(r) }, tint = c.success)
                            KazeIconButton(Icons.Filled.Close, "Rechazar a ${p.name}", { vm.reject(r) }, tint = c.error)
                        } }
                    }
                }
                1 -> {
                    if (outgoing.data.orEmpty().isEmpty() && !outgoing.loading) item { EmptyState("Nada pendiente", "Las solicitudes que envíes aparecen aquí hasta que respondan.") }
                    items(outgoing.data.orEmpty(), key = { it.id }) { r ->
                        r.receiver?.let { p -> PersonRow(p, { onOpenUser(p.id) }) { KazeButton("Cancelar", { vm.cancel(r) }, kind = KazeButtonKind.Ghost) } }
                    }
                }
                else -> {
                    if (blocked.data.orEmpty().isEmpty() && !blocked.loading) item { EmptyState("Nadie bloqueado", "Quienes bloquees no podrán ver tu perfil ni contactarte.") }
                    items(blocked.data.orEmpty(), key = { it.blockedId }) { b ->
                        b.blocked?.let { p -> PersonRow(p, {}) { KazeButton("Desbloquear", { vm.unblock(p.id) }, kind = KazeButtonKind.Ghost) } }
                    }
                }
            }
        }
    }
}

// =========================================================== Other user's profile

@Composable
fun UserProfileScreen(onBack: () -> Unit, onOpenAnime: (Int) -> Unit, onOpenUser: (String) -> Unit, vm: UserProfileViewModel = hiltViewModel()) {
    val profile by vm.profile.collectAsStateWithLifecycle()
    val rel by vm.relationship.collectAsStateWithLifecycle()
    val mutuals by vm.mutuals.collectAsStateWithLifecycle()
    val activity by vm.activity.collectAsStateWithLifecycle()
    var reporting by remember { mutableStateOf(false) }
    val snackbar = remember { SnackbarHostState() }
    LaunchedEffect(Unit) { vm.messages.collect { snackbar.showSnackbar(it) } }
    val c = Kaze.colors
    Box(Modifier.fillMaxSize()) {
        LazyColumn(contentPadding = PaddingValues(bottom = 120.dp)) {
            item { KazeTopBar(profile.data?.name ?: "Perfil", onBack, actions = { KazeIconButton(Icons.Filled.Flag, "Reportar perfil", { reporting = true }) }) }
            val p = profile.data
            if (p == null) {
                item { if (profile.error != null) ErrorState(profile.error!!.userMessage) else Box(Modifier.fillMaxWidth().padding(40.dp), contentAlignment = Alignment.Center) { KazeSpinner() } }
                return@LazyColumn
            }
            item(key = "identity") {
                val profileTheme = p.profileTheme?.let(com.kaze.mobile.core.designsystem.theme.KazeThemeId::fromKey)
                val tint = profileTheme?.let { com.kaze.mobile.core.designsystem.theme.KazePalettes.of(it).primary } ?: c.primary
                com.kaze.mobile.feature.profile.EditorialProfileHero(
                    id = com.kaze.mobile.feature.profile.ProfileIdentity(p.name, p.username, p.bio, p.avatarUrl, p.bannerUrl, profileTheme, false),
                    art = p.bannerUrl,
                    tint = tint,
                )
            }
            item(key = "relationship") {
                Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        p.favoriteGenres.take(6).forEach { KazeChip(com.kaze.mobile.domain.model.genreLabel(it)) }
                    }
                    val r = rel.data
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        when {
                            r == null -> Unit
                            r.blockedByMe -> KazeButton("Desbloquear", vm::unblock, kind = KazeButtonKind.Secondary)
                            r.isFriend -> { KazeButton("Amigos ✓", {}, kind = KazeButtonKind.Secondary, enabled = false); KazeButton("Quitar", vm::removeFriend, kind = KazeButtonKind.Ghost) }
                            r.incoming != null -> KazeButton("Aceptar solicitud", { vm.accept(r.incoming) })
                            r.outgoing != null -> KazeButton("Cancelar solicitud", { vm.cancel(r.outgoing) }, kind = KazeButtonKind.Secondary)
                            else -> KazeButton("Agregar amigo", vm::addFriend, icon = Icons.Filled.PersonAdd)
                        }
                        if (r != null && !r.blockedByMe) KazeButton("Bloquear", vm::block, icon = Icons.Filled.Block, kind = KazeButtonKind.Ghost)
                    }
                }
            }
            if (mutuals.data.orEmpty().isNotEmpty()) {
                item { SectionHeader("Amigos en común", subtitle = "${mutuals.data!!.size} en común") }
                items(mutuals.data.orEmpty(), key = { "m-${it.id}" }) { m -> PersonRow(m, { onOpenUser(m.id) }) }
            }
            item { SectionHeader("Actividad reciente") }
            val acts = activity.data.orEmpty()
            if (acts.isEmpty()) item {
                Text(if (p.isPrivate || !p.showActivity) "${p.name} mantiene su actividad privada." else "Nada que mostrar todavía — la actividad solo es visible para amigos.", style = Kaze.type.bodySmall, color = c.textMuted, modifier = Modifier.padding(horizontal = 20.dp))
            }
            items(acts, key = { it.id }) { a -> ActivityRow(a, onOpenAnime) }
        }
        SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter).padding(bottom = 96.dp))
    }
    if (reporting) ReportDialog("Reportar perfil", onSend = { vm.report(it); reporting = false }, onDismiss = { reporting = false })
}

@Composable
fun ActivityRow(a: Activity, onOpenAnime: (Int) -> Unit, showUser: Boolean = false) {
    val c = Kaze.colors
    val haptics = LocalKazeHaptics.current
    val interaction = remember { MutableInteractionSource() }
    Row(
        Modifier
            .fillMaxWidth()
            .then(if (a.animeId != null) Modifier.pressScale(interaction, 0.98f) else Modifier)
            .clickable(interaction, null, enabled = a.animeId != null, role = Role.Button) {
                haptics.play(KazeHapticCue.TAP)
                a.animeId?.let(onOpenAnime)
            }
            .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (showUser) { Avatar(a.user, 36); Spacer(Modifier.width(10.dp)) }
        Column(Modifier.weight(1f)) {
            Text((if (showUser) (a.user?.name ?: "Un amigo") + " " else "") + describeActivity(a), style = Kaze.type.body, color = c.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(relativeTime(a.createdAt), style = Kaze.type.bodySmall, color = c.textMuted)
        }
        a.animeCover?.let { Box(Modifier.size(40.dp, 56.dp).clip(Kaze.style.posterShape)) { AnimeImage(it, null, Modifier.fillMaxSize()) } }
    }
}

@Composable
fun ReportDialog(title: String, onSend: (String) -> Unit, onDismiss: () -> Unit) {
    var reason by remember { mutableStateOf("") }
    val c = Kaze.colors
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf("Spam", "Acoso", "Spoilers sin marcar", "Discurso de odio", "Inapropiado").forEach { r -> KazeChip(r, selected = reason == r, onClick = { reason = r }) }
                }
                Field("Detalles (opcional)", reason, { reason = it.take(500) }, singleLine = false)
            }
        },
        confirmButton = { TextButton({ onSend(reason) }, enabled = reason.length >= 3) { Text("Enviar reporte", color = c.error) } },
        dismissButton = { TextButton(onDismiss) { Text("Cancelar") } },
        containerColor = c.surface,
    )
}

// =========================================================== Notifications

@Composable
fun NotificationsScreen(onBack: () -> Unit, onOpen: (String) -> Unit, signedIn: Boolean, onLogin: () -> Unit, configured: Boolean, vm: NotificationsViewModel = hiltViewModel()) {
    val items by vm.items.collectAsStateWithLifecycle()
    val c = Kaze.colors
    val haptics = LocalKazeHaptics.current
    var filter by rememberSaveable { mutableIntStateOf(0) }
    val filtered = remember(items.data, filter) {
        val list = items.data.orEmpty()
        when (filter) {
            1 -> list.filter { it.readAt == null }
            2 -> list.filter { !it.isPartyInvitation }
            3 -> list.filter { it.isPartyInvitation }
            else -> list
        }
    }
    Column(Modifier.fillMaxSize().kazeAtmosphere(c.secondary)) {
        KazeTopBar("Notificaciones", onBack, actions = {
            if (signedIn && items.data.orEmpty().any { it.readAt == null }) {
                KazeIconButton(Icons.Filled.DoneAll, "Marcar todo como leído", {
                    haptics.play(KazeHapticCue.CONFIRM)
                    vm.markRead(null)
                })
            }
        })
        NotificationAccessCard(Modifier.padding(horizontal = 16.dp, vertical = 6.dp))
        if (!signedIn) {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                if (!configured) Box(Modifier.padding(16.dp)) { BackendNotConfiguredCard() }
                MascotEmptyState("Tu bandeja de KAZE", "Inicia sesión para recibir avisos de episodios, respuestas e invitaciones a salas.",
                    action = "Iniciar sesión".takeIf { configured }, onAction = onLogin, pose = MascotPose.Phone)
            }
            return@Column
        }
        val unreadCount = items.data.orEmpty().count { it.readAt == null }
        FlowRow(
            Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            listOf(
                "Todas",
                if (unreadCount > 0) "No leídas $unreadCount" else "No leídas",
                "Social",
                "Salas",
            ).forEachIndexed { idx, label ->
                KazeChip(label, selected = filter == idx, onClick = {
                    haptics.play(KazeHapticCue.TICK)
                    filter = idx
                })
            }
        }
        PullToRefreshBox(isRefreshing = items.loading && items.data != null, onRefresh = { vm.refresh() }, modifier = Modifier.fillMaxSize()) {
            LazyColumn(contentPadding = PaddingValues(bottom = 120.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (items.loading && items.data == null) items(3) {
                    SkeletonBlock(Modifier.fillMaxWidth().padding(horizontal = 16.dp).height(76.dp))
                }
                items.error?.let { error -> item { ErrorState(error.userMessage, onRetry = { vm.refresh() }) } }
                if (!items.loading && items.error == null && filtered.isEmpty()) item {
                    MascotEmptyState(
                        if (filter == 0) "Estás al día" else "Sin avisos aquí",
                        if (filter == 0) "Aquí verás solicitudes, respuestas e invitaciones a salas." else "No hay notificaciones que coincidan con este filtro.",
                        pose = MascotPose.Phone,
                    )
                }
                items(filtered, key = { it.id }) { n ->
                    val rowInteraction = remember { MutableInteractionSource() }
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp)
                            .pressScale(rowInteraction, 0.98f)
                            .kazeGlass(Kaze.style.cardShape, if (n.readAt == null) c.accent else c.secondary)
                            .clickable(rowInteraction, null, role = Role.Button) {
                                haptics.play(KazeHapticCue.TAP)
                                vm.markRead(n)
                                n.destination?.let(onOpen)
                            }
                            .padding(horizontal = 16.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        val avatar = n.actor?.avatarUrl?.takeIf { it.isNotBlank() }
                        if (avatar == null) {
                            KazeMascot(size = 44.dp, pose = MascotPose.Phone)
                        } else {
                            val fallback = androidx.compose.ui.res.painterResource(MascotPose.Phone.drawable)
                            AsyncImage(avatar, null, Modifier.size(44.dp).clip(CircleShape),
                                placeholder = fallback, error = fallback, contentScale = androidx.compose.ui.layout.ContentScale.Crop)
                        }
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Text(n.title, style = Kaze.type.body, color = c.text)
                            if (n.body.isNotBlank()) Text(n.body, style = Kaze.type.bodySmall, color = c.textMuted, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            Text(relativeTime(n.createdAt), style = Kaze.type.overline, color = c.textMuted)
                        }
                        if (n.readAt == null) Box(Modifier.size(10.dp).clip(CircleShape).background(c.accent))
                    }
                }
            }
        }
    }
}

// =========================================================== Edit (remote) profile & privacy

@Composable
fun EditProfileScreen(onBack: () -> Unit, vm: EditProfileViewModel = hiltViewModel()) {
    val profile by vm.profile.collectAsStateWithLifecycle()
    val state by vm.state.collectAsStateWithLifecycle()
    val haptics = LocalKazeHaptics.current
    val p = profile.data
    if (state.done) { LaunchedEffect(Unit) { haptics.play(KazeHapticCue.CONFIRM); onBack() } }
    Column(Modifier.fillMaxSize().kazeAtmosphere(Kaze.colors.primary, focus = 0.85f).verticalScroll(rememberScrollState())) {
        KazeTopBar("Editar perfil", onBack, subtitle = "Visible para otros usuarios de KAZE")
        if (p == null) { if (profile.error != null) ErrorState(profile.error!!.userMessage) else Box(Modifier.fillMaxWidth().padding(40.dp), contentAlignment = Alignment.Center) { KazeSpinner() }; return@Column }
        var name by rememberSaveable { mutableStateOf(p.displayName) }
        var username by rememberSaveable { mutableStateOf(p.username) }
        var bio by rememberSaveable { mutableStateOf(p.bio) }
        var avatar by rememberSaveable { mutableStateOf(p.avatarUrl.orEmpty()) }
        var banner by rememberSaveable { mutableStateOf(p.bannerUrl.orEmpty()) }
        var theme by rememberSaveable { mutableStateOf(p.profileTheme?.let { KazeThemeId.fromKey(it).name }) }
        var genres by rememberSaveable { mutableStateOf(p.favoriteGenres.toSet()) }
        var previewFlipped by remember { mutableStateOf(false) }
        val c = Kaze.colors
        val previewTheme = theme?.let(KazeThemeId::fromKey)
        val previewTint = previewTheme?.let { KazePalettes.of(it).primary } ?: c.primary
        val previewId = com.kaze.mobile.feature.profile.ProfileIdentity(
            displayName = name.ifBlank { "Tu nombre" },
            username = username.ifBlank { null },
            bio = bio,
            avatarUrl = avatar.takeIf { it.startsWith("https://") },
            bannerUrl = banner.takeIf { it.startsWith("https://") },
            theme = previewTheme,
            isGuest = false,
        )
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("Vista previa en vivo · toca para voltear", style = Kaze.type.overline, color = c.textMuted)
            com.kaze.mobile.feature.profile.KazeIdentityCard(
                id = previewId,
                art = previewId.bannerUrl,
                tint = previewTint,
                dna = null,
                library = null,
                flipped = previewFlipped,
                onToggleFlip = {
                    haptics.play(KazeHapticCue.CONFIRM)
                    previewFlipped = !previewFlipped
                },
            )
            Field("Nombre visible", name, { name = it.take(40) })
            Field("Usuario", username, { username = it.filter { ch -> ch.isLetterOrDigit() || ch == '_' || ch == '.' }.take(24) })
            Field("Biografía (${bio.length}/300)", bio, { bio = it.take(300) }, singleLine = false)
            Field("URL de imagen de avatar (https)", avatar, { avatar = it.take(500) })
            Field("URL de imagen de banner (https)", banner, { banner = it.take(500) })
            Text("Color de tu perfil", style = Kaze.type.title, color = c.text)
            Text("Solo cambia cómo ven tu perfil. El tema de la app está en Ajustes → Apariencia.", style = Kaze.type.bodySmall, color = c.textMuted)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                KazeChip("Ninguno", selected = theme == null, onClick = { haptics.play(KazeHapticCue.TICK); theme = null })
                KazeThemeId.entries.forEach { t -> KazeChip(t.label, selected = theme == t.name, onClick = { haptics.play(KazeHapticCue.TICK); theme = t.name }) }
            }
            Text("Géneros favoritos", style = Kaze.type.title, color = c.text)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                AniListCatalog.genres.forEach { g -> KazeChip(com.kaze.mobile.domain.model.genreLabel(g), selected = g in genres, onClick = { haptics.play(KazeHapticCue.TICK); genres = if (g in genres) genres - g else genres + g }) }
            }
            state.error?.let { Text(it, color = c.error, style = Kaze.type.bodySmall) }
            KazeButton("Guardar perfil", { vm.save(name, username, bio, avatar, banner, theme, genres.toList()) }, loading = state.busy, modifier = Modifier.fillMaxWidth())
        }
    }
}

@Composable
fun PrivacyScreen(onBack: () -> Unit, signedIn: Boolean, vm: EditProfileViewModel = hiltViewModel()) {
    val profile by vm.profile.collectAsStateWithLifecycle()
    val state by vm.state.collectAsStateWithLifecycle()
    val c = Kaze.colors
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        KazeTopBar("Privacidad", onBack)
        Text(
            "Tu biblioteca, historial y ADN en este dispositivo nunca salen del teléfono salvo que los sincronices. Estos ajustes controlan qué pueden ver otros usuarios de KAZE; la base de datos lo impone con seguridad por filas (RLS).",
            style = Kaze.type.bodySmall, color = c.textMuted, modifier = Modifier.padding(horizontal = 20.dp),
        )
        val p = profile.data
        if (!signedIn) { Text("Inicia sesión para gestionar la visibilidad de tu perfil.", style = Kaze.type.body, color = c.text, modifier = Modifier.padding(20.dp)); return@Column }
        if (p == null) { Box(Modifier.fillMaxWidth().padding(40.dp), contentAlignment = Alignment.Center) { KazeSpinner() }; return@Column }
        ToggleRow("Perfil privado", "Solo tus amigos pueden ver tu biblioteca y colecciones", p.isPrivate, { vm.savePrivacy(it, p.showActivity, p.showOnline) })
        ToggleRow("Compartir actividad con amigos", "Episodios completados, calificaciones y reseñas en su feed", p.showActivity, { vm.savePrivacy(p.isPrivate, it, p.showOnline) })
        ToggleRow("Mostrar cuándo estoy en línea", "Tus amigos ven tu presencia en las salas", p.showOnline, { vm.savePrivacy(p.isPrivate, p.showActivity, it) })
        state.info?.let { Text(it, color = c.success, style = Kaze.type.bodySmall, modifier = Modifier.padding(20.dp)) }
        state.error?.let { Text(it, color = c.error, style = Kaze.type.bodySmall, modifier = Modifier.padding(20.dp)) }
    }
}

// =========================================================== Connected accounts & sync

@Composable
fun ConnectedAccountsScreen(onBack: () -> Unit, vm: ConnectedAccountsViewModel = hiltViewModel()) {
    val account by vm.account.collectAsStateWithLifecycle()
    val preview by vm.preview.collectAsStateWithLifecycle()
    val cloud by vm.cloudPreview.collectAsStateWithLifecycle()
    val choices by vm.choices.collectAsStateWithLifecycle()
    val result by vm.result.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val auth by vm.authState.collectAsStateWithLifecycle()
    val webAccounts by vm.webAccounts.collectAsStateWithLifecycle()
    val context: Context = LocalContext.current
    val snackbar = remember { SnackbarHostState() }
    LaunchedEffect(Unit) { vm.events.collect { snackbar.showSnackbar(it) } }
    LaunchedEffect(Unit) { vm.refreshWebAccounts() }
    val c = Kaze.colors
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
            KazeTopBar("Cuentas conectadas", onBack)
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                // Las MISMAS cuentas que vinculaste en la web: se leen de connected_accounts.
                KazeCard(Modifier.fillMaxWidth()) {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Cuentas de tu perfil Orunei", style = Kaze.type.title, color = c.text)
                        Text("Las que vinculaste en orunei.sbs → Ajustes → Integraciones.", style = Kaze.type.bodySmall, color = c.textMuted)
                        listOf("anilist" to "AniList", "discord" to "Discord").forEach { (key, label) ->
                            val acc = webAccounts?.firstOrNull { it.provider == key }
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Box(Modifier.size(28.dp).clip(CircleShape)) { AnimeImage(acc?.avatarUrl, null, Modifier.fillMaxSize()) }
                                Spacer(Modifier.width(8.dp))
                                Text(
                                    if (acc != null) "$label · ${acc.username ?: "vinculada"}" else "$label · sin vincular",
                                    style = Kaze.type.body,
                                    color = if (acc != null) c.text else c.textMuted,
                                    modifier = Modifier.weight(1f),
                                )
                            }
                        }
                        KazeButton("Abrir Integraciones en la web", {
                            runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://www.orunei.sbs/settings/integrations"))) }
                        }, kind = KazeButtonKind.Secondary)
                    }
                }
                KazeCard(Modifier.fillMaxWidth()) {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("AniList", style = Kaze.type.title, color = c.text)
                        when {
                            !vm.anilistConfigured -> Text("Configura ANILIST_CLIENT_ID en local.properties y registra kaze://anilist-callback como URL de redirección en tus ajustes de desarrollador de AniList (docs/BACKEND.md).", style = Kaze.type.bodySmall, color = c.textMuted)
                            account == null -> {
                                Text("Importa tus listas y favoritos de AniList y sincroniza tu progreso. El inicio de sesión ocurre en anilist.co en tu navegador; KAZE nunca ve tu contraseña.", style = Kaze.type.bodySmall, color = c.textMuted)
                                KazeButton("Conectar AniList", { vm.connect(context) })
                            }
                            else -> {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Box(Modifier.size(40.dp).clip(CircleShape)) { AnimeImage(account!!.avatar, null, Modifier.fillMaxSize()) }
                                    Spacer(Modifier.width(10.dp))
                                    Text("Conectado como ${account!!.name}", style = Kaze.type.body, color = c.text, modifier = Modifier.weight(1f))
                                }
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    KazeButton("Vista previa", vm::loadPreview, loading = preview?.loading == true)
                                    KazeButton("Desconectar", vm::disconnect, kind = KazeButtonKind.Ghost)
                                }
                            }
                        }
                    }
                }
                preview?.let { pv ->
                    pv.error?.let { Text(it.userMessage, color = c.error, style = Kaze.type.bodySmall) }
                    pv.data?.let { data ->
                        SyncPlanCard(data.plan, choices, vm::choose)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            KazeButton("Solo importar", { vm.apply(push = false) }, kind = KazeButtonKind.Secondary, loading = busy)
                            KazeButton("Importar y enviar cambios", { vm.apply(push = true) }, loading = busy, modifier = Modifier.weight(1f))
                        }
                    }
                }
                KazeCard(Modifier.fillMaxWidth()) {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Biblioteca en la nube de KAZE", style = Kaze.type.title, color = c.text)
                        if (auth !is com.kaze.mobile.data.backend.AuthState.SignedIn) Text("Inicia sesión para sincronizar tu biblioteca en la nube y compartirla con la versión web.", style = Kaze.type.bodySmall, color = c.textMuted)
                        else {
                            Text("Sincronización en dos sentidos con tu cuenta. Los cambios en conflicto se te muestran primero.", style = Kaze.type.bodySmall, color = c.textMuted)
                            KazeButton("Vista previa en la nube", vm::loadCloudPreview, loading = cloud?.loading == true)
                        }
                    }
                }
                cloud?.let { cp ->
                    cp.error?.let { Text(it.userMessage, color = c.error, style = Kaze.type.bodySmall) }
                    cp.data?.let { plan ->
                        SyncPlanCard(plan, choices, vm::choose)
                        KazeButton("Aplicar sincronización", vm::applyCloud, loading = busy, modifier = Modifier.fillMaxWidth())
                    }
                }
                result?.let { Text(it, style = Kaze.type.body, color = c.success) }
            }
        }
        SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter).padding(bottom = 32.dp))
    }
}

@Composable
private fun SyncPlanCard(plan: SyncPlan, choices: Map<Int, ConflictChoice>, onChoose: (Int, ConflictChoice) -> Unit) {
    val c = Kaze.colors
    KazeCard(Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Vista previa de sincronización", style = Kaze.type.title, color = c.text)
            Text("• ${plan.pull.size} por importar  • ${plan.push.size} por enviar  • ${plan.alreadyInSync.size} ya coinciden  • ${plan.conflicts.size} conflictos", style = Kaze.type.bodySmall, color = c.text)
            if (plan.conflicts.isNotEmpty()) {
                Text("Ambos lados cambiaron esto. Elige qué versión conservar — lo no resuelto no se toca.", style = Kaze.type.bodySmall, color = c.warning)
                plan.conflicts.forEach { cf -> ConflictRow(cf, choices[cf.local.animeId], onChoose) }
            }
        }
    }
}

@Composable
private fun ConflictRow(cf: SyncConflict, choice: ConflictChoice?, onChoose: (Int, ConflictChoice) -> Unit) {
    val c = Kaze.colors
    Column(Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
        Text(cf.local.title, style = Kaze.type.titleSmall, color = c.text)
        cf.differences.forEach { Text(it, style = Kaze.type.bodySmall, color = c.textMuted) }
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            KazeChip("Conservar este dispositivo", selected = choice == ConflictChoice.KEEP_LOCAL, onClick = { onChoose(cf.local.animeId, ConflictChoice.KEEP_LOCAL) })
            KazeChip("Usar la nube", selected = choice == ConflictChoice.USE_REMOTE, onClick = { onChoose(cf.local.animeId, ConflictChoice.USE_REMOTE) })
        }
    }
    Spacer(Modifier.height(2.dp))
}

