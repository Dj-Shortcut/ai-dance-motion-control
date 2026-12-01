@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
package dev.andyarijs.rig

import kotlin.math.roundToInt

import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.FileProvider
import androidx.browser.customtabs.CustomTabsIntent
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.media3.common.MediaItem
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import dev.andyarijs.rig.data.maxClipSeconds
import dev.andyarijs.rig.data.RigJob
import dev.andyarijs.rig.data.RigQuote
import dev.andyarijs.rig.data.ACCOUNT_DELETION_REQUEST
import dev.andyarijs.rig.data.REPORT_DETAILS_LIMIT
import dev.andyarijs.rig.data.RigContentReportReason
import dev.andyarijs.rig.media.*
import kotlinx.coroutines.delay
import java.math.BigDecimal
import java.math.RoundingMode
import java.time.DateTimeException
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Currency
import androidx.compose.ui.platform.testTag
import java.util.Locale
import java.text.NumberFormat
import java.text.DecimalFormat

private val Background = Color(0xff101416)
private val Surface = Color(0xff1a2023)
private val Border = Color(0xff2e383c)
private val Ink = Color(0xffeef2f0)
private val Muted = Color(0xffa9b3b0)
private val Accent = Color(0xff8fe3b8)
private const val PRIVACY_URL = "https://rig-motion-studio.shortcutcomputerguy.chatgpt.site/privacy"
private enum class AccountPage { OVERVIEW, PRIVACY }
private val scheme = darkColorScheme(primary = Accent, onPrimary = Color(0xff0d1f17), background = Background,
    surface = Surface, onSurface = Ink, onBackground = Ink, outline = Border, secondary = Accent)
@Composable private fun euro(cents: Long) = NumberFormat.getCurrencyInstance(rigLocale()).apply {
    currency = Currency.getInstance("EUR")
}.format(BigDecimal.valueOf(cents, 2))

@Composable private fun usd(amount: BigDecimal): String {
    val format = NumberFormat.getCurrencyInstance(rigLocale())
    format.currency = Currency.getInstance("USD")
    if (format is DecimalFormat) {
        val symbols = format.decimalFormatSymbols
        if (symbols.currencySymbol == "$") {
            symbols.currencySymbol = "US$"
            format.decimalFormatSymbols = symbols
        }
    }
    return format.format(amount)
}

@Composable
fun RigApp(model: RigViewModel, onLogin: () -> Unit, onConfirm: () -> Unit, onRegister: () -> Unit, onPurchase: (String) -> Unit) {
    RigLanguageScope {
        RigLocalizedApp(model, onLogin, onConfirm, onRegister, onPurchase)
    }
}

@Composable
private fun RigLocalizedApp(model: RigViewModel, onLogin: () -> Unit, onConfirm: () -> Unit, onRegister: () -> Unit, onPurchase: (String) -> Unit) {
    // Drawing callbacks can outlive this composition. Keep its state snapshot
    // instead of rereading the delegate after progress has been cleared.
    val s = model.state.collectAsStateWithLifecycle().value
    val checkedPhoto by model.dancePhotoCheck.collectAsStateWithLifecycle()
    val testerCreditState by model.testerCredits.state.collectAsStateWithLifecycle()
    val dancePhotoCheck = checkedPhoto?.takeIf { it.selection == s.dancePhotoSelection() }
    val billingState by model.billing.state.collectAsStateWithLifecycle()
    val billing = billingState.takeIf { it.userId == s.session?.userId } ?: dev.andyarijs.rig.billing.RigBillingState()
    val context = LocalContext.current
    var options by remember { mutableStateOf(false) }
    var crop by remember(s.session?.userId, s.step) { mutableStateOf<String?>(null) }
    var startPhotoEdit by remember(s.session?.userId) { mutableStateOf<Boolean?>(null) }
    var account by remember(s.session?.userId) { mutableStateOf<AccountPage?>(null) }
    val privacyPage = Uri.parse(PRIVACY_URL).buildUpon().appendQueryParameter("lang", rigLocale().language).build()
    val openPrivacy: () -> Unit = {
        account = null
        runCatching { CustomTabsIntent.Builder().build().launchUrl(context, privacyPage) }
            .onFailure(model::showError)
    }
    var referenceTarget by remember { mutableStateOf("face") }
    val ownPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> uri?.let { model.select(it, "subject") } }
    val motionPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> uri?.let { model.select(it, "motion") } }
    val referencePicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> uri?.let { model.select(it, referenceTarget) } }
    val startPhotoName = rigString(R.string.screen_start_photo_filename)
    val shareTitle = rigString(R.string.screen_share_video)
    val saveStartPhoto = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("image/jpeg")) { uri -> uri?.let(model::saveStartPhoto) }
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("video/mp4")) { uri -> uri?.let { model.saveResult(it) } }
    BackHandler(s.step > 0 || s.showHistory || s.showCredits || options) {
        when { options -> options = false; s.showHistory -> model.history(false); s.showCredits -> model.credits(false); s.step == 4 -> model.step(0); else -> model.step(s.step - 1) }
    }
    CompositionLocalProvider(LocalRigOwnerMessages provides (s.session?.funding == "owner-provider")) {
    MaterialTheme(colorScheme = scheme, typography = Typography()) {
        startPhotoEdit?.let { edit ->
            StartPhotoPromptDialog(edit, { startPhotoEdit = null }, openCrop = {
                startPhotoEdit = null
                crop = "subject"
            }) { prompt ->
                startPhotoEdit = null
                model.generateStartPhoto(prompt, edit)
            }
        }
        s.startPhotoPreview?.let { preview ->
            key(preview.uri) {
                StartPhotoReviewDialog(
                    preview, s.busy, model::discardStartPhoto, model::useStartPhoto,
                    { saveStartPhoto.launch(startPhotoName) },
                )
            }
        }
        Scaffold(containerColor = Background, topBar = {
            Column(Modifier.statusBarsPadding().padding(horizontal = 20.dp, vertical = 8.dp)) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text("RIG.", fontSize = 25.sp, fontWeight = FontWeight.Bold, color = Ink, modifier = Modifier.weight(1f))
                    RigLanguageMenu()
                    if (s.session?.funding == "owner-provider") {
                        RigOwnerBalance(s.providerBalance, s.providerBalanceLoading)
                    } else if (s.session != null) TextButton(onClick = { model.credits(true) }) {
                        Text(euro(s.session!!.balanceCents))
                    }
                    TextButton(onClick = { if (s.session == null) onLogin() else account = AccountPage.OVERVIEW }) { Text(if (s.session == null) rigString(R.string.rig_sign_in) else rigString(R.string.rig_account)) }
                }
                if (s.session != null) TextButton(onClick = { model.history(true) }, modifier = Modifier.align(Alignment.End).height(32.dp), contentPadding = PaddingValues(0.dp)) { Text(rigString(R.string.rig_history), color = Muted, fontSize = 13.sp) }
            }
        }, bottomBar = {
            if (!s.showHistory && !s.showCredits) Surface(color = Background, modifier = Modifier.navigationBarsPadding().imePadding()) {
                Column(Modifier.padding(20.dp).fillMaxWidth()) {
                    if (s.busy) {
                        Text(rigMessage(s.stage), color = Muted, fontSize = 13.sp, modifier = Modifier.padding(bottom = 10.dp))
                        if (s.progress == null) LinearProgressIndicator(Modifier.fillMaxWidth().padding(bottom = 12.dp))
                        else LinearProgressIndicator(progress = { s.progress!! / 100f }, modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp))
                    }
                    val label = if (s.pendingSubmission) rigString(R.string.rig_check_status) else when (s.step) {
                        0 -> rigString(R.string.rig_make_video)
                        1, 2 -> rigString(R.string.rig_continue_flow)
                        3 -> if (s.session == null) rigString(R.string.rig_sign_in_quote) else rigString(R.string.rig_view_price)
                        else -> when {
                            s.canRefineReference -> rigString(R.string.recast_refine_reference)
                            s.job?.terminal == false -> rigString(R.string.rig_check_status)
                            else -> rigString(R.string.rig_another_video)
                        }
                    }
                    val enabled = !s.busy && (s.pendingSubmission || when (s.step) {
                        1 -> s.subject != null && s.motion != null && !s.needsLegacyPhoto && !s.needsLegacyVideo
                        2 -> s.placementAvailable && s.fragmentIssue == null
                        3 -> s.prompt.isNotBlank() && s.placementAvailable
                        else -> true
                    })
                    if (s.step == 4 && s.fullAvailable && !s.pendingSubmission) {
                        TextButton(onClick = model::continueFull, enabled = enabled, modifier = Modifier.align(Alignment.CenterHorizontally)) {
                            Text(rigString(R.string.screen_full_version))
                        }
                    } else Button(enabled = enabled, onClick = {
                        if (s.pendingSubmission) model.checkSubmission() else when (s.step) {
                            0, 1, 2 -> model.step(s.step + 1)
                            3 -> if (s.session == null) onLogin() else model.prepareQuote()
                            else -> when {
                                s.canRefineReference -> model.refineReference()
                                s.job?.terminal == false -> model.checkStatus()
                                else -> model.newVideo()
                            }
                        }
                    }, modifier = Modifier.fillMaxWidth().height(56.dp), shape = RoundedCornerShape(16.dp)) { Text(label, fontSize = 17.sp, fontWeight = FontWeight.SemiBold) }
                }
            }
        }) { padding ->
            val screenScroll = key(s.step, s.showHistory, s.showCredits) { rememberScrollState() }
            Column(Modifier.fillMaxSize().padding(padding).verticalScroll(screenScroll).padding(horizontal = 20.dp)) {
                if (s.error != null && s.quote == null) Card(colors = CardDefaults.cardColors(containerColor = Color(0xff3c2727)), modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp)) {
                    Column(Modifier.padding(16.dp)) {
                        val shortfall = s.priceShortfall
                        Text(if (shortfall == null) rigMessage(s.error!!) else rigString(R.string.pair_insufficient,
                            shortfall.durationSeconds, euro(shortfall.priceCents)), color = Ink)
                        TextButton(onClick = model::clearError) { Text(rigString(R.string.rig_close)) }
                    }
                }
                if (s.showHistory) {
                    PageTitle(rigString(R.string.rig_history), rigString(R.string.screen_history_help), onBack = { model.history(false) })
                    if (s.history.isEmpty() && !s.busy && s.error == null) Text(rigString(R.string.screen_history_empty), color = Muted)
                    s.history.forEach { job ->
                        val date = historyDate(job.raw.opt("createdAt"), rigLocale())
                        ChoiceCard(rigString(R.string.screen_history_row, jobLabel(job)),
                            date ?: rigString(R.string.screen_open_job), null, { model.open(job) })
                    }
                } else if (s.showCredits) {
                    PageTitle(if (billing.licenseTest) rigString(R.string.screen_play_test) else rigString(R.string.rig_wallet), when {
                        billing.licenseTest -> rigString(if (s.session?.funding == "owner-provider") R.string.screen_play_test_help else R.string.customer_play_test_help)
                        s.session?.funding == "owner-provider" -> rigString(R.string.screen_wallet_owner_help)
                        else -> rigString(R.string.screen_wallet_price_help)
                    }, { model.credits(false) })
                    if (s.session?.funding != "owner-provider" || billing.licenseTest) {
                        Text(rigMessage(billing.message), color = Muted, modifier = Modifier.padding(bottom = 16.dp))
                        billing.packages.forEach { pack -> ChoiceCard(
                            rigString(if (billing.licenseTest) R.string.screen_test_pack else R.string.screen_credit_pack, euro(pack.creditsCents)),
                            rigString(R.string.screen_via_play, pack.formattedPrice), false, { onPurchase(pack.productId) }, enabled = billing.available && !billing.loading) }
                        TextButton(onClick = { model.credits(true) }, enabled = !billing.loading) { Text(rigString(R.string.screen_check_purchase)) }
                        if (billing.loading) CircularProgressIndicator(Modifier.size(24.dp))
                    }
                    s.session?.takeIf { it.funding != "owner-provider" }?.let { current ->
                        TextButton(onClick = { model.testerCredits.open(current) }, modifier = Modifier.testTag("rig-credits-test-code")) {
                            Text(rigString(R.string.rig_use_test_code))
                        }
                    }
                } else when(s.step) {
                    0 -> {
                        Spacer(Modifier.height(30.dp))
                        Text(rigString(if (s.paired) R.string.pair_intro_title else R.string.rig_intro_title), color = Ink, fontWeight = FontWeight.Bold, fontSize = 36.sp, lineHeight = 42.sp)
                        Text(rigString(if (s.paired) R.string.pair_intro_body else R.string.rig_intro_body), color = Muted, fontSize = 16.sp, lineHeight = 24.sp, modifier = Modifier.padding(top = 20.dp))
                        Row(Modifier.fillMaxWidth().padding(vertical = 36.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            StartCard("01", rigString(if (s.paired) R.string.pair_source_a else R.string.rig_your_image), Modifier.weight(1f))
                            StartCard("02", rigString(if (s.paired) R.string.pair_source_b else R.string.rig_reference_video), Modifier.weight(1f))
                            StartCard("03", rigString(R.string.rig_your_video), Modifier.weight(1f))
                        }
                        val priceNotice = if (s.session?.funding == "owner-provider") R.string.screen_owner_price_intro else R.string.rig_price_intro
                        Text(rigString(priceNotice), color = Accent, fontSize = 14.sp)
                        if (s.session == null) TextButton(onClick = openPrivacy,
                            modifier = Modifier.testTag("rig-start-privacy")) { Text(rigString(R.string.rig_privacy), color = Muted, fontSize = 13.sp) }
                    }
                    1 -> {
                        Progress(1)
                        PageTitle(rigString(if (s.paired) R.string.pair_choose else R.string.rig_choose_image), rigString(if (s.paired) R.string.pair_choose_help else R.string.rig_image_help), { model.step(0) })
                        MediaCard(rigString(if (s.paired) R.string.pair_source_a else R.string.rig_your_image), s.subject, if (s.paired) s.sourceAStartMs else s.frameMs,
                            { uri, ms -> if (!s.paired) model.playbackFrame(uri, ms) },
                            { ownPicker.launch(arrayOf("image/*", "video/*")) }, s.subjectCrop,
                            if (!s.paired && s.subject?.isVideo == false && !s.busy) ({ crop = "subject" }) else null)
                        if (s.needsLegacyPhoto) Text(rigString(R.string.pair_need_photo_a), color = Muted)
                        if (dancePhotoCheck != null) DancePhotoAdvice(dancePhotoCheck)
                        val showEditPhoto = s.startPhotoOffer.canEdit && s.subject?.isVideo == false
                        if (s.startPhotoOffer.canCreate || showEditPhoto) {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                if (s.startPhotoOffer.canCreate) TextButton(onClick = { startPhotoEdit = false }, enabled = !s.busy) {
                                    Text(rigString(R.string.screen_create_character))
                                }
                                if (showEditPhoto) TextButton(onClick = { startPhotoEdit = true }, enabled = !s.busy) {
                                    Text(rigString(R.string.screen_edit_photo))
                                }
                            }
                        }
                        if (!s.paired && !s.needsLegacyPhoto && s.subject?.isVideo == true) Text(rigString(R.string.screen_pause_to_select), color = Muted, fontSize = 13.sp, modifier = Modifier.padding(top = 8.dp))
                        Spacer(Modifier.height(20.dp))
                        MediaCard(rigString(if (s.paired) R.string.pair_source_b else R.string.rig_reference_video), s.motion, s.startMs, { _, _ -> },
                            { motionPicker.launch(if (s.paired) arrayOf("image/*", "video/*") else arrayOf("video/*")) }, s.motionCrop)
                        if (s.needsLegacyVideo) Text(rigString(R.string.pair_need_video_b), color = Muted)
                        if (!s.showPromptClip && !s.paired && !s.needsLegacyVideo) ClipControls(s, model::timing)
                        TextButton(onClick = { options = true }, modifier = Modifier.padding(vertical = 12.dp)) { Text(rigString(R.string.screen_more_actions)) }
                    }
                    2 -> {
                        Progress(2)
                        if (s.legacyPairSelection) Text(rigString(R.string.pair_account_choice), color = Muted)
                        if (s.paired) {
                            PageTitle(rigString(R.string.pair_settings), rigString(R.string.pair_settings_help), { model.step(1) })
                            listOf(s.subject, s.motion).forEachIndexed { i, source ->
                                if (source?.isVideo == true) {
                                    Text(rigString(if (i == 0) R.string.pair_source_a else R.string.pair_source_b), color = Ink, fontWeight = FontWeight.SemiBold)
                                    val start = if (i == 0) s.sourceAStartMs else s.startMs
                                    val length = if (i == 0) s.sourceASeconds else s.sourceBSeconds
                                    val other = if (i == 0) s.motion else s.subject
                                    val otherSeconds = if (i == 0) s.sourceBSeconds else s.sourceASeconds
                                    MediaThumbnail(source, start, Modifier.fillMaxWidth().height(140.dp), if (i == 0) s.subjectCrop else s.motionCrop)
                                    BoundedClipControls(source, start, length, 3, 30 - if (other?.isVideo == true) otherSeconds else 0, referencePair = true) {
                                        offset, seconds -> model.sourceTiming(i == 0, offset, seconds)
                                    }
                                }
                            }
                            Text(rigString(R.string.pair_output_seconds, s.duration), color = Ink, modifier = Modifier.padding(top = 12.dp))
                            Slider(s.duration.toFloat(), { model.outputDuration(it.roundToInt()) }, valueRange = 3f..30f, steps = 26)
                            if (!s.placementAvailable) Text(rigString(R.string.screen_generation_unavailable), color = Muted)
                        } else if (s.showPromptClip) {
                            PageTitle(rigString(R.string.prompt_clip_title), rigString(R.string.prompt_clip_help), { model.step(1) })
                            s.motion?.let { motion ->
                                MediaThumbnail(motion, s.startMs, Modifier.fillMaxWidth().height(200.dp), s.motionCrop)
                            }
                            ClipControls(s, model::timing)
                            if (!s.placementAvailable) Text(rigString(R.string.screen_generation_unavailable), color = Muted)
                            TextButton(onClick = { options = true }) { Text(rigString(R.string.screen_more_actions)) }
                        } else {
                            val config = s.config
                            val help = if (s.prompted) R.string.prompt_legacy_choices else R.string.screen_placement_help
                            PageTitle(rigString(R.string.screen_placement_title), rigString(help), { model.step(1) })
                            val motionQuality = if (config == null) "pro" else listOf("pro", "standard").firstOrNull { config.enabled && it in config.qualities }
                            val editing = s.quality?.takeIf { s.inVideo && s.placementAvailable } ?: config?.videoEditQuality
                            ChoiceCard(rigString(R.string.screen_on_photo), rigString(R.string.screen_on_photo_help),
                                !s.inVideo, { model.quality(motionQuality) }, s.subject, enabled = motionQuality != null,
                                frameMs = s.frameMs, crop = s.subjectCrop)
                            val description = when {
                                config == null -> rigString(R.string.screen_video_scene_help)
                                !config.enabled -> rigString(R.string.screen_generation_unavailable)
                                editing == null -> rigString(R.string.screen_editing_unavailable)
                                editing == "human-recast" -> rigString(R.string.screen_recast_help)
                                else -> rigString(R.string.screen_edit_scene_help)
                            }
                            ChoiceCard(rigString(R.string.screen_in_video), description, s.inVideo && s.quality != null && !s.prompted, { model.quality(editing) }, s.motion,
                                enabled = config == null || editing != null, frameMs = s.startMs, crop = s.motionCrop)
                            if (s.inVideo && s.quality != null && !s.prompted && !s.placementAvailable && editing != null) {
                                Text(rigString(R.string.screen_previous_edit_unavailable), color = Muted, fontSize = 14.sp)
                            }
                            s.fragmentIssue?.let { issue ->
                                Text(rigMessage(issue), color = Ink, fontSize = 14.sp)
                                val length = s.motion?.durationMs ?: 0L
                                if (length >= 6_000L) {
                                    TextButton(onClick = { model.timing(length - 6_000L, 6) }) { Text(rigString(R.string.screen_last_six)) }
                                } else {
                                    TextButton(onClick = { motionPicker.launch(arrayOf("video/*")) }) { Text(rigString(R.string.screen_choose_other_motion)) }
                                }
                            }
                        }
                    }
                    3 -> {
                        Progress(3)
                        PageTitle(rigString(R.string.screen_make_title), rigString(R.string.screen_make_help), { model.step(2) })
                        if (!s.inVideo && s.subject != null && dancePhotoCheck?.assessment != DancePhotoAssessment.FULL_BODY) {
                            DancePhotoAdvice(dancePhotoCheck)
                        }
                        OutlinedTextField(s.prompt, model::prompt, modifier = Modifier.fillMaxWidth().heightIn(min = 170.dp), placeholder = { Text(rigString(if (s.paired) R.string.pair_prompt else if (s.prompted) R.string.prompt_edit_hint else R.string.screen_prompt_hint)) }, shape = RoundedCornerShape(16.dp), enabled = !s.busy)
                        if (!s.prompted && !s.paired) Text(when (s.quality) {
                            "pro" -> rigString(R.string.screen_motion_pro)
                            "standard" -> rigString(R.string.rig_motion)
                            "human-recast" -> rigString(R.string.screen_recast_resolution)
                            else -> rigString(R.string.screen_in_video)
                        }, color = Accent, fontSize = 13.sp, modifier = Modifier.padding(vertical = 16.dp))
                        val trialSeconds = if(s.quality == null || s.quality == "human-recast") 6 else 5
                        if (s.duration > trialSeconds) ChoiceCard(rigString(R.string.screen_trial_first),
                            if (s.quality == null) rigString(R.string.screen_unknown_trial) else rigString(R.string.screen_trial_cost, trialSeconds),
                            s.trial, { model.trial(true) })
                        ChoiceCard(rigString(R.string.screen_full_clip), rigString(R.string.screen_full_duration, s.duration), !s.trial, { model.trial(false) })
                        TextButton(onClick = { options = true }) { Text(rigString(R.string.screen_more_actions)) }
                    }
                    else -> {
                        val job = s.job
                        PageTitle(if(job?.completed == true) rigString(R.string.screen_result_ready) else rigString(R.string.screen_result_title), if(job == null) rigString(R.string.screen_check_job) else jobLabel(job), null)
                        s.result?.let { file ->
                            NativeVideo(Uri.fromFile(file), 0, { _, _ -> }, Modifier.fillMaxWidth().height(360.dp))
                            Row(Modifier.fillMaxWidth().padding(vertical = 16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                OutlinedButton(onClick = { save.launch("RIG-${job?.id ?: "video"}.mp4") }, modifier = Modifier.weight(1f)) { Text(rigString(R.string.rig_save)) }
                                OutlinedButton(onClick = {
                                    runCatching {
                                        val uri = FileProvider.getUriForFile(context, "dev.andyarijs.rig.files", file)
                                        context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("video/mp4").putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), shareTitle))
                                    }.onFailure(model::showError)
                                }, modifier = Modifier.weight(1f)) { Text(rigString(R.string.rig_share)) }
                            }
                        }
                        if (job?.terminal == false && job.state != "failed") {
                            LinearProgressIndicator(Modifier.fillMaxWidth().padding(vertical = 24.dp))
                            Text(rigString(R.string.screen_lock_screen_help), color = Muted, lineHeight = 22.sp)
                        }
                        if (job?.state == "failed") {
                            val message = if (s.canRefineReference && !job.raw.has("failureReason")) {
                                rigString(R.string.recast_detection_failed)
                            } else rigFailure(job, R.string.screen_result_failed)
                            Text(message, color = Muted)
                            val ready = job.raw.opt("refundConfirmed") == true
                            val hasSeparateReason = job.raw.has("failureReason") || ready && job.raw.optString("failureCode") in
                                setOf("generation_capacity", "provider_subject_not_detected", "provider_input_unavailable", "provider_billing_locked")
                            if (hasSeparateReason && job.raw.optString("funding", "credits") != "owner-provider") {
                                Text(rigString(if (ready) R.string.msg_server_credit_returned else R.string.prompt_refund_pending), color = Ink)
                            }
                        }
                        s.rejectedReference?.let { reference ->
                            Text(rigString(if (s.rejectedReferenceIsUpload) R.string.recast_submitted_photo else R.string.recast_saved_photo), color = Muted, modifier = Modifier.padding(top = 12.dp))
                            MediaThumbnail(reference, 0, Modifier.fillMaxWidth().height(192.dp))
                        }
                        if (s.fullAvailable) Text(rigString(R.string.screen_full_saved), color = Muted, modifier = Modifier.padding(top = 12.dp))
                        if (s.draftLookupFailed) {
                            Text(rigString(R.string.screen_full_check_failed), color = Muted)
                            TextButton(onClick = model::retryDraftLookup, enabled = !s.busy) { Text(rigString(R.string.screen_check_selection)) }
                        }
                        if (job?.completed == true) TextButton(onClick = model::openVideoReport,
                            enabled = !s.busy, modifier = Modifier.testTag("rig-report-video")) {
                            Text(rigString(R.string.rig_report), color = Muted, fontSize = 13.sp)
                        }
                    }
                }
                Spacer(Modifier.height(20.dp))
            }
        }
        if (s.quote != null) QuoteDialog(s.quote!!, s.quotedReference.takeUnless { s.paired }, s.needsRegistration, s.busy, s.error, model::closeQuote, onRegister, onConfirm)
        val session = s.session
        if (account == AccountPage.OVERVIEW && session != null) AccountOverviewDialog(
            session.balanceCents.takeUnless { session.funding == "owner-provider" },
            s.providerBalance, s.providerBalanceLoading, s.busy, billing.licenseTest,
            close = { account = null },
            openCredits = { account = null; model.credits(true) },
            openTestCode = { account = null; model.testerCredits.open(session) },
            openPrivacySettings = { account = AccountPage.PRIVACY },
            logout = { account = null; model.logout() },
        )
        testerCreditState?.takeIf { it.userId == session?.userId }?.let { dialog ->
            TesterCreditDialog(dialog, model.testerCredits::code, model.testerCredits::submit, model.testerCredits::close)
        }
        if (account == AccountPage.PRIVACY && session != null) AlertDialog(
            onDismissRequest = { account = AccountPage.OVERVIEW },
            title = { Text(rigString(R.string.rig_privacy_settings)) },
            text = {
                Column {
                    TextButton(onClick = openPrivacy, modifier = Modifier.testTag("rig-privacy")) {
                        Text(rigString(R.string.screen_privacy_policy))
                    }
                    TextButton(onClick = { account = null; model.openAccountDeletionRequest() }, enabled = !s.busy,
                        modifier = Modifier.testTag("rig-delete-account")) {
                        Text(rigString(R.string.screen_delete_account), color = if (s.busy) Muted else Ink)
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { account = AccountPage.OVERVIEW }) { Text(rigString(R.string.rig_back)) }
            },
        )
        s.accountRequest?.let { request ->
            AccountRequestDialog(request, model::closeAccountRequest, model::submitAccountRequest,
                model::reportReason, model::reportDetails)
        }
        if (options) ModalBottomSheet(
            onDismissRequest = { options = false },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = Surface,
        ) {
            Column(Modifier.fillMaxWidth().navigationBarsPadding().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp)) {
                Text(rigString(R.string.screen_more_options), fontSize = 24.sp, fontWeight = FontWeight.Bold)
                s.subject?.let { TextButton(onClick = { crop = "subject"; options = false }) { Text(rigString(if (s.paired) R.string.pair_crop_a else R.string.screen_crop_subject)) } }
                s.motion?.let { TextButton(onClick = { crop = "motion"; options = false }) { Text(rigString(if (s.paired) R.string.pair_crop_b else R.string.screen_crop_motion)) } }
                if(s.quality == null) Text(rigString(R.string.screen_audio_signin), color = Muted, fontSize = 14.sp, modifier = Modifier.padding(vertical = 12.dp))
                else if(s.quality == "human-recast") Text(rigString(R.string.screen_audio_from_video), color = Muted, fontSize = 14.sp, modifier = Modifier.padding(vertical = 12.dp))
                else if (!s.paired) Row(verticalAlignment = Alignment.CenterVertically) { Text(rigString(R.string.screen_keep_audio), modifier = Modifier.weight(1f)); Switch(s.keepSound, model::keepSound) }
                if (s.quality == "pro") {
                    HorizontalDivider(Modifier.padding(vertical = 16.dp))
                    Text(rigString(R.string.screen_face_angles), fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                    Text(rigString(R.string.screen_face_angles_help), color = Muted, fontSize = 13.sp, modifier = Modifier.padding(vertical = 8.dp))
                    Row { TextButton(onClick = { referenceTarget = "face"; referencePicker.launch(arrayOf("image/*")) }) { Text(if(s.face==null) rigString(R.string.screen_choose_close_up) else rigString(R.string.screen_replace_close_up)) }
                        if (s.subject?.isVideo == true) TextButton(onClick = { model.referenceFrame(true) }) { Text(rigString(R.string.screen_use_frame)) } }
                    s.face?.let { ref -> ReferenceRow(rigString(R.string.screen_close_up), ref) { model.removeReference(-1) } }
                    s.angles.forEachIndexed { index, ref -> ReferenceRow(rigString(R.string.screen_angle, index + 1), ref) { model.removeReference(index) } }
                    if (s.face != null && s.angles.size < 3) Row {
                        TextButton(onClick = { referenceTarget = "angle"; referencePicker.launch(arrayOf("image/*")) }) { Text(rigString(R.string.screen_choose_angle)) }
                        if (s.subject?.isVideo == true) TextButton(onClick = { model.referenceFrame(false) }) { Text(rigString(R.string.screen_use_frame)) }
                    }
                }
                Spacer(Modifier.height(24.dp))
            }
        }
        crop?.let { target ->
            val source = if(target == "subject") s.subject else s.motion
            if (source != null) NativeCropDialog(source = source, framePositionMs = if (target != "subject") s.startMs else if (s.paired) s.sourceAStartMs else s.frameMs,
                initialCrop = if(target == "subject") s.subjectCrop else s.motionCrop,
                suggestPortrait = target == "subject" && s.quality == "human-recast",
                onDismiss = { crop = null }, onApply = { model.crop(target == "subject", it); crop = null })
        }
    }
    }
}

@Composable
internal fun TesterCreditDialog(
    state: dev.andyarijs.rig.data.RigTesterCreditDialog,
    changeCode: (String) -> Unit,
    submit: () -> Unit,
    close: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = close,
        title = { Text(rigString(R.string.rig_test_credit)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                if (state.receipt == null) {
                    Text(rigString(R.string.rig_test_instructions))
                    OutlinedTextField(value = state.code, onValueChange = changeCode,
                        label = { Text(rigString(R.string.rig_test_code)) }, singleLine = true, enabled = !state.busy,
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters, autoCorrectEnabled = false),
                        visualTransformation = PasswordVisualTransformation(),
                        modifier = Modifier.fillMaxWidth().testTag("rig-test-code-input"))
                    Text(rigString(R.string.rig_price_notice), color = Muted)
                } else if (state.balanceConfirmed) {
                    Text(rigString(R.string.rig_test_success), modifier = Modifier.testTag("rig-test-code-receipt"))
                    Text(rigString(R.string.rig_price_notice), color = Muted)
                }
                state.error?.let { Text(rigMessage(it), modifier = Modifier.testTag("rig-test-code-error")) }
                if (state.busy) CircularProgressIndicator(Modifier.size(24.dp))
            }
        },
        confirmButton = {
            TextButton(onClick = if (state.balanceConfirmed) close else submit,
                enabled = !state.busy && (state.receipt != null || state.code.isNotBlank()),
                modifier = Modifier.testTag("rig-test-code-confirm")) {
                Text(if (state.balanceConfirmed) rigString(R.string.rig_close) else if (state.receipt != null) rigString(R.string.rig_check_balance) else rigString(R.string.rig_redeem_credit))
            }
        },
        dismissButton = {
            if (!state.balanceConfirmed) TextButton(onClick = close, enabled = !state.busy) { Text(rigString(R.string.rig_cancel)) }
        },
    )
}

@Composable
private fun AccountOverviewDialog(
    creditsCents: Long?,
    providerBalance: dev.andyarijs.rig.data.RigProviderBalance?,
    loading: Boolean,
    busy: Boolean,
    licenseTest: Boolean,
    close: () -> Unit,
    openCredits: () -> Unit,
    openTestCode: () -> Unit,
    openPrivacySettings: () -> Unit,
    logout: () -> Unit,
) {
    val closeLabel = rigString(R.string.rig_close)
    AlertDialog(
        onDismissRequest = close,
        title = {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(rigString(R.string.rig_account_title), Modifier.weight(1f))
                IconButton(onClick = close, modifier = Modifier.semantics { contentDescription = closeLabel }) {
                    Text("×", fontSize = 26.sp, modifier = Modifier.clearAndSetSemantics {})
                }
            }
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Column {
                    Text(if (creditsCents == null) rigString(R.string.screen_fal_balance) else rigString(R.string.rig_wallet), color = Muted)
                    if (creditsCents == null) {
                        RigOwnerBalance(providerBalance, loading, modifier = Modifier.testTag("rig-account-fal-balance"))
                        if (licenseTest) TextButton(onClick = openCredits, modifier = Modifier.testTag("rig-account-play-test")) {
                            Text(rigString(R.string.screen_play_test))
                        }
                    } else {
                        TextButton(onClick = openCredits, contentPadding = PaddingValues(horizontal = 0.dp)) {
                            Text(euro(creditsCents), fontSize = 20.sp)
                        }
                        Text(rigString(R.string.screen_credits_on_web), color = Muted)
                    }
                }
                HorizontalDivider(color = Border)
                TextButton(onClick = openPrivacySettings, contentPadding = PaddingValues(horizontal = 0.dp)) {
                    Text(rigString(R.string.rig_privacy_settings), color = Ink)
                }
                if (creditsCents != null) TextButton(onClick = openTestCode, enabled = !busy,
                    modifier = Modifier.testTag("rig-account-test-code"), contentPadding = PaddingValues(horizontal = 0.dp)) {
                    Text(rigString(R.string.rig_use_test_code), color = Ink)
                }
            }
        },
        confirmButton = { TextButton(onClick = logout, enabled = !busy) { Text(rigString(R.string.rig_sign_out)) } },
    )
}

@Composable private fun AccountRequestDialog(request: RigAccountRequestDialog, close: () -> Unit,
    submit: () -> Unit, reason: (RigContentReportReason) -> Unit, details: (String) -> Unit) {
    val deletion = request.type == ACCOUNT_DELETION_REQUEST
    var reasonsExpanded by remember(request.requestId) { mutableStateOf(false) }
    AlertDialog(onDismissRequest = { if (!request.busy) close() },
        title = { Text(if (deletion) rigString(R.string.screen_delete_account) else rigString(R.string.rig_report)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                val receipt = request.receipt
                if (receipt != null) {
                    Text(rigMessage(receipt.acknowledgement, R.string.msg_request_received), modifier = Modifier.testTag("rig-request-receipt"))
                    Text(rigString(R.string.screen_receipt_id, receipt.id), style = MaterialTheme.typography.bodySmall, color = Muted)
                    if (deletion) Text(rigString(R.string.screen_deletion_received_notice),
                        style = MaterialTheme.typography.bodySmall)
                } else {
                    if (deletion) {
                        Text(rigString(R.string.screen_deletion_help))
                        Text(rigString(R.string.screen_record_retention), style = MaterialTheme.typography.bodySmall, color = Muted)
                    } else {
                        Text(rigString(R.string.screen_report_help))
                        Box {
                            OutlinedButton(onClick = { reasonsExpanded = true }, enabled = !request.busy) {
                                Text(request.reason?.let { rigMessage(it.label) } ?: rigString(R.string.screen_report_reason))
                            }
                            DropdownMenu(expanded = reasonsExpanded, onDismissRequest = { reasonsExpanded = false }) {
                                RigContentReportReason.entries.forEach { item ->
                                    DropdownMenuItem(text = { Text(rigMessage(item.label)) }, onClick = { reason(item); reasonsExpanded = false })
                                }
                            }
                        }
                        OutlinedTextField(value = request.details, onValueChange = details, enabled = !request.busy,
                            modifier = Modifier.fillMaxWidth().testTag("rig-report-details"),
                            label = { Text(rigString(R.string.screen_report_details)) }, minLines = 2, maxLines = 3,
                            supportingText = { Text("${request.details.codePointCount(0, request.details.length)}/$REPORT_DETAILS_LIMIT") })
                    }
                    if (request.busy) Row(verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                        Text(rigString(R.string.screen_request_checking), style = MaterialTheme.typography.bodySmall)
                    }
                    request.error?.let { Text(rigMessage(it), color = MaterialTheme.colorScheme.error,
                        modifier = Modifier.testTag("rig-request-error")) }
                }
            }
        },
        confirmButton = {
            if (request.receipt != null) TextButton(onClick = close, enabled = !request.busy) { Text(rigString(R.string.rig_close)) }
            else TextButton(onClick = submit,
                enabled = !request.busy && (deletion || request.reason != null)) {
                Text(if (deletion) rigString(R.string.screen_send_deletion) else rigString(R.string.screen_send_report))
            }
        },
        dismissButton = { if (request.receipt == null) TextButton(onClick = close, enabled = !request.busy) { Text(rigString(R.string.rig_cancel)) } })
}

@Composable internal fun RigOwnerBalance(
    balance: dev.andyarijs.rig.data.RigProviderBalance?,
    loading: Boolean = false,
    modifier: Modifier = Modifier.testTag("rig-owner-balance").padding(horizontal = 12.dp, vertical = 8.dp),
) {
    var fresh by remember(balance) { mutableStateOf(balance?.isFresh() == true) }
    LaunchedEffect(balance) {
        fresh = balance?.isFresh() == true
        if (fresh && balance != null) {
            delay((balance.expiresAt - System.currentTimeMillis()).coerceAtLeast(0))
            fresh = false
        }
    }
    val label = when {
        fresh && balance != null -> usd(BigDecimal.valueOf(balance.availableUsdMicros, 6).setScale(2, RoundingMode.DOWN))
        loading -> rigString(R.string.screen_balance_loading)
        else -> rigString(R.string.screen_balance_unavailable)
    }
    Text(label, color = if(fresh) Accent else Muted, fontSize = 14.sp,
        fontWeight = FontWeight.SemiBold, modifier = modifier)
}

@Composable private fun StartCard(number: String, label: String, modifier: Modifier) {
    Surface(modifier.height(145.dp), shape = RoundedCornerShape(18.dp), border = BorderStroke(1.dp, Border), color = Surface) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.SpaceBetween) { Text(number, fontSize = 26.sp, color = Accent); Text(label, color = Ink, fontSize = 13.sp) }
    }
}
@Composable private fun Progress(step: Int) { Row(Modifier.fillMaxWidth().padding(top = 12.dp, bottom = 20.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) { repeat(3) { n -> Box(Modifier.weight(1f).height(4.dp).background(if(n < step) Accent else Border, RoundedCornerShape(2.dp))) } } }
@Composable
private fun ClipControls(s: RigScreenState, timing: (Long, Int) -> Unit) {
    s.motion?.let { motion ->
        BoundedClipControls(motion, s.startMs, s.duration, if (s.quality == "human-recast") 6 else 3,
            maxClipSeconds(s.quality), s.fragmentIssue, referencePair = s.legacyPairSelection, timing = timing)
    }
}

@Composable
private fun BoundedClipControls(source: NativeMediaSource, start: Long, duration: Int, minimum: Int, limit: Int,
    issue: String? = null, referencePair: Boolean = false, timing: (Long, Int) -> Unit) {
    Text(issue?.let { rigMessage(it) } ?: rigString(R.string.screen_fragment_range, seconds(start), seconds(start + duration * 1000L)),
        color = Ink, fontSize = 14.sp, modifier = Modifier.padding(top = 16.dp))
    val sourceLengthMs = if (referencePair) duration * 1000L else RigMediaLimits.exportLengthMs(duration)
    val maxStart = (source.durationMs - sourceLengthMs).coerceAtLeast(0)
    Text(rigString(R.string.screen_start_time), color = Muted, fontSize = 12.sp)
    Slider(start.toFloat().coerceIn(0f, maxStart.toFloat()), { timing(it.toLong().coerceAtMost(maxStart), duration) },
        enabled = maxStart > 0, valueRange = 0f..maxStart.toFloat().coerceAtLeast(1f))
    val maxDuration = minOf(limit, ((source.durationMs - start) / 1000).toInt()).coerceAtLeast(minimum)
    Text(rigString(R.string.screen_duration, duration), color = Muted, fontSize = 12.sp)
    Slider(duration.toFloat().coerceIn(minimum.toFloat(), maxDuration.toFloat()), { timing(start, it.roundToInt()) },
        enabled = maxDuration > minimum, valueRange = minimum.toFloat()..maxDuration.toFloat().coerceAtLeast(minimum + .01f),
        steps = (maxDuration - minimum - 1).coerceAtLeast(0))
}

@Composable private fun PageTitle(title: String, subtitle: String, onBack: (() -> Unit)?) {
    if(onBack != null) TextButton(onClick = onBack, contentPadding = PaddingValues(0.dp)) { Text("‹  " + rigString(R.string.rig_back), color = Muted) }
    Text(title, color = Ink, fontSize = 28.sp, fontWeight = FontWeight.Bold, lineHeight = 34.sp)
    Text(subtitle, color = Muted, fontSize = 15.sp, lineHeight = 22.sp, modifier = Modifier.padding(top = 10.dp, bottom = 24.dp))
}
@Composable private fun ChoiceCard(title: String, subtitle: String, selected: Boolean?, onClick: () -> Unit, source: NativeMediaSource? = null, enabled: Boolean = true,
    frameMs: Long = 0, crop: NormalizedCrop = NormalizedCrop.FULL) {
    Surface(onClick = onClick, enabled = enabled, color = if(selected == true) Color(0xff1d2c26) else Surface, shape = RoundedCornerShape(18.dp), border = BorderStroke(1.dp, if(selected == true) Accent else Border), modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp).semantics { if (selected != null) this.selected = selected }) {
        Column(Modifier.padding(18.dp)) {
            source?.let { MediaThumbnail(it, frameMs, Modifier.fillMaxWidth().height(125.dp).padding(bottom = 12.dp), crop) }
            Row(verticalAlignment = Alignment.CenterVertically) { Text(title, fontWeight = FontWeight.SemiBold, fontSize = 17.sp, color = Ink, modifier = Modifier.weight(1f)); if(selected == true) Text("✓", color = Accent) }
            Text(subtitle, color = Muted, fontSize = 14.sp, lineHeight = 21.sp, modifier = Modifier.padding(top = 6.dp))
        }
    }
}
@Composable
internal fun StartPhotoReviewDialog(
    photo: NativeMediaSource, busy: Boolean, close: () -> Unit, use: () -> Unit, save: () -> Unit,
) {
    val result = mediaPreview(photo)
    val bitmap = result?.getOrNull()
    AlertDialog(
        onDismissRequest = close,
        title = { Text(rigString(R.string.screen_review_start_photo)) },
        text = {
            Column {
                val preview = Modifier.fillMaxWidth().height(300.dp)
                when {
                    bitmap != null -> Image(bitmap.asImageBitmap(), rigString(R.string.screen_start_photo_preview),
                        modifier = preview, contentScale = ContentScale.Fit)
                    result == null -> Box(preview, contentAlignment = Alignment.Center) { CircularProgressIndicator() }
                    else -> Text(rigString(R.string.screen_preview_retry))
                }
                if (bitmap != null) TextButton(onClick = save, enabled = !busy) { Text(rigString(R.string.screen_save_photo)) }
            }
        },
        confirmButton = {
            TextButton(onClick = use, enabled = bitmap != null && !busy) { Text(rigString(R.string.screen_use_photo)) }
        },
        dismissButton = { TextButton(onClick = close, enabled = !busy) { Text(rigString(R.string.rig_close)) } },
    )
}

@Composable
private fun StartPhotoPromptDialog(edit: Boolean, dismiss: () -> Unit, openCrop: () -> Unit, submit: (String) -> Unit) {
    var prompt by rememberSaveable(edit) { mutableStateOf("") }
    val localCrop = edit && prompt.trim().trimEnd('.', '!').trimEnd().lowercase() in setOf("bijsnijden", "uitsnijden", "crop", "recadrer", "recadrage")
    AlertDialog(
        onDismissRequest = dismiss,
        title = { Text(if (edit) rigString(R.string.screen_edit_photo) else rigString(R.string.screen_create_character)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(if (localCrop) rigString(R.string.screen_local_crop_help)
                    else if (edit) rigString(R.string.screen_photo_edit_help)
                    else rigString(R.string.screen_character_help))
                OutlinedTextField(value = prompt, onValueChange = { if (it.length <= 400) prompt = it },
                    label = { Text(rigString(R.string.screen_description)) }, modifier = Modifier.fillMaxWidth().testTag("rig-start-photo-description"),
                    minLines = 2, maxLines = 5)
            }
        },
        confirmButton = {
            TextButton(onClick = { if (localCrop) openCrop() else submit(prompt.trim()) }, enabled = prompt.isNotBlank()) {
                Text(rigString(when {
                    localCrop -> R.string.screen_choose_crop
                    edit -> R.string.screen_apply_edits
                    else -> R.string.screen_create_photo
                }))
            }
        },
        dismissButton = { TextButton(onClick = dismiss) { Text(rigString(R.string.screen_cancel_edit)) } },
    )
}

@Composable private fun DancePhotoAdvice(result: DancePhotoCheckResult?) {
    val message = when (result?.assessment) {
        DancePhotoAssessment.FULL_BODY -> rigString(R.string.screen_pose_full)
        DancePhotoAssessment.SMALL_SUBJECT -> rigString(R.string.screen_pose_small)
        DancePhotoAssessment.PARTIAL_BODY -> rigString(R.string.screen_pose_partial)
        DancePhotoAssessment.NO_CLEAR_PERSON -> rigString(R.string.screen_pose_missing)
        null -> if (result == null) rigString(R.string.screen_pose_checking) else rigString(R.string.screen_pose_unavailable)
    }
    Column(Modifier.padding(vertical = 10.dp).testTag("rig-dance-photo-check").semantics { liveRegion = LiveRegionMode.Polite }) {
        Text(rigString(R.string.screen_pose_title), color = Ink, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
        Text(message, color = Muted, fontSize = 14.sp, lineHeight = 20.sp)
    }
}

@Composable private fun MediaCard(title: String, source: NativeMediaSource?, position: Long, onPosition: (Uri, Long) -> Unit, choose: () -> Unit,
    crop: NormalizedCrop = NormalizedCrop.FULL, onCrop: (() -> Unit)? = null) {
    Surface(shape = RoundedCornerShape(18.dp), color = Surface, border = BorderStroke(1.dp,Border), modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) { Text(title, color = Ink, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f)); TextButton(onClick = choose) { Text(if(source==null) rigString(R.string.screen_choose) else rigString(R.string.screen_change)) } }
            if(source==null) Box(Modifier.fillMaxWidth().height(150.dp), contentAlignment = Alignment.Center) { Text("+", fontSize = 32.sp, color = Accent) }
            else if(source.isVideo) NativeVideo(source.uri, position, onPosition, Modifier.fillMaxWidth().height(230.dp))
            else MediaThumbnail(source, 0, Modifier.fillMaxWidth().height(230.dp), crop)
            if (source?.isVideo == true && crop != NormalizedCrop.FULL) {
                Text(rigString(R.string.rig_selected_crop), color = Muted, fontSize = 13.sp)
                MediaThumbnail(source, position, Modifier.fillMaxWidth().height(100.dp), crop)
            }
            if (onCrop != null) TextButton(onClick = onCrop) { Text(rigString(R.string.screen_crop_photo)) }
            source?.let { Text(if (it.displayName == "Gekozen bestand") rigMessage(it.displayName) else it.displayName, color = Muted, fontSize = 12.sp, maxLines = 2, modifier = Modifier.padding(top=8.dp)) }
        }
    }
}
@Composable
private fun mediaPreview(source: NativeMediaSource, frameMs: Long = 0, crop: NormalizedCrop = NormalizedCrop.FULL,
    maxSide: Int = 1280): Result<Bitmap>? {
    val context = LocalContext.current
    return key(source.uri, frameMs, crop, maxSide) {
        produceState<Result<Bitmap>?>(null) {
            value = try { Result.success(RigMediaPreparer(context).previewBitmap(source, frameMs, crop, maxSide)) }
            catch (cancel: kotlinx.coroutines.CancellationException) { throw cancel }
            catch (error: Exception) { Result.failure(error) }
        }.value
    }
}

@Composable internal fun MediaThumbnail(source: NativeMediaSource, frameMs: Long, modifier: Modifier = Modifier,
    crop: NormalizedCrop = NormalizedCrop.FULL) {
    val preview = mediaPreview(source, frameMs, crop, maxSide = 640)
    val bitmap = preview?.getOrNull()
    if (bitmap != null) Image(bitmap.asImageBitmap(),
        contentDescription = if (crop == NormalizedCrop.FULL) rigString(R.string.screen_selected_image) else rigString(R.string.rig_selected_crop),
        modifier = modifier, contentScale = ContentScale.Fit)
    else Box(modifier.background(Background), contentAlignment = Alignment.Center) {
        Text(if (preview == null) rigString(R.string.screen_image_loading) else rigString(R.string.screen_preview_failed), color = Muted, fontSize = 12.sp)
    }
}
@Composable private fun ReferenceRow(title: String, source: NativeMediaSource, remove: () -> Unit) {
    Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically) { MediaThumbnail(source,0,Modifier.size(54.dp)); Text(title,modifier=Modifier.weight(1f).padding(12.dp),color=Ink); TextButton(onClick=remove) { Text(rigString(R.string.screen_remove)) } }
}
@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
@Composable internal fun NativeVideo(uri: Uri, positionMs: Long, onPosition: (Uri, Long) -> Unit, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val owner = LocalLifecycleOwner.current
    val reportPosition by rememberUpdatedState(onPosition)
    var player by remember(uri) { mutableStateOf<ExoPlayer?>(null) }
    var resumePosition by rememberSaveable(uri.toString()) { mutableLongStateOf(positionMs) }
    var lastInput by rememberSaveable(uri.toString()) { mutableLongStateOf(positionMs) }
    var reportedPosition by remember(uri) { mutableStateOf<Long?>(null) }
    LifecycleStartEffect(uri, lifecycleOwner = owner) {
        val active = ExoPlayer.Builder(context).build()
        active.setMediaItem(MediaItem.fromUri(uri), resumePosition)
        active.prepare()
        fun report(position: Long) {
            reportedPosition = position
            reportPosition(uri, position)
        }
        val listener = object : androidx.media3.common.Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) { if (!isPlaying) report(active.currentPosition) }
            override fun onPositionDiscontinuity(oldPosition: androidx.media3.common.Player.PositionInfo, newPosition: androidx.media3.common.Player.PositionInfo, reason: Int) {
                if (reason == androidx.media3.common.Player.DISCONTINUITY_REASON_SEEK) report(newPosition.positionMs)
            }
        }
        active.addListener(listener)
        player = active
        onStopOrDispose {
            resumePosition = active.currentPosition
            active.removeListener(listener)
            if (active.isPlaying) report(resumePosition)
            player = null
            active.release()
        }
    }
    LaunchedEffect(uri, positionMs) {
        if (positionMs != lastInput) {
            lastInput = positionMs
            val active = player
            if (active == null || !active.isPlaying || reportedPosition != positionMs) {
                resumePosition = positionMs
                if (active != null && active.currentPosition != positionMs) active.seekTo(positionMs)
            }
            reportedPosition = null
        }
    }
    val controlContext = rigResourceContext()
    key(controlContext) {
        AndroidView(factory = { PlayerView(controlContext).apply { this.player=player; useController=true; setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING) } },update={it.player=player},modifier=modifier)
    }
}
@Composable private fun QuoteDialog(quote: RigQuote, reference: NativeMediaSource?, registration: Boolean, busy: Boolean, error: String?, dismiss: () -> Unit, register: () -> Unit, confirm: () -> Unit) {
    var consent by remember(quote.id) { mutableStateOf(false) }
    val scroll = rememberScrollState()
    LaunchedEffect(error) { if (error != null) scroll.scrollTo(0) }
    AlertDialog(onDismissRequest={if(!busy)dismiss()},title={Text(rigString(R.string.screen_confirm_video))},text={
        Column(Modifier.verticalScroll(scroll)) {
            if (error != null) Text(rigMessage(error), color = MaterialTheme.colorScheme.error,
                modifier = Modifier.padding(bottom = 12.dp).testTag("rig-quote-error").semantics { liveRegion = LiveRegionMode.Polite })
            reference?.let {
                Text(rigString(R.string.rig_recast_reference), color = Muted)
                MediaThumbnail(it, 0, Modifier.fillMaxWidth().height(140.dp))
            }
            val estimate = if (quote.funding == "owner-provider") {
                val amount = BigDecimal.valueOf(quote.raw.getLong("providerEstimateUsdMicros"), 6)
                rigString(R.string.screen_fal_estimate, usd(amount))
            } else euro(quote.priceCents!!)
            quote.modelSelection?.let { selection ->
                Text(selection.label, color = Ink, fontWeight = FontWeight.Medium, modifier = Modifier.testTag("rig-selected-model"))
                Text(rigString(when (selection.reason) {
                    "specialist-motion" -> R.string.pair_reason_motion
                    "scene-replacement" -> R.string.pair_reason_scene
                    "comparative-quality" -> R.string.pair_reason_quality
                    "price-among-suitable" -> R.string.pair_reason_price
                    else -> R.string.pair_reason_compatible
                }), color = Muted, fontSize = 13.sp, modifier = Modifier.padding(top = 4.dp, bottom = 8.dp).testTag("rig-model-reason"))
            }
            Text(estimate,fontSize=26.sp,fontWeight=FontWeight.Bold,color=Accent)
            Text(rigString(R.string.screen_quote_duration, quote.durationSeconds),modifier=Modifier.padding(vertical=12.dp))
            if(quote.funding=="owner-provider") Text(rigString(R.string.screen_own_fal_charge),fontSize=13.sp,color=Muted)
            else Text(rigString(R.string.screen_credit_charge),fontSize=13.sp,color=Muted)
            if(quote.transferPolicy!=null) Row(verticalAlignment=Alignment.CenterVertically) { Checkbox(consent,{consent=it},enabled=!busy); Text(rigString(if (quote.funding == "owner-provider") R.string.screen_temporary_links else R.string.customer_temporary_links),fontSize=13.sp) }
            if(registration) Text(rigString(R.string.screen_device_confirmation_help),modifier=Modifier.padding(top=12.dp),fontSize=13.sp)
        }
    },confirmButton={TextButton(onClick=if(registration)register else confirm,enabled=!busy&&(quote.transferPolicy==null||consent)) { Text(if(registration)rigString(R.string.screen_set_up_device) else rigString(R.string.screen_confirm_generate)) }},dismissButton={TextButton(onClick=dismiss,enabled=!busy){Text(rigString(R.string.rig_back))}})
}
private fun seconds(ms: Long) = "%d:%02d".format(Locale.ROOT, ms/60000,(ms/1000)%60)
/** The legacy recent-job response has no timestamp. Never display raw server data as a date. */
internal fun historyDate(value: Any?, locale: Locale, zone: ZoneId = ZoneId.systemDefault()): String? {
    return try {
        val instant = when (value) {
            is Long -> Instant.ofEpochMilli(value)
            is String -> Instant.parse(value)
            else -> return null
        }
        DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT)
            .withLocale(locale).withZone(zone).format(instant)
    } catch (_: DateTimeException) {
        null
    }
}

@Composable private fun jobLabel(job: RigJob) = rigString(when (job.state) {
    "completed" -> R.string.screen_completed
    "failed" -> R.string.screen_failed
    "canceled" -> R.string.screen_canceled
    "queued" -> R.string.screen_queued
    "processing", "running" -> R.string.screen_processing
    "submitting" -> R.string.screen_submitting
    "needs_review" -> R.string.screen_status_review
    else -> R.string.screen_check_job_status
})
