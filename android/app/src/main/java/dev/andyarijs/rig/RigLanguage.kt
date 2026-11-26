package dev.andyarijs.rig

import android.content.Context
import android.content.res.Configuration
import androidx.annotation.StringRes
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import java.util.Locale

private val supportedLanguages = listOf("nl", "en", "fr")

private data class LanguagePreference(
    val context: Context,
    val select: (String?) -> Unit,
)

private val LocalLanguage = staticCompositionLocalOf<LanguagePreference?> { null }

@Composable
internal fun RigLanguageScope(content: @Composable () -> Unit) {
    val context = LocalContext.current
    val configuration = LocalConfiguration.current
    val preferences = remember(context) {
        context.getSharedPreferences("rig-language", Context.MODE_PRIVATE)
    }
    var selected by remember(preferences) {
        mutableStateOf(preferences.getString("language", null)?.takeIf(supportedLanguages::contains))
    }
    val activeLanguage = selected ?: (0 until configuration.locales.size())
        .map { configuration.locales[it].language }
        .firstOrNull(supportedLanguages::contains) ?: "en"
    val localizedContext = remember(context, configuration, activeLanguage) {
        context.createConfigurationContext(Configuration(configuration).apply {
            setLocale(Locale.forLanguageTag(activeLanguage))
        })
    }
    CompositionLocalProvider(
        LocalLanguage provides LanguagePreference(localizedContext) { language ->
            preferences.edit().putString("language", language).apply()
            selected = language
        },
        content = content,
    )
}

@Composable
internal fun rigString(@StringRes id: Int): String {
    return (LocalLanguage.current?.context ?: LocalContext.current).getString(id)
}

@Composable
internal fun RigLanguageMenu() {
    val preference = LocalLanguage.current ?: return
    var expanded by remember { mutableStateOf(false) }
    Box {
        TextButton(onClick = { expanded = true }) { Text(rigString(R.string.rig_language)) }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            fun select(language: String?) {
                preference.select(language)
                expanded = false
            }
            DropdownMenuItem(
                text = { Text(rigString(R.string.rig_system_language)) },
                onClick = { select(null) },
            )
            for (language in supportedLanguages) {
                val locale = Locale.forLanguageTag(language)
                val label = locale.getDisplayLanguage(locale).replaceFirstChar { it.titlecase(locale) }
                DropdownMenuItem(text = { Text(label) }, onClick = { select(language) })
            }
        }
    }
}
