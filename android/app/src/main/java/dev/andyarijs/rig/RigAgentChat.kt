package dev.andyarijs.rig

import android.content.ActivityNotFoundException
import android.content.Context
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.ui.semantics.Role
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import dev.andyarijs.rig.data.RigStorageUnavailable
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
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
import org.json.JSONArray

// Packaged at build time, never read from a user, a remote service or a RIG session.
internal data class Agent(val id: String, val label: String, val host: String, val icon: Int, val tint: Color)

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
        Agent(entry.getString("id"), entry.getString("label"), entry.getString("host"), icon, tint)
    }
}

internal class AgentControls(
    val agents: List<Agent>,
    val shortcut: Agent?,
    val fixed: Boolean,
    val available: Boolean,
    val rememberShortcut: (Agent?, Boolean) -> Unit,
    val launch: suspend (Agent, () -> Boolean) -> Boolean,
)

internal val LocalAgentControls = compositionLocalOf<AgentControls?> { null }

// Keep the result launcher alive when an error preview or the picker is dismissed.
@Composable
internal fun rememberAgentControls(model: RigViewModel, user: String): AgentControls {
    val context = LocalContext.current
    val owner = LocalLifecycleOwner.current
    val scope = rememberCoroutineScope()
    val agents = remember { loadAgents(context) }
    var opening by remember { mutableStateOf(false) }
    var shortcut by remember { mutableStateOf<Agent?>(null) }
    var fixed by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(true) }
    val store = model.repository.store
    val preference = "chat-favorite-$user"
    LaunchedEffect(store, user) {
        try {
            val value = withContext(Dispatchers.IO) { store.read(preference) }
            shortcut = agents.firstOrNull { it.id == value?.optString("id") }
            fixed = shortcut != null && value?.optBoolean("pinned", true) == true
        } catch (_: RigStorageUnavailable) {
            // The chat still works if the optional shortcut is unavailable.
        } finally { saving = false }
    }
    fun rememberShortcut(next: Agent?, pin: Boolean) {
        shortcut = next
        fixed = pin
        saving = true
        scope.launch {
            try {
                withContext(Dispatchers.IO) {
                    store.write(preference, next?.let { JSONObject().put("id", it.id).put("pinned", pin) })
                }
            } catch (_: RigStorageUnavailable) {
                // Keep the current in-memory selection for this screen.
            } finally { saving = false }
        }
    }

    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        model.closeChat()
    }
    suspend fun launch(agent: Agent, current: () -> Boolean): Boolean {
        if (opening || saving || model.chatWindow != null || agent !in agents) return false
        opening = true
        val chat = RigChatWindow()
        var launched = false
        try {
            val intent = chat.intent(context, agent.host)
            if (!current() || model.state.value.session?.userId != user ||
                !owner.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) return false
            model.chatWindow = chat
            launcher.launch(intent)
            launched = true
            if (!fixed && shortcut != agent) rememberShortcut(agent, false)
            return true
        } catch (_: ActivityNotFoundException) {
            return false
        } catch (_: SecurityException) {
            return false
        } finally {
            opening = false
            if (!launched) {
                if (model.chatWindow === chat) model.closeChat() else chat.close(context)
            }
        }
    }
    return AgentControls(agents, shortcut, fixed, !opening && !saving && model.chatWindow == null,
        ::rememberShortcut, ::launch)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun RigAgentButton() {
    val controls = LocalAgentControls.current ?: return
    val scope = rememberCoroutineScope()
    val agents = controls.agents
    val shortcut = controls.shortcut
    val fixed = controls.fixed
    val available = controls.available
    var show by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf<Agent?>(null) }
    fun open(agent: Agent) {
        failed = null
        val fromPicker = show
        scope.launch {
            if (controls.launch(agent) { !fromPicker || show }) show = false
            else if (!fromPicker || show) {
                failed = agent
                show = true
            }
        }
    }

    val title = rigString(R.string.rig_agent)
    Row(verticalAlignment = Alignment.CenterVertically) {
        shortcut?.let { pinned ->
            IconButton(onClick = { open(pinned) }, enabled = available, modifier = Modifier.testTag("rig-agent-favorite")) {
                Box(Modifier.size(40.dp).background(pinned.tint.copy(alpha = .12f), RoundedCornerShape(14.dp)),
                    contentAlignment = Alignment.Center) {
                    Image(painterResource(pinned.icon), rigString(R.string.rig_agent_open, pinned.label),
                        modifier = Modifier.size(25.dp))
                }
            }
        }
        IconButton(onClick = { failed = null; show = true }, enabled = available,
            modifier = Modifier.testTag("rig-agent")) {
            Icon(painterResource(R.drawable.ic_rig_chat), contentDescription = title,
                tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(24.dp))
        }
    }
    if (!show) return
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
                        val pinned = fixed && agent == shortcut
                        val error = rigString(R.string.rig_agent_unavailable)
                        val mint = MaterialTheme.colorScheme.primary
                        val tint = when {
                            failed == agent -> MaterialTheme.colorScheme.error
                            pinned -> mint
                            else -> agent.tint
                        }
                        Surface(modifier = Modifier.weight(1f), shape = RoundedCornerShape(22.dp),
                            color = Color(0xff1a1f23), border = BorderStroke(1.dp, tint.copy(alpha = if (pinned || failed == agent) .9f else .24f))) {
                            Column {
                                Box(Modifier.fillMaxWidth().height(80.dp).background(Brush.radialGradient(
                                    listOf(agent.tint.copy(alpha = .18f), agent.tint.copy(alpha = .025f))
                                )).testTag("rig-agent-" + agent.host)
                                    .clickable(enabled = available, role = Role.Button) { open(agent) },
                                    contentAlignment = Alignment.Center) {
                                    Image(painterResource(agent.icon), contentDescription = agent.label, modifier = Modifier.size(40.dp))
                                    if (failed == agent) Icon(painterResource(R.drawable.ic_rig_chat_error), error,
                                        tint = tint, modifier = Modifier.align(Alignment.TopEnd).padding(7.dp)
                                            .semantics { liveRegion = LiveRegionMode.Polite })
                                }
                                HorizontalDivider(color = tint.copy(alpha = .15f))
                                IconToggleButton(checked = pinned, onCheckedChange = { checked ->
                                    controls.rememberShortcut(agent.takeIf { checked }, checked)
                                }, enabled = available,
                                    modifier = Modifier.fillMaxWidth().height(48.dp).testTag("rig-agent-star-" + agent.id)) {
                                    Icon(painterResource(if (pinned) R.drawable.ic_rig_star_filled else R.drawable.ic_rig_star),
                                        rigString(R.string.rig_agent_pin, agent.label),
                                        tint = if (pinned) mint else Color(0xff99aaa9), modifier = Modifier.size(20.dp))
                                }
                            }
                        }
                    }
                    repeat(3 - group.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}
