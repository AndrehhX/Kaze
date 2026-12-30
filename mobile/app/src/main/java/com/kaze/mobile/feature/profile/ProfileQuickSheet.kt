package com.kaze.mobile.feature.profile

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Login
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Sync
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.kaze.mobile.R
import com.kaze.mobile.core.designsystem.components.AnimeImage
import com.kaze.mobile.core.designsystem.components.FrostedChromeSurface
import com.kaze.mobile.core.designsystem.haptics.KazeHapticCue
import com.kaze.mobile.core.designsystem.haptics.LocalKazeHaptics
import com.kaze.mobile.core.designsystem.motion.KazeSpringTokens
import com.kaze.mobile.core.designsystem.motion.pressScale
import com.kaze.mobile.core.designsystem.theme.Kaze

/**
 * Tarjeta flotante de acceso rápido al perfil (estilo popup de avatar en Mochy Music),
 * accesible desde Inicio, Explorar o Mis listas sin perder el contexto.
 */
@Composable
fun ProfileQuickSheet(
    identity: ProfileIdentity,
    pendingAlerts: Int,
    onDismiss: () -> Unit,
    onOpenProfile: () -> Unit,
    onEditProfile: () -> Unit,
    onSettings: () -> Unit,
    onNotifications: () -> Unit,
    onAccountAction: () -> Unit,
) {
    val c = Kaze.colors
    val reduced = Kaze.reducedMotion
    val haptics = LocalKazeHaptics.current
    val anim = remember { Animatable(if (reduced) 1f else 0f) }

    LaunchedEffect(Unit) {
        haptics.play(KazeHapticCue.SHEET_OPEN)
        if (!reduced) anim.animateTo(1f, KazeSpringTokens.Morph)
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Box(
            Modifier
                .fillMaxSize()
                .background(Color.Black.copy(alpha = 0.48f * anim.value))
                .clickable(remember { MutableInteractionSource() }, null, onClick = onDismiss)
                .windowInsetsPadding(WindowInsets.statusBars)
                .padding(top = 56.dp, end = 16.dp, start = 16.dp),
            contentAlignment = Alignment.TopEnd,
        ) {
            val shape = RoundedCornerShape(26.dp)
            Box(
                Modifier
                    .width(268.dp)
                    .graphicsLayer {
                        val p = anim.value
                        alpha = p.coerceIn(0f, 1f)
                        val s = 0.88f + 0.12f * p
                        scaleX = s
                        scaleY = s
                        transformOrigin = TransformOrigin(0.92f, 0f)
                    }
                    .shadow(24.dp, shape, ambientColor = Color.Black.copy(alpha = 0.6f))
                    .clip(shape)
                    .clickable(remember { MutableInteractionSource() }, null) {},
            ) {
                FrostedChromeSurface(
                    modifier = Modifier.matchParentSize(),
                    accentWash = c.primary.copy(alpha = 0.35f),
                    cornerRadiusDp = 26.dp,
                )
                Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Column(
                        Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(18.dp))
                            .background(c.surfaceHigh.copy(alpha = 0.65f))
                            .border(1.dp, c.outline, RoundedCornerShape(18.dp))
                            .clickable(role = Role.Button) {
                                haptics.play(KazeHapticCue.TAP)
                                onDismiss()
                                onOpenProfile()
                            }
                            .padding(vertical = 14.dp, horizontal = 12.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Box(
                            Modifier
                                .size(56.dp)
                                .clip(CircleShape)
                                .background(c.surface)
                                .border(2.dp, Brush.sweepGradient(listOf(c.secondary, c.primary, c.accent, c.secondary)), CircleShape)
                                .padding(3.dp)
                                .clip(CircleShape),
                            contentAlignment = Alignment.Center,
                        ) {
                            when {
                                !identity.avatarUrl.isNullOrBlank() -> AnimeImage(identity.avatarUrl, null, Modifier.fillMaxSize())
                                identity.isGuest -> Image(
                                    painterResource(R.drawable.kaze_chibi_intro), null,
                                    Modifier.fillMaxSize().graphicsLayer { scaleX = 1.15f; scaleY = 1.15f },
                                    contentScale = ContentScale.Crop,
                                )
                                else -> Text(identity.displayName.take(1).uppercase(), style = Kaze.type.title, color = c.text)
                            }
                        }
                        Text(identity.displayName, style = Kaze.type.title, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(
                            identity.username?.takeIf { it.isNotBlank() }?.let { "@$it" } ?: "Perfil de invitado",
                            style = Kaze.type.bodySmall,
                            color = c.textMuted,
                            maxLines = 1,
                        )
                        Box(
                            Modifier
                                .clip(RoundedCornerShape(50))
                                .background(c.primary.copy(alpha = 0.16f))
                                .padding(horizontal = 10.dp, vertical = 3.dp),
                        ) {
                            Text(
                                if (identity.isGuest) "Modo local" else "Cuenta KAZE",
                                style = Kaze.type.overline,
                                color = c.primary,
                            )
                        }
                    }

                    HorizontalDivider(color = c.outline)

                    QuickMenuRow(Icons.Filled.Person, "Ver mi perfil") { onDismiss(); onOpenProfile() }
                    QuickMenuRow(Icons.Filled.Edit, "Editar perfil") { onDismiss(); onEditProfile() }
                    QuickMenuRow(
                        Icons.Filled.Notifications,
                        "Notificaciones",
                        badge = pendingAlerts.takeIf { it > 0 }?.toString(),
                    ) { onDismiss(); onNotifications() }
                    QuickMenuRow(Icons.Filled.Settings, "Ajustes") { onDismiss(); onSettings() }
                    QuickMenuRow(
                        if (identity.isGuest) Icons.Filled.Login else Icons.Filled.Sync,
                        if (identity.isGuest) "Iniciar sesión" else "Cuentas y sincronización",
                    ) { onDismiss(); onAccountAction() }
                }
            }
        }
    }
}

@Composable
private fun QuickMenuRow(
    icon: ImageVector,
    label: String,
    badge: String? = null,
    onClick: () -> Unit,
) {
    val c = Kaze.colors
    val haptics = LocalKazeHaptics.current
    val interaction = remember { MutableInteractionSource() }
    Row(
        Modifier
            .fillMaxWidth()
            .pressScale(interaction, 0.97f)
            .clip(RoundedCornerShape(14.dp))
            .clickable(interaction, null, role = Role.Button) {
                haptics.play(KazeHapticCue.TAP)
                onClick()
            }
            .padding(horizontal = 10.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier.size(30.dp).clip(RoundedCornerShape(9.dp)).background(c.surfaceHigh),
            contentAlignment = Alignment.Center,
        ) {
            Icon(icon, null, tint = c.text, modifier = Modifier.size(17.dp))
        }
        Spacer(Modifier.width(12.dp))
        Text(label, style = Kaze.type.titleSmall, color = c.text, modifier = Modifier.weight(1f))
        if (badge != null) {
            Box(
                Modifier.clip(CircleShape).background(c.accent).padding(horizontal = 7.dp, vertical = 2.dp),
            ) {
                Text(badge, style = Kaze.type.overline, color = Color.White)
            }
        }
    }
}
