package dev.andyarijs.rig

import android.content.ActivityNotFoundException
import android.content.Context
import android.provider.Browser
import androidx.browser.customtabs.CustomTabsClient
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import kotlin.math.roundToInt
import org.json.JSONArray

// Packaged at build time, never read from a user, a remote service or a RIG session.
private data class Agent(val label: String, val host: String, val icon: Int, val tint: Color)

private val artwork = mapOf(
    "chatgpt" to (R.drawable.rig_agent_chatgpt to Color(0xff76dcb6)),
    "claude" to (R.drawable.rig_agent_claude to Color(0xffed8458)),
    "grok" to (R.drawable.rig_agent_grok to Color(0xffbccbe2)),
    "metaai" to (R.drawable.rig_agent_metaai to Color(0xffac78fb)),
    "gemini" to (R.drawable.rig_agent_gemini to Color(0xff559bff)),
    "copilot" to (R.drawable.rig_agent_copilot to Color(0xff49c5db)),
)

private fun loadAgents(context: Context): List<Agent> {
    val entries = context.resources.openRawResource(R.raw.rig_agents).bufferedReader().use { JSONArray(it.readText()) }
    return List(entries.length()) { index ->
        val entry = entries.getJSONObject(index)
        val (icon, tint) = artwork.getValue(entry.getString("id"))
        Agent(entry.getString("label"), entry.getString("host"), icon, tint)
    }
}

private fun openChat(context: Context, agent: Agent): Boolean = try {
    val metrics = context.resources.displayMetrics
    val tab = CustomTabsIntent.Builder()
        .setInitialActivityHeightPx((metrics.heightPixels * .8f).roundToInt(), CustomTabsIntent.ACTIVITY_HEIGHT_ADJUSTABLE)
        .setInitialActivityWidthPx((480 * metrics.density).roundToInt())
        .setActivitySideSheetBreakpointDp(840)
        .setActivitySideSheetMaximizationEnabled(true)
        .setShowTitle(true)
        .build()
    // Strip even the optional Accept-Language header added by AndroidX.
    tab.intent.removeExtra(Browser.EXTRA_HEADERS)
    // Prefer a browser tab even if a chat app is installed. Other browsers can open full screen.
    CustomTabsClient.getPackageName(context, null)?.let { tab.intent.setPackage(it) }
    tab.launchUrl(context, "https://${agent.host}/".toUri())
    true
} catch (_: ActivityNotFoundException) {
    false
} catch (_: SecurityException) {
    false
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun RigAgentButton() {
    val context = LocalContext.current
    var show by remember { mutableStateOf(false) }
    val title = rigString(R.string.rig_agent)
    IconButton(onClick = { show = true }, modifier = Modifier.testTag("rig-agent")) {
        Icon(painterResource(R.drawable.ic_rig_chat), contentDescription = title,
            tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(24.dp))
    }
    if (!show) return

    val agents = remember { loadAgents(context) }
    var failed by remember { mutableStateOf<Agent?>(null) }
    val pane = rigString(R.string.rig_agent_choose)
    val privacy = rigString(R.string.rig_agent_privacy)
    ModalBottomSheet(onDismissRequest = { show = false }, containerColor = Color(0xff15191c),
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), dragHandle = null) {
        Column(Modifier.align(Alignment.CenterHorizontally).widthIn(max = 440.dp).fillMaxWidth()
            .verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).padding(bottom = 26.dp)
            .semantics { paneTitle = pane }, verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                Box(Modifier.size(38.dp, 4.dp).background(Color(0xff566065), RoundedCornerShape(2.dp))
                    .semantics { contentDescription = privacy })
                IconButton(onClick = { show = false }, modifier = Modifier.align(Alignment.CenterEnd)) {
                    Icon(painterResource(R.drawable.ic_rig_close_chat), rigString(R.string.rig_close),
                        tint = Color(0xffbdc6c5))
                }
            }
            agents.chunked(3).forEach { group ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    for (agent in group) {
                        val failedToOpen = failed == agent
                        val tint = if (failedToOpen) MaterialTheme.colorScheme.error else agent.tint
                        val error = rigString(R.string.rig_agent_unavailable)
                        Surface(
                            onClick = { if (openChat(context, agent)) show = false else failed = agent },
                            modifier = Modifier.weight(1f).aspectRatio(1f).testTag("rig-agent-" + agent.host),
                            shape = RoundedCornerShape(22.dp), color = Color(0xff1a1f23),
                            border = BorderStroke(1.dp, tint.copy(alpha = if (failedToOpen) 1f else .24f))
                        ) {
                            Box(Modifier.fillMaxSize().background(Brush.radialGradient(
                                listOf(tint.copy(alpha = .14f), tint.copy(alpha = .025f))
                            )), contentAlignment = Alignment.Center) {
                                Image(painterResource(agent.icon), contentDescription = agent.label,
                                    modifier = Modifier.fillMaxSize(.44f))
                                if (failedToOpen) Icon(painterResource(R.drawable.ic_rig_chat_error), error,
                                    tint = tint, modifier = Modifier.align(Alignment.TopEnd).padding(7.dp)
                                        .semantics { liveRegion = LiveRegionMode.Polite })
                            }
                        }
                    }
                    repeat(3 - group.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}
