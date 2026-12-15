package dev.andyarijs.rig

import android.content.ClipData
import android.content.Context
import android.os.PersistableBundle
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.andyarijs.rig.data.RigJob
import kotlinx.coroutines.launch

private val publicFailureCodes = customerFailureIds.keys + setOf(
    "provider_subject_not_detected", "generation_capacity", "provider_input_unavailable", "provider_billing_locked"
)

// Sharing is narrower than showing an error in RIG. Only use fixed local wording.
// In particular, even a translated video shortfall or Play diagnostic contains private details.
private val shareableErrors = listOf(
    R.string.msg_status_retrying, R.string.msg_submission_unconfirmed, R.string.msg_server_status,
    R.string.msg_video_not_ready, R.string.msg_video_unavailable, R.string.msg_video_save_failed,
    R.string.msg_subject_not_detected, R.string.msg_generation_capacity, R.string.msg_provider_billing_locked,
    R.string.msg_photo_open_failed, R.string.msg_photo_open, R.string.msg_photo_read, R.string.msg_photo_device_read,
    R.string.msg_photo_dimensions, R.string.msg_photo_prepare_failed, R.string.msg_photo_secure_failed,
    R.string.msg_clip_prepare_failed, R.string.msg_audio_prepare_failed, R.string.msg_fragment_prepare_local,
    R.string.msg_file_check_failed, R.string.msg_file_unprepared, R.string.msg_server_prepare_failed,
    R.string.msg_server_job_start_failed, R.string.msg_server_provider_closed, R.string.msg_server_price_stale,
    R.string.msg_api_preparation_day_limit, R.string.msg_api_preparation_lifetime_limit,
    R.string.msg_api_preparation_limit, R.string.msg_api_preparation_unavailable, R.string.msg_api_preparation_pending,
    R.string.msg_api_upload_incomplete, R.string.msg_api_upload_timeout, R.string.msg_api_quote_confirmation_expired,
    R.string.msg_api_check_existing_job, R.string.msg_api_rig_unavailable, R.string.msg_sign_in_again,
)

private fun shareableMessage(context: Context, translated: String): String {
    val catalogs = listOf(R.array.rig_customer_message_catalog, R.array.rig_fixed_flow_message_catalog,
        R.array.rig_media_error_reasons)
    for (catalog in catalogs) {
        context.resources.getStringArray(catalog).firstOrNull { it == translated }?.let { return it }
    }
    return context.getString(shareableErrors.firstOrNull { context.getString(it) == translated }
        ?: R.string.agent_help_unknown)
}

@Suppress("DEPRECATION") // The int-flags overload also runs on Android 9–12.
internal fun agentHelpText(context: Context, error: String?, job: RigJob?, step: Int): String {
    val version = context.packageManager.getPackageInfo(context.packageName, 0).versionName
    val stage = when (step) {
        RigFlowStep.CHOOSE -> R.string.agent_help_choose
        RigFlowStep.CONFIRM -> R.string.agent_help_confirm
        RigFlowStep.RESULT -> R.string.agent_help_result
        else -> R.string.agent_help_start
    }
    val failure = job?.takeIf { it.state == "failed" && error == null }
    val code = (failure?.raw?.opt("failureCode") as? String)?.takeIf { it in publicFailureCodes }
    val translated = if (failure != null)
        translateJobFailure(context, failure, R.string.agent_help_unknown, allowOwnerDetails = false)
    else translateRigMessage(context, error.orEmpty(), R.string.agent_help_unknown, owner = false)
    return buildString {
        append("RIG Motion Studio ").append(version).append(" · Android · ").appendLine(context.getString(stage))
        append(shareableMessage(context, translated))
        if (code != null) append(" (").append(code).append(')')
        append("\n\n").append(context.getString(R.string.agent_help_question))
    }
}

@Composable
internal fun RigAgentHelpButton(error: String? = null, job: RigJob? = null, step: Int = RigFlowStep.START) {
    val context = rigResourceContext()
    val title = rigString(R.string.agent_help_title)
    var preview by remember(context, error, job, step) { mutableStateOf<String?>(null) }
    IconButton(onClick = { preview = agentHelpText(context, error, job, step) },
        modifier = Modifier.testTag("rig-agent-help")) {
        Icon(painterResource(R.drawable.ic_rig_agent_help), title, tint = MaterialTheme.colorScheme.primary)
    }
    val question = preview ?: return
    val controls = LocalAgentControls.current
    val chatGPT = controls?.agents?.firstOrNull { it.id == "chatgpt" }
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    var status by remember(question) { mutableIntStateOf(R.string.agent_help_hint) }
    var copying by remember(question) { mutableStateOf(false) }
    fun copyQuestion(openChat: Boolean) {
        if (copying || question != preview) return
        copying = true
        scope.launch {
            try {
                val clip = ClipData.newPlainText(title, question)
                clip.description.extras = PersistableBundle().apply {
                    putBoolean("android.content.extra.IS_SENSITIVE", true)
                }
                clipboard.setClipEntry(ClipEntry(clip))
                status = R.string.agent_help_copied
                if (openChat && controls != null && chatGPT != null && preview == question) {
                    if (controls.launch(chatGPT) { preview == question }) preview = null
                    else status = R.string.agent_help_no_browser
                }
            } catch (_: SecurityException) {
                status = R.string.agent_help_copy_failed
            } finally { copying = false }
        }
    }
    AlertDialog(
        onDismissRequest = { preview = null },
        title = { Text(title) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Text(question, modifier = Modifier.testTag("rig-agent-help-preview"))
                Text(rigString(status), style = MaterialTheme.typography.bodySmall,
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                if (controls != null && chatGPT != null) {
                    FilledTonalButton(onClick = { copyQuestion(true) },
                        enabled = !copying && controls.available,
                        modifier = Modifier.fillMaxWidth().testTag("rig-agent-help-chatgpt")) {
                        Icon(painterResource(chatGPT.icon), contentDescription = null, modifier = Modifier.size(21.dp))
                        Text(rigString(R.string.agent_help_chatgpt), modifier = Modifier.padding(start = 10.dp))
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = { copyQuestion(false) }, enabled = !copying,
                modifier = Modifier.testTag("rig-agent-help-copy")) { Text(rigString(R.string.agent_help_copy)) }
        },
        dismissButton = { TextButton(onClick = { preview = null }) { Text(rigString(R.string.rig_close)) } },
    )
}
