package dev.andyarijs.rig

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.provider.Browser
import androidx.browser.customtabs.*
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.layout
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.math.roundToInt

internal const val CHAT_SIDE_DP = 720

/** The browser owns its content and cookies. Only its occupied screen area is observed. */
@androidx.annotation.OptIn(ExperimentalMinimizationCallback::class)
internal class RigChatWindow : CustomTabsCallback() {
    private var connection: CustomTabsServiceConnection? = null
    private var closed = false
    var visible by mutableStateOf(true)
        private set
    var heightPx by mutableIntStateOf(0)
        private set
    var widthPx by mutableIntStateOf(0)
        private set

    // Connect only on a user gesture. Never prefetch or wait indefinitely for a browser.
    private suspend fun session(app: Context, browser: String): CustomTabsSession? {
        val client = CompletableDeferred<CustomTabsClient?>()
        val binding = object : CustomTabsServiceConnection() {
            override fun onCustomTabsServiceConnected(name: ComponentName, service: CustomTabsClient) {
                client.complete(service)
            }
            override fun onServiceDisconnected(name: ComponentName) { client.complete(null) }
        }
        try {
            if (!CustomTabsClient.bindCustomTabsService(app, browser, binding)) return null
            connection = binding
            return withTimeoutOrNull(350) { client.await() }?.newSession(this)
        } catch (_: SecurityException) {
            return null
        }
    }

    suspend fun intent(context: Context, host: String): Intent {
        val browser = CustomTabsClient.getPackageName(context, null)
        val session = browser?.let { session(context.applicationContext, it) }
        val display = context.resources.displayMetrics
        val tab = CustomTabsIntent.Builder(session)
            .setBackgroundInteractionEnabled(true)
            .setInitialActivityHeightPx(display.heightPixels / 2, CustomTabsIntent.ACTIVITY_HEIGHT_ADJUSTABLE)
            .setInitialActivityWidthPx((display.widthPixels * .45f).roundToInt().coerceAtMost((480 * display.density).roundToInt()))
            .setActivitySideSheetBreakpointDp(CHAT_SIDE_DP)
            .setActivitySideSheetPosition(CustomTabsIntent.ACTIVITY_SIDE_SHEET_POSITION_END)
            .setActivitySideSheetMaximizationEnabled(true)
            .setDefaultColorSchemeParams(CustomTabColorSchemeParams.Builder()
                .setToolbarColor(0xff15191c.toInt()).build())
            .setShowTitle(true)
            .build()
        return tab.intent.apply {
            removeExtra(Browser.EXTRA_HEADERS)
            if (browser != null) setPackage(browser)
            data = "https://$host/".toUri()
        }
    }

    override fun onActivityLayout(left: Int, top: Int, right: Int, bottom: Int, state: Int, extras: Bundle) {
        if (closed) return
        when (state) {
            ACTIVITY_LAYOUT_STATE_BOTTOM_SHEET -> { heightPx = bottom - top; widthPx = 0 }
            ACTIVITY_LAYOUT_STATE_SIDE_SHEET -> { widthPx = right - left; heightPx = 0 }
            // Keep the last usable layout while the browser covers the entire app.
            ACTIVITY_LAYOUT_STATE_BOTTOM_SHEET_MAXIMIZED, ACTIVITY_LAYOUT_STATE_SIDE_SHEET_MAXIMIZED,
            ACTIVITY_LAYOUT_STATE_FULL_SCREEN, ACTIVITY_LAYOUT_STATE_UNKNOWN -> Unit
        }
    }
    override fun onMinimized(extras: Bundle) { if (!closed) visible = false }
    override fun onUnminimized(extras: Bundle) { if (!closed) visible = true }
    override fun onNavigationEvent(event: Int, extras: Bundle?) {
        if (closed) return
        if (event == TAB_HIDDEN) visible = false
        if (event == TAB_SHOWN) visible = true
    }

    fun close(app: Context) {
        closed = true
        visible = false
        connection?.let { app.applicationContext.unbindService(it) }
        connection = null
    }
}

/** Use the requested geometry until the browser reports its actual dimensions. */
internal fun Modifier.rigChatSpace(chat: RigChatWindow?) = layout { measurable, constraints ->
    val width = constraints.maxWidth
    val height = constraints.maxHeight
    val side = when {
        chat == null -> false
        chat.widthPx > 0 -> true
        chat.heightPx > 0 -> false
        else -> width > CHAT_SIDE_DP.dp.roundToPx()
    }
    val reservedWidth = if (chat == null || !side) 0 else
        (chat.widthPx.takeIf { it > 0 } ?: minOf((width * .45f).roundToInt(), 480.dp.roundToPx())).coerceAtMost(width / 2)
    val reservedHeight = if (chat == null || side) 0 else
        (chat.heightPx.takeIf { it > 0 } ?: height / 2).coerceAtMost(height * 2 / 3)
    val child = measurable.measure(androidx.compose.ui.unit.Constraints.fixed(width - reservedWidth, height - reservedHeight))
    layout(width, height) { child.placeRelative(0, 0) }
}
