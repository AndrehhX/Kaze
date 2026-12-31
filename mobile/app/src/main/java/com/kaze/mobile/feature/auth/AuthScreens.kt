package com.kaze.mobile.feature.auth

import android.app.Activity
import android.content.Intent
import android.net.Uri
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialException
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.android.libraries.identity.googleid.GoogleIdTokenParsingException
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.kaze.mobile.R
import com.kaze.mobile.core.common.Outcome
import com.kaze.mobile.core.common.outcomeOf
import com.kaze.mobile.core.designsystem.components.KazeButton
import com.kaze.mobile.core.designsystem.components.KazeButtonKind
import com.kaze.mobile.core.designsystem.components.KazeCard
import com.kaze.mobile.core.designsystem.components.KazeIconButton
import com.kaze.mobile.core.designsystem.components.KazeTopBar
import com.kaze.mobile.core.designsystem.components.kazeAmbientLight
import com.kaze.mobile.core.designsystem.components.kazeAtmosphere
import com.kaze.mobile.core.designsystem.motion.staggeredReveal
import com.kaze.mobile.core.designsystem.theme.Kaze
import com.kaze.mobile.data.backend.AuthRepository
import com.kaze.mobile.data.backend.AuthState
import com.kaze.mobile.data.backend.SocialRepository
import com.kaze.mobile.domain.social.PasswordRules
import com.kaze.mobile.domain.social.UsernameRules
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

data class FormState(val busy: Boolean = false, val error: String? = null, val info: String? = null, val done: Boolean = false)

/**
 * Client ID web de Google: es la audiencia que Supabase verifica del ID Token.
 * Este ID ("KAZE Web nativo") vive en el MISMO proyecto de Google Cloud que el
 * cliente Android "KAZE Android" (paquete com.kaze.mobile + SHA-1), requisito de
 * Credential Manager. Supabase lo tiene en Authentication -> Providers -> Google -> Client IDs.
 */
const val GOOGLE_SERVER_CLIENT_ID = "246804411974-ghek9rbiih623a3km6gtm59nt5pb2cl1.apps.googleusercontent.com"

@HiltViewModel
class AuthViewModel @Inject constructor(
    private val auth: AuthRepository,
    private val social: SocialRepository,
) : ViewModel() {
    val state = auth.state
    val isConfigured = auth.isConfigured
    private val _form = MutableStateFlow(FormState())
    val form = _form.asStateFlow()

    private fun run(block: suspend () -> Outcome<*>, onOk: (Any?) -> FormState) = viewModelScope.launch {
        _form.value = FormState(busy = true)
        _form.value = when (val r = block()) {
            is Outcome.Success -> onOk(r.value)
            is Outcome.Failure -> FormState(error = r.error.userMessage)
        }
    }

    fun signIn(email: String, password: String) = run({ auth.signIn(email, password) }) { FormState(done = true) }
    /** Login con Google: intenta Credential Manager nativo primero; si falla, usa el navegador. */
    fun googleSignIn(activity: Activity?, openBrowser: (String) -> Boolean) = viewModelScope.launch {
        _form.value = FormState(busy = true)
        // 1. Credential Manager nativo (ID Token de Google)
        if (activity != null) {
            try {
                val googleOption = GetGoogleIdOption.Builder()
                    .setServerClientId(GOOGLE_SERVER_CLIENT_ID)
                    .setFilterByAuthorizedAccounts(false)
                    .setAutoSelectEnabled(false)
                    .build()
                val request = GetCredentialRequest.Builder().addCredentialOption(googleOption).build()
                val response = CredentialManager.create(activity).getCredential(activity, request)
                val credential = response.credential
                if (credential is CustomCredential && credential.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
                    val idToken = GoogleIdTokenCredential.createFrom(credential.data).idToken
                    val result = outcomeOf { auth.googleSignInWithIdToken(idToken) }
                    when (result) {
                        is Outcome.Success -> { _form.value = FormState(done = true); return@launch }
                        is Outcome.Failure -> { _form.value = FormState(error = result.error.userMessage); return@launch }
                    }
                }
            } catch (e: GetCredentialException) {
                // Sin Google Play Services, cancelado o sin cuentas: se intenta el navegador.
            } catch (e: GoogleIdTokenParsingException) {
                // Respuesta inesperada de Google: se intenta el navegador.
            }
        }
        // 2. Fallback a navegador (flujo PKCE existente)
        _form.value = when (val result = auth.googleSignInUrl()) {
            is Outcome.Success -> if (openBrowser(result.value)) FormState()
                else FormState(error = "No se pudo abrir el navegador. Vuelve a intentar con Google.")
            is Outcome.Failure -> FormState(error = result.error.userMessage)
        }
    }
    fun register(email: String, password: String, username: String) = run({ auth.register(email, password, username) }) { signedIn ->
        if (signedIn == true) FormState(done = true)
        else FormState(info = "Revisa $email para confirmar tu correo. Abre el enlace en este teléfono para terminar.")
    }
    fun reset(email: String) = run({ auth.sendReset(email) }) { FormState(info = "Si existe una cuenta con $email, enviamos un enlace para restablecerla.") }
    fun resend(email: String) = run({ auth.resendVerification(email) }) { FormState(info = "Correo de verificación reenviado.") }
    fun newPassword(p: String) = run({ auth.setNewPassword(p) }) { FormState(done = true, info = "Contraseña actualizada.") }
    fun refresh() = run({ auth.refresh() }) { FormState() }
    fun signOut() = viewModelScope.launch { auth.signOut() }
    fun deleteAccount() = run({ social.deleteAccount() }) { FormState(done = true, info = "Tu cuenta y todos sus datos fueron eliminados.") }
    fun clear() { _form.value = FormState() }
}

@Composable
fun BackendNotConfiguredCard(modifier: Modifier = Modifier) {
    val c = Kaze.colors
    KazeCard(modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("Las cuentas de KAZE no están configuradas en esta compilación", style = Kaze.type.title, color = c.text)
            Text(
                "Las cuentas, amigos, comunidad y salas necesitan Supabase configurado en local.properties. Todo lo demás funciona en modo invitado.",
                style = Kaze.type.bodySmall, color = c.textMuted,
            )
        }
    }
}

@Composable
fun AuthField(label: String, value: String, onChange: (String) -> Unit, password: Boolean = false, keyboard: KeyboardType = KeyboardType.Text, hint: String? = null) {
    val c = Kaze.colors
    var visible by rememberSaveable { mutableStateOf(false) }
    Column {
        Text(label, style = Kaze.type.label, color = c.textMuted)
        Spacer(Modifier.height(4.dp))
        Row(Modifier.fillMaxWidth().background(c.surfaceHigh, RoundedCornerShape(14.dp)).padding(start = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            BasicTextField(
                value, onChange, singleLine = true,
                textStyle = Kaze.type.body.copy(color = c.text), cursorBrush = SolidColor(c.primary),
                visualTransformation = if (password && !visible) PasswordVisualTransformation() else VisualTransformation.None,
                keyboardOptions = KeyboardOptions(keyboardType = if (password) KeyboardType.Password else keyboard, imeAction = ImeAction.Next, autoCorrectEnabled = false),
                modifier = Modifier.weight(1f).padding(vertical = 14.dp).semantics { contentDescription = label },
            )
            if (password) KazeIconButton(if (visible) Icons.Filled.VisibilityOff else Icons.Filled.Visibility, if (visible) "Ocultar contraseña" else "Mostrar contraseña", { visible = !visible }, tint = c.textMuted)
        }
        if (hint != null) Text(hint, style = Kaze.type.bodySmall, color = c.textMuted)
    }
}

@Composable
private fun FormMessages(form: FormState) {
    form.error?.let { Text(it, color = Kaze.colors.error, style = Kaze.type.bodySmall, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive }) }
    form.info?.let { Text(it, color = Kaze.colors.success, style = Kaze.type.bodySmall, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }) }
}

@Composable
fun LoginScreen(onBack: () -> Unit, onRegister: () -> Unit, onForgot: () -> Unit, onDone: () -> Unit, vm: AuthViewModel = hiltViewModel()) {
    val form by vm.form.collectAsStateWithLifecycle()
    val auth by vm.state.collectAsStateWithLifecycle()
    val signedIn = auth is AuthState.SignedIn
    val context = LocalContext.current
    var email by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }
    LaunchedEffect(signedIn, form.done) {
        if (signedIn || form.done) { vm.clear(); onDone() }
    }
    val colors = Kaze.colors
    Column(
        Modifier.fillMaxSize().kazeAtmosphere().imePadding().verticalScroll(rememberScrollState()),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        KazeTopBar("Iniciar sesión", onBack)
        Column(
            Modifier.widthIn(max = 472.dp).fillMaxWidth().padding(start = 24.dp, end = 24.dp, bottom = 32.dp),
            verticalArrangement = Arrangement.spacedBy(22.dp),
        ) {
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(26.dp))
                    .kazeAmbientLight(colors.accent, if (colors.isLight) 0.15f else 0.33f)
                    .staggeredReveal(0).padding(top = 20.dp, bottom = 20.dp, end = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Entra a KAZE", style = Kaze.type.display, color = colors.text)
                    Text("Tu biblioteca y tus episodios, en todos tus dispositivos.", style = Kaze.type.bodySmall, color = colors.textMuted)
                }
                Image(painterResource(R.drawable.kaze_chibi_intro), null,
                    Modifier.size(74.dp).clip(CircleShape))
            }
            if (!vm.isConfigured) BackendNotConfiguredCard()
            Column(Modifier.fillMaxWidth().staggeredReveal(1), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                GoogleAccessButton(enabled = vm.isConfigured && !form.busy) {
                    vm.googleSignIn(context as? Activity) { url ->
                        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }.isSuccess
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    HorizontalDivider(Modifier.weight(1f), color = colors.outline)
                    Text("o con tu correo", style = Kaze.type.label, color = colors.textMuted)
                    HorizontalDivider(Modifier.weight(1f), color = colors.outline)
                }
                AuthField("Correo electrónico", email, { email = it.take(254) }, keyboard = KeyboardType.Email)
                AuthField("Contraseña", password, { password = it.take(128) }, password = true)
                FormMessages(form)
                KazeButton("Iniciar sesión", { vm.signIn(email, password) }, loading = form.busy, enabled = vm.isConfigured, modifier = Modifier.fillMaxWidth())
                TextButton(onClick = onForgot, enabled = vm.isConfigured, modifier = Modifier.align(Alignment.CenterHorizontally)) {
                    Text("¿Olvidaste tu contraseña?")
                }
            }
            KazeButton("Crear una cuenta", onRegister, kind = KazeButtonKind.Secondary, enabled = vm.isConfigured, modifier = Modifier.fillMaxWidth())
        }
    }
}

@Composable
private fun GoogleAccessButton(enabled: Boolean, onClick: () -> Unit) {
    val ink = if (enabled) Color(0xFF1F1F1F) else Color(0xFF626562)
    Surface(
        onClick = onClick,
        enabled = enabled,
        modifier = Modifier.fillMaxWidth().semantics { role = Role.Button },
        shape = RoundedCornerShape(26.dp),
        color = Color.White,
        contentColor = ink,
        border = BorderStroke(1.dp, Color(0xFF747775)),
    ) {
        Row(
            Modifier.heightIn(min = 48.dp).padding(horizontal = 12.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Image(painterResource(R.drawable.google_sign_in_mark), null, Modifier.size(18.dp))
            Text(
                "Continuar con Google",
                fontFamily = FontFamily(Font(R.font.google_sans_medium, FontWeight.Medium)),
                fontWeight = FontWeight.Medium, fontSize = 14.sp, lineHeight = 20.sp,
            )
        }
    }
}

@Composable
fun RegisterScreen(onBack: () -> Unit, onDone: () -> Unit, vm: AuthViewModel = hiltViewModel()) {
    val form by vm.form.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val c = Kaze.colors
    var email by rememberSaveable { mutableStateOf("") }
    var username by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }
    if (form.done) { vm.clear(); onDone() }
    val pwProblems = PasswordRules.problems(password)
    Column(Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState())) {
        KazeTopBar("Crear cuenta", onBack)
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            if (!vm.isConfigured) BackendNotConfiguredCard()
            AuthField("Nombre de usuario", username, { username = it.take(24) }, hint = UsernameRules.HINT)
            AuthField("Correo electrónico", email, { email = it.take(254) }, keyboard = KeyboardType.Email)
            AuthField("Contraseña", password, { password = it.take(128) }, password = true, hint = if (password.isEmpty()) "Al menos 10 caracteres con letras y números" else if (pwProblems.isEmpty()) "Segura ✓" else "Falta " + pwProblems.joinToString(", "))
            FormMessages(form)
            KazeButton("Crear cuenta", { vm.register(email, password, username) }, loading = form.busy, enabled = vm.isConfigured && form.info == null, modifier = Modifier.fillMaxWidth())
            if (form.info != null) KazeButton("Reenviar correo", { vm.resend(email) }, kind = KazeButtonKind.Ghost)
            Text("Te enviaremos un enlace de confirmación. Tu biblioteca local se queda en tu dispositivo hasta que elijas sincronizarla.", style = Kaze.type.bodySmall, color = c.textMuted)
            KazeCard(Modifier.fillMaxWidth()) {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Tus datos no se venden ni se roban", style = Kaze.type.titleSmall, color = c.text)
                    Text(
                        "Tu correo solo sirve para confirmar la cuenta y guardar tus listas, favoritos y progreso. Cero anuncios ni rastreadores.",
                        style = Kaze.type.bodySmall, color = c.textMuted,
                    )
                    Text(
                        "KAZE se mantiene gratis gracias a la comunidad. Si disfrutas la app, puedes apoyar con una pequeña donación o saludar en Discord.",
                        style = Kaze.type.bodySmall, color = c.textMuted,
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        TextButton({ runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://www.orunei.sbs/apoyar"))) } }) {
                            Text("Apoyar KAZE")
                        }
                        TextButton({ runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://discord.gg/eYpw7aVUdp"))) } }) {
                            Text("Discord")
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun PasswordRecoveryScreen(onBack: () -> Unit, vm: AuthViewModel = hiltViewModel()) {
    val form by vm.form.collectAsStateWithLifecycle()
    var email by rememberSaveable { mutableStateOf("") }
    Column(Modifier.fillMaxSize().imePadding()) {
        KazeTopBar("Restablecer contraseña", onBack)
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            if (!vm.isConfigured) BackendNotConfiguredCard()
            Text("Escribe el correo de tu cuenta. Te enviaremos un enlace seguro de un solo uso para elegir una nueva contraseña.", style = Kaze.type.body, color = Kaze.colors.textMuted)
            AuthField("Correo electrónico", email, { email = it.take(254) }, keyboard = KeyboardType.Email)
            FormMessages(form)
            KazeButton("Enviar enlace", { vm.reset(email) }, loading = form.busy, enabled = vm.isConfigured, modifier = Modifier.fillMaxWidth())
        }
    }
}

@Composable
fun NewPasswordScreen(onDone: () -> Unit, vm: AuthViewModel = hiltViewModel()) {
    val form by vm.form.collectAsStateWithLifecycle()
    var password by rememberSaveable { mutableStateOf("") }
    if (form.done) { vm.clear(); onDone() }
    Column(Modifier.fillMaxSize().imePadding()) {
        KazeTopBar("Elige una nueva contraseña", onDone)
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            AuthField("Nueva contraseña", password, { password = it.take(128) }, password = true, hint = PasswordRules.problems(password).let { if (it.isEmpty()) "Segura ✓" else "Falta " + it.joinToString(", ") })
            FormMessages(form)
            KazeButton("Actualizar contraseña", { vm.newPassword(password) }, loading = form.busy, modifier = Modifier.fillMaxWidth())
        }
    }
}

@Composable
fun AccountScreen(onBack: () -> Unit, onLogin: () -> Unit, onSignedOut: () -> Unit, vm: AuthViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val form by vm.form.collectAsStateWithLifecycle()
    var confirmDelete by rememberSaveable { mutableStateOf(false) }
    var typed by rememberSaveable { mutableStateOf("") }
    val c = Kaze.colors
    if (form.done) { vm.clear(); onSignedOut() }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        KazeTopBar("Cuenta", onBack)
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            when (val s = state) {
                AuthState.NotConfigured -> BackendNotConfiguredCard()
                AuthState.SignedOut -> {
                    Text("Estás usando KAZE como invitado.", style = Kaze.type.title, color = c.text)
                    KazeButton("Iniciar sesión o crear cuenta", onLogin, modifier = Modifier.fillMaxWidth())
                }
                is AuthState.SignedIn -> {
                    KazeCard(Modifier.fillMaxWidth()) {
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(s.user.email ?: "Sesión activa", style = Kaze.type.title, color = c.text)
                            Text(if (s.emailVerified) "Correo verificado ✓" else "Correo aún sin verificar", style = Kaze.type.bodySmall, color = if (s.emailVerified) c.success else c.warning)
                            Text("Sesión cifrada en el almacén seguro de Android.", style = Kaze.type.bodySmall, color = c.textMuted)
                        }
                    }
                    if (!s.emailVerified) {
                        KazeButton("Reenviar correo de verificación", { s.user.email?.let(vm::resend) }, kind = KazeButtonKind.Secondary)
                        KazeButton("Ya verifiqué — actualizar", vm::refresh, kind = KazeButtonKind.Ghost)
                    }
                    FormMessages(form)
                    KazeButton("Cerrar sesión", { vm.signOut(); onSignedOut() }, kind = KazeButtonKind.Secondary, modifier = Modifier.fillMaxWidth())
                    Spacer(Modifier.height(24.dp))
                    Text("Zona de peligro", style = Kaze.type.title, color = c.error)
                    Text("Eliminar tu cuenta borrará permanentemente tu perfil, amigos, reseñas, debates, biblioteca en la nube y salas compartidas del servidor. Tu biblioteca en este dispositivo se mantendrá salvo que decidas limpiarla.", style = Kaze.type.bodySmall, color = c.textMuted)
                    KazeButton("Eliminar cuenta", { confirmDelete = true }, kind = KazeButtonKind.Ghost)
                }
            }
        }
    }
    if (confirmDelete) AlertDialog(
        onDismissRequest = { confirmDelete = false },
        title = { Text("¿Eliminar tu cuenta de KAZE?") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Esta acción no se puede deshacer. Escribe ELIMINAR para confirmar.")
                AuthField("Confirmación", typed, { typed = it.take(10) })
            }
        },
        confirmButton = { TextButton({ vm.deleteAccount(); confirmDelete = false }, enabled = typed == "ELIMINAR") { Text("Eliminar para siempre", color = c.error) } },
        dismissButton = { TextButton({ confirmDelete = false }) { Text("Cancelar") } },
        containerColor = c.surface,
    )
}
