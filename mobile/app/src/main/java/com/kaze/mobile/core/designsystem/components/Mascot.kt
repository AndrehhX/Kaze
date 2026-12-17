package com.kaze.mobile.core.designsystem.components

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.kaze.mobile.R
import com.kaze.mobile.core.designsystem.theme.Kaze

@Composable
fun KazeMascot(modifier: Modifier = Modifier, size: Dp = 112.dp) {
    Image(
        painter = painterResource(R.drawable.kaze_chibi_intro),
        contentDescription = "Kaze-chan, la mascota de KAZE",
        modifier = modifier.size(size).clip(CircleShape),
    )
}

@Composable
fun MascotEmptyState(title: String, message: String, modifier: Modifier = Modifier, action: String? = null, onAction: (() -> Unit)? = null) {
    val c = Kaze.colors
    Column(
        modifier.fillMaxWidth().padding(horizontal = 32.dp, vertical = 28.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        KazeMascot()
        Text(title, style = Kaze.type.title, color = c.text, textAlign = TextAlign.Center)
        Text(message, style = Kaze.type.body, color = c.textMuted, textAlign = TextAlign.Center)
        if (action != null && onAction != null) KazeButton(action, onAction, Modifier.padding(top = 8.dp).fillMaxWidth())
    }
}
