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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.alpha
import androidx.compose.animation.core.animateFloat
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
import dev.andyarijs.rig.data.FIXED_MIN_SECONDS
import dev.andyarijs.rig.data.PHOTO_PRO
import dev.andyarijs.rig.data.PHOTO_STANDARD
import dev.andyarijs.rig.data.VIDEO_SWAP
import dev.andyarijs.rig.data.videoCount
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.stateDescription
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
    val testerCreditState by model.testerCredits.state.collectAsStateWithLifecycle()
    val billingState by model.billing.state.collectAsStateWithLifecycle()
    val billing = billingState.takeIf { it.userId == s.session?.userId } ?: dev.andyarijs.rig.billing.RigBillingState()
    val context = LocalContext.current
    var crop by remember(s.session?.userId, s.step) { mutableStateOf<String?>(null) }
    var startPhotoEdit by remember(s.session?.userId) { mutableStateOf<Boolean?>(null) }
    var account by remember(s.session?.userId) { mutableStateOf<AccountPage?>(null) }
    val privacyPage = Uri.parse(PRIVACY_URL).buildUpon().appendQueryParameter("lang", rigLocale().language).build()
    val openPrivacy: () -> Unit = {
        account = null
        runCatching { CustomTabsIntent.Builder().build().launchUrl(context, privacyPage) }
            .onFailure(model::showError)
    }
    val photoPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> uri?.let { model.select(it, "subject") } }
    val videoPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> uri?.let { model.select(it, "motion") } }
    val choosePhoto = { photoPicker.launch(arrayOf("image/jpeg", "image/png", "image/webp", "image/heic", "image/heif")) }
    val chooseVideo = { videoPicker.launch(arrayOf("video/mp4", "video/quicktime", "video/webm")) }
    val startPhotoName = rigString(R.string.screen_start_photo_filename)
    val shareTitle = rigString(R.string.screen_share_video)
    val saveStartPhoto = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("image/jpeg")) { uri -> uri?.let(model::saveStartPhoto) }
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("video/mp4")) { uri -> uri?.let { model.saveResult(it) } }
    BackHandler(s.step > RigFlowStep.START || s.showHistory || s.showCredits) {
        when {
            s.showHistory -> model.history(false)
            s.showCredits -> model.credits(false)
            s.step == RigFlowStep.RESULT -> model.step(RigFlowStep.START)
            else -> model.step(s.step - 1)
        }
    }
    val agents = s.session?.let { session -> key(session.userId) { rememberAgentControls(model, session.userId) } }
    CompositionLocalProvider(LocalAgentControls provides agents,
        LocalRigOwnerMessages provides (s.session?.funding == "owner-provider")) {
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
        val chat = model.chatWindow?.takeIf { it.visible && s.session != null }
        val compact = chat != null
        // Resize the whole workspace, including the sticky action, without replacing
        // its composition or scroll state. The browser may maximize or minimize.
        Scaffold(modifier = Modifier.fillMaxSize().background(Background)
            .rigChatSpace(chat).testTag("rig-workspace"), containerColor = Background, topBar = {
            Column(Modifier.statusBarsPadding().padding(horizontal = 20.dp, vertical = if (compact) 0.dp else 8.dp)) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text("RIG.", fontSize = 25.sp, fontWeight = FontWeight.Bold, color = Ink, modifier = Modifier.weight(1f))
                    RigLanguageMenu()
                    val balance = s.balanceVideos
                    if (s.ownProvider) {
                        RigOwnerBalance(s.providerBalance, s.providerBalanceLoading)
                    } else if (balance != null) {
                        val chip = rigVideos(balance)
                        val label = rigString(R.string.flow_balance_label, chip)
                        TextButton(onClick = { model.credits(true) }, modifier = Modifier.testTag("rig-balance")
                            .semantics { contentDescription = label }) { Text(chip) }
                    }
                    if (s.session != null || !s.busy) {
                        TextButton(onClick = { if (s.session == null) onLogin() else account = AccountPage.OVERVIEW }) {
                            Text(if (s.session == null) rigString(R.string.rig_sign_in) else rigString(R.string.rig_account))
                        }
                    }
                }
                s.session?.let { session ->
                    key(session.userId) {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween) {
                            RigAgentButton()
                            TextButton(onClick = { model.history(true) }, contentPadding = PaddingValues(0.dp)) {
                                Text(rigString(R.string.rig_history), color = Muted, fontSize = 13.sp)
                            }
                        }
                    }
                }
            }
        }, bottomBar = {
            if (!s.showHistory && !s.showCredits) Surface(color = Background, modifier = if (compact) Modifier.navigationBarsPadding() else Modifier.navigationBarsPadding().imePadding()) {
                Column(Modifier.padding(horizontal = 20.dp, vertical = if (compact) 6.dp else 20.dp).fillMaxWidth()) {
                    if (s.busy) {
                        Text(rigMessage(s.stage), color = Muted, fontSize = 13.sp, modifier = Modifier.padding(bottom = 10.dp))
                        if (s.progress == null) LinearProgressIndicator(Modifier.fillMaxWidth().padding(bottom = 12.dp))
                        else LinearProgressIndicator(progress = { s.progress!! / 100f }, modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp))
                    }
                    PrimaryAction(s, model, onLogin)
                }
            }
        }) { padding ->
            val screenScroll = remember(s.step, s.showHistory, s.showCredits) { ScrollState(0) }
            LaunchedEffect(s.error, screenScroll) { if (s.error != null && s.quote == null) screenScroll.animateScrollTo(0) }
            // After choosing a filter the next thing to do is adding a photo, at the top.
            LaunchedEffect(s.filter?.id) { if (s.filter != null && s.step == RigFlowStep.START) screenScroll.animateScrollTo(0) }
            Column(Modifier.fillMaxSize().padding(padding).verticalScroll(screenScroll).padding(horizontal = 20.dp)) {
                if (s.error != null && s.quote == null) Card(colors = CardDefaults.cardColors(containerColor = Color(0xff3c2727)), modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp)) {
                    Column(Modifier.padding(16.dp)) {
                        Text(rigMessage(s.error!!), color = Ink, modifier = Modifier.testTag("rig-error"))
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            TextButton(onClick = model::clearError) { Text(rigString(R.string.rig_close)) }
                            RigAgentHelpButton(error = s.error, step = s.step)
                        }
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
                    BuySheet(s, billing, model, onPurchase)
                } else when (s.step) {
                    RigFlowStep.START -> StartScreen(s, model, choosePhoto, chooseVideo, { crop = it }, { startPhotoEdit = it }, openPrivacy)
                    RigFlowStep.CHOOSE -> {
                        FlowHeader(2, R.string.flow_choose_title) { model.step(RigFlowStep.START) }
                        ChooseScreen(s, model, choosePhoto)
                    }
                    RigFlowStep.CONFIRM -> {
                        FlowHeader(3, R.string.flow_confirm_title) { model.step(RigFlowStep.CHOOSE) }
                        ConfirmScreen(s, model::consent, openPrivacy)
                    }
                    else -> ResultScreen(s, model, { job -> save.launch("RIG-${job?.id ?: "video"}.mp4") }) { file ->
                        runCatching {
                            val uri = FileProvider.getUriForFile(context, "dev.andyarijs.rig.files", file)
                            context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("video/mp4").putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), shareTitle))
                        }.onFailure(model::showError)
                    }
                }
                Spacer(Modifier.height(20.dp))
            }
        }
        if (s.quote != null) QuoteDialog(s.quote!!, s.quoteBalanceCents, s.needsRegistration, s.busy, s.error, model::closeQuote, onRegister, onConfirm, openPrivacy)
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
        crop?.let { target ->
            val source = if(target == "subject") s.subject else s.motion
            if (source != null) NativeCropDialog(source = source, framePositionMs = if (target == "subject") 0 else s.startMs,
                initialCrop = if(target == "subject") s.subjectCrop else s.motionCrop,
                suggestPortrait = false,
                onDismiss = { crop = null }, onApply = { model.crop(target == "subject", it); crop = null })
        }
    }
    }
}

/** The single sticky main action, as in the web footer. */
@Composable
private fun PrimaryAction(s: RigScreenState, model: RigViewModel, onLogin: () -> Unit) {
    val (label, enabled, action) = when {
        s.pendingSubmission -> Triple(rigString(R.string.rig_check_status), !s.busy, model::checkSubmission)
        s.step == RigFlowStep.START -> when {
            s.session == null && s.busy -> Triple(rigString(R.string.rig_wait), false, {})
            s.session == null -> Triple(rigString(R.string.rig_sign_in), true, onLogin)
            !s.canStartNewProject -> Triple(rigString(R.string.flow_not_available), false, {})
            else -> Triple(rigString(R.string.flow_continue), !s.busy && s.filesReady) { model.step(RigFlowStep.CHOOSE) }
        }
        s.step == RigFlowStep.CHOOSE -> Triple(rigString(R.string.flow_continue), s.canContinueChoose) { model.step(RigFlowStep.CONFIRM) }
        s.step == RigFlowStep.CONFIRM -> when {
            s.busy -> Triple(rigString(R.string.flow_preparing), false, {})
            s.balanceTooLow -> Triple(rigString(R.string.flow_buy), s.enabled, model::buyVideos)
            else -> Triple(rigString(R.string.flow_make), s.enabled && s.consent && !s.openJob, model::prepareQuote)
        }
        s.job?.terminal == false -> Triple(rigString(R.string.flow_check_job), !s.busy, model::checkStatus)
        else -> Triple(rigString(R.string.flow_another), !s.busy && !s.openJob, model::newVideo)
    }
    Button(enabled = enabled, onClick = action, modifier = Modifier.fillMaxWidth().height(56.dp).testTag("rig-primary"),
        shape = RoundedCornerShape(16.dp)) { Text(label, fontSize = 17.sp, fontWeight = FontWeight.SemiBold) }
}

@Composable
private fun StartScreen(s: RigScreenState, model: RigViewModel, choosePhoto: () -> Unit, chooseVideo: () -> Unit, crop: (String) -> Unit,
    startPhoto: (Boolean) -> Unit, openPrivacy: () -> Unit) {
    Spacer(Modifier.height(24.dp))
    Text(rigString(R.string.flow_start_title), color = Ink, fontWeight = FontWeight.Bold, fontSize = 34.sp, lineHeight = 40.sp)
    Text(rigString(R.string.flow_start_body), color = Muted, fontSize = 16.sp, lineHeight = 24.sp, modifier = Modifier.padding(top = 12.dp))
    Row(Modifier.fillMaxWidth().padding(top = 24.dp, bottom = if (s.filter == null) 24.dp else 0.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        PickTile(s.subject, rigString(R.string.flow_choose_photo), rigString(R.string.flow_other_photo), !s.busy, choosePhoto,
            Modifier.weight(1f).testTag("rig-pick-photo"), s.subjectCrop, 0)
        PickTile(s.motion, rigString(R.string.flow_choose_video), rigString(R.string.flow_other_video), !s.busy, chooseVideo,
            Modifier.weight(1f).testTag("rig-pick-video"), s.motionCrop, s.startMs)
    }
    s.filter?.let { Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) { FilterCredit(it) } }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (s.subject != null) TextButton(onClick = { crop("subject") }, enabled = !s.busy) { Text(rigString(R.string.flow_crop_photo)) }
        if (s.motion != null) TextButton(onClick = { crop("motion") }, enabled = !s.busy) { Text(rigString(R.string.flow_crop_video)) }
    }
    val showEditPhoto = s.startPhotoOffer.canEdit && s.subject?.isVideo == false
    if (s.startPhotoOffer.canCreate || showEditPhoto) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (s.startPhotoOffer.canCreate) TextButton(onClick = { startPhoto(false) }, enabled = !s.busy) {
            Text(rigString(R.string.screen_create_character))
        }
        if (showEditPhoto) TextButton(onClick = { startPhoto(true) }, enabled = !s.busy) {
            Text(rigString(R.string.screen_edit_photo))
        }
    }
    Text(rigString(R.string.flow_photo_tip), color = Muted, fontSize = 14.sp, lineHeight = 20.sp, modifier = Modifier.padding(top = 8.dp, bottom = 16.dp))
    FilterGallery(s, model)
    StartExamples()
    if (s.session == null) TextButton(onClick = openPrivacy,
        modifier = Modifier.testTag("rig-start-privacy")) { Text(rigString(R.string.rig_privacy), color = Muted, fontSize = 13.sp) }
}

@Composable
private fun PickTile(source: NativeMediaSource?, choose: String, change: String, enabled: Boolean, onClick: () -> Unit,
    modifier: Modifier, crop: NormalizedCrop, frameMs: Long) {
    Column(modifier) {
        Surface(onClick = onClick, enabled = enabled, shape = RoundedCornerShape(18.dp), color = Surface,
            border = BorderStroke(1.dp, Border), modifier = Modifier.fillMaxWidth().height(190.dp)) {
            if (source == null) Box(contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("+", fontSize = 32.sp, color = Accent)
                    Text(choose, color = Ink, fontWeight = FontWeight.SemiBold)
                }
            } else MediaThumbnail(source, frameMs, Modifier.fillMaxSize(), crop)
        }
        if (source != null) TextButton(onClick = onClick, enabled = enabled, modifier = Modifier.align(Alignment.CenterHorizontally)) {
            Text(change, fontSize = 13.sp)
        }
    }
}

@Composable
private fun FlowHeader(step: Int, title: Int, onBack: () -> Unit) {
    val back = rigString(R.string.flow_previous_step)
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 8.dp)) {
        IconButton(onClick = onBack, modifier = Modifier.semantics { contentDescription = back }) {
            Text("‹", fontSize = 26.sp, color = Ink, modifier = Modifier.clearAndSetSemantics {})
        }
        Text(rigString(R.string.flow_step, step), color = Muted, fontSize = 14.sp)
    }
    Progress(step)
    Text(rigString(title), color = Ink, fontSize = 28.sp, fontWeight = FontWeight.Bold, lineHeight = 34.sp,
        modifier = Modifier.padding(bottom = 20.dp))
}

private fun clock(ms: Long): String { val t = (ms + 500) / 1000; return "%d:%02d".format(Locale.ROOT, t / 60, t % 60) }

@Composable
private fun ChooseScreen(s: RigScreenState, model: RigViewModel, choosePhoto: () -> Unit) {
    val photo = s.mode == MODE_PHOTO
    Column(Modifier.selectableGroup()) {
        ModeCard(rigString(R.string.flow_mode_photo), rigString(R.string.flow_mode_photo_help), photo,
            !s.busy && s.photoOffered, "rig-mode-photo") { model.mode(MODE_PHOTO) }
        ModeCard(rigString(R.string.flow_mode_video), rigString(R.string.flow_mode_video_help), !photo,
            !s.busy && s.offered(VIDEO_SWAP), "rig-mode-video") { model.mode(MODE_VIDEO) }
    }
    if (!photo) {
        val face by model.swapFace.collectAsStateWithLifecycle()
        face?.takeIf { it.subject == s.subject && it.crop == s.subjectCrop }?.let { SwapFaceVerdict(it, !s.busy, choosePhoto) }
    }
    when (val issue = s.swapIssue) {
        RigSwapIssue.TooSmall -> Text(rigString(R.string.flow_swap_too_small), color = Ink, fontSize = 14.sp,
            modifier = Modifier.padding(bottom = 12.dp).testTag("rig-mode-issue"))
        is RigSwapIssue.FrameRate -> Text(rigString(R.string.flow_swap_fps, issue.fps), color = Ink, fontSize = 14.sp,
            modifier = Modifier.padding(bottom = 12.dp).testTag("rig-mode-issue"))
        null -> {}
    }
    val motion = s.motion
    val valid = motion != null && motion.durationMs >= FIXED_MIN_SECONDS * 1000L
    val end = s.startMs + s.duration * 1000L
    Row(Modifier.fillMaxWidth().padding(top = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(rigString(R.string.flow_fragment), color = Ink, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(end = 10.dp))
        Text(if (valid) rigString(R.string.flow_fragment_range, clock(s.startMs), clock(end), s.duration.toString()) else "—",
            color = Muted, fontSize = 14.sp, modifier = Modifier.testTag("rig-fragment-length"))
    }
    val total = (motion?.durationMs ?: 0L).toFloat().coerceAtLeast(1f)
    val trim = rigString(R.string.flow_fragment_trim)
    RangeSlider(
        value = s.startMs.toFloat().coerceIn(0f, total)..end.toFloat().coerceIn(0f, total),
        onValueChange = { range ->
            val start = range.start.toLong()
            val last = range.endInclusive.toLong()
            if (start != s.startMs) model.fragmentStart(start) else if (last != end) model.fragmentEnd(last)
        },
        enabled = valid && !s.busy, valueRange = 0f..total,
        modifier = Modifier.fillMaxWidth().testTag("rig-fragment").semantics { contentDescription = trim },
    )
    if (photo) {
        Text(rigString(R.string.flow_quality), color = Ink, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 20.dp))
        val pro = s.tier == TIER_PRO
        val tierName = rigString(if (pro) R.string.flow_pro else R.string.flow_standard)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(rigString(R.string.flow_standard), color = Muted, fontSize = 14.sp, modifier = Modifier.clearAndSetSemantics {})
            Slider(if (pro) 1f else 0f, { model.tier(if (it >= .5f) TIER_PRO else TIER_STANDARD) },
                enabled = !s.busy && s.offered(PHOTO_STANDARD) && s.offered(PHOTO_PRO), valueRange = 0f..1f, steps = 0,
                modifier = Modifier.weight(1f).padding(horizontal = 12.dp).testTag("rig-quality")
                    .semantics { stateDescription = tierName })
            Text(rigString(R.string.flow_pro), color = Muted, fontSize = 14.sp, modifier = Modifier.clearAndSetSemantics {})
        }
        Text(rigString(R.string.flow_quality_cost, tierName, rigVideos(s.costVideos.toLong())), color = Muted, fontSize = 14.sp,
            modifier = Modifier.testTag("rig-quality-cost"))
    }
}

@Composable
private fun ModeCard(title: String, subtitle: String, selected: Boolean, enabled: Boolean, tag: String, onClick: () -> Unit) {
    Surface(color = if (selected) Color(0xff1d2c26) else Surface, shape = RoundedCornerShape(18.dp),
        border = BorderStroke(if (selected) 2.dp else 1.dp, if (selected) Accent else Border),
        modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp).testTag(tag)
            .selectable(selected = selected, enabled = enabled, role = Role.RadioButton, onClick = onClick)) {
        Column(Modifier.padding(18.dp)) {
            Text(title, fontWeight = FontWeight.SemiBold, fontSize = 17.sp, color = if (enabled || selected) Ink else Muted)
            Text(subtitle, color = Muted, fontSize = 14.sp, lineHeight = 20.sp, modifier = Modifier.padding(top = 4.dp))
        }
    }
}

@Composable
private fun ConfirmScreen(s: RigScreenState, consent: (Boolean) -> Unit, openPrivacy: () -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        listOf(Triple(s.subject, s.subjectCrop, R.string.flow_your_photo), Triple(s.motion, s.motionCrop, R.string.flow_your_video))
            .forEach { (source, crop, caption) ->
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                    if (source != null) MediaThumbnail(source, if (source.isVideo) s.startMs else 0, Modifier.fillMaxWidth().height(180.dp), crop)
                    Text(rigString(caption), color = Muted, fontSize = 13.sp, modifier = Modifier.padding(top = 6.dp))
                }
            }
    }
    val photo = s.mode == MODE_PHOTO
    Column(Modifier.padding(vertical = 18.dp)) {
        SummaryRow(R.string.flow_summary_mode, rigString(if (photo) R.string.flow_mode_photo else R.string.flow_mode_video))
        if (photo) SummaryRow(R.string.flow_quality, rigString(if (s.tier == TIER_PRO) R.string.flow_pro else R.string.flow_standard))
        SummaryRow(R.string.flow_summary_length, rigString(R.string.flow_seconds, s.duration.toString()))
    }
    Text(if (s.ownProvider) rigString(R.string.flow_cost_own_fal) else rigString(R.string.flow_cost, rigVideos(s.costVideos.toLong())),
        color = Accent, fontSize = 18.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.testTag("rig-confirm-cost"))
    Row(verticalAlignment = Alignment.Top, modifier = Modifier.padding(top = 16.dp)) {
        Checkbox(s.consent, consent, enabled = !s.busy, modifier = Modifier.testTag("rig-consent"))
        Column {
            Text(rigString(R.string.flow_consent), color = Ink, fontSize = 14.sp, lineHeight = 20.sp, modifier = Modifier.padding(top = 12.dp))
            TextButton(onClick = openPrivacy, contentPadding = PaddingValues(0.dp)) { Text(rigString(R.string.flow_privacy), fontSize = 13.sp) }
        }
    }
}

@Composable
private fun SummaryRow(label: Int, value: String) {
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        Text(rigString(label), color = Muted, modifier = Modifier.weight(1f))
        Text(value, color = Ink, fontWeight = FontWeight.Medium)
    }
}

@Composable
private fun ResultScreen(s: RigScreenState, model: RigViewModel, save: (RigJob?) -> Unit, share: (java.io.File) -> Unit) {
    val job = s.job
    val title = when {
        job?.completed == true -> R.string.flow_result_ready
        job?.state == "failed" || job?.state == "canceled" -> R.string.flow_result_failed
        job != null -> R.string.flow_result_making
        else -> R.string.flow_result_title
    }
    Text(rigString(title), color = Ink, fontSize = 28.sp, fontWeight = FontWeight.Bold, lineHeight = 34.sp,
        modifier = Modifier.padding(top = 24.dp).testTag("rig-result-title"))
    Text(if (job == null) rigString(R.string.screen_check_job) else jobLabel(job), color = Muted, fontSize = 15.sp,
        modifier = Modifier.padding(top = 6.dp, bottom = 16.dp).testTag("rig-result-status"))
    val file = s.result
    if (file != null) {
        NativeVideo(Uri.fromFile(file), 0, { _, _ -> }, Modifier.fillMaxWidth().height(360.dp))
        Row(Modifier.fillMaxWidth().padding(vertical = 16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            OutlinedButton(onClick = { save(job) }, modifier = Modifier.weight(1f)) { Text(rigString(R.string.flow_save_video)) }
            OutlinedButton(onClick = { share(file) }, modifier = Modifier.weight(1f)) { Text(rigString(R.string.flow_share)) }
        }
        Text(rigString(R.string.flow_result_ready_help), color = Muted)
    } else if (job?.terminal == false && job.state != "failed") {
        DitherWaiting(Modifier.fillMaxWidth().height(360.dp))
    } else Surface(shape = RoundedCornerShape(18.dp), color = Surface, border = BorderStroke(1.dp, Border),
        modifier = Modifier.fillMaxWidth().height(240.dp)) {
        Box(contentAlignment = Alignment.Center) { Text(rigString(R.string.flow_result_empty), color = Muted) }
    }
    if (job?.terminal == false && job.state != "failed") {
        LinearProgressIndicator(Modifier.fillMaxWidth().padding(vertical = 24.dp))
        Text(rigString(R.string.flow_result_making_help), color = Muted, lineHeight = 22.sp)
        Text(rigString(R.string.screen_lock_screen_help), color = Muted, lineHeight = 22.sp, modifier = Modifier.padding(top = 8.dp))
    }
    if (job?.state == "failed") {
        Text(rigFailure(job, R.string.screen_result_failed), color = Muted, modifier = Modifier.padding(top = 16.dp))
        RigAgentHelpButton(job = job, step = RigFlowStep.RESULT)
        val ready = job.raw.opt("refundConfirmed") == true
        val hasSeparateReason = job.raw.has("failureReason") || ready && job.raw.optString("failureCode") in
            setOf("generation_capacity", "provider_subject_not_detected", "provider_input_unavailable", "provider_billing_locked")
        if (hasSeparateReason && job.raw.optString("funding", "credits") != "owner-provider") {
            Text(rigString(if (ready) R.string.flow_refund_done else R.string.prompt_refund_pending), color = Ink)
        }
    }
    if (job?.completed == true) TextButton(onClick = model::openVideoReport,
        enabled = !s.busy, modifier = Modifier.testTag("rig-report-video")) {
        Text(rigString(R.string.rig_report), color = Muted, fontSize = 13.sp)
    }
}

/** Buy sheet: packages counted in videos; payment stays Google Play. */
@Composable
private fun BuySheet(s: RigScreenState, billing: dev.andyarijs.rig.billing.RigBillingState, model: RigViewModel, onPurchase: (String) -> Unit) {
    val owner = s.session?.funding == "owner-provider"
    PageTitle(if (billing.licenseTest) rigString(R.string.screen_play_test) else rigString(R.string.flow_buy), when {
        billing.licenseTest -> rigString(if (owner) R.string.screen_play_test_help else R.string.customer_play_test_help)
        owner -> rigString(R.string.screen_wallet_owner_help)
        else -> rigString(R.string.flow_buy_explanation)
    }, { model.credits(false) })
    s.balanceVideos?.let { Text(rigString(R.string.flow_buy_balance, rigVideos(it)), color = Ink, modifier = Modifier.padding(bottom = 12.dp).testTag("rig-buy-balance")) }
    if (!owner || billing.licenseTest) {
        Text(rigMessage(billing.message), color = Muted, modifier = Modifier.padding(bottom = 16.dp))
        billing.packages.forEach { pack ->
            val videos = videoCount(pack.creditsCents)
            if (videos >= 1) ChoiceCard(rigString(R.string.flow_package, rigVideos(videos), pack.formattedPrice),
                rigString(R.string.screen_via_play, pack.formattedPrice), false, { onPurchase(pack.productId) }, enabled = billing.available && !billing.loading)
        }
        if (!owner) Text(rigString(R.string.flow_refund_note), color = Muted, fontSize = 13.sp, modifier = Modifier.padding(vertical = 8.dp))
        TextButton(onClick = { model.credits(true) }, enabled = !billing.loading) { Text(rigString(R.string.screen_check_purchase)) }
        if (billing.loading) CircularProgressIndicator(Modifier.size(24.dp))
    }
    s.session?.takeIf { it.funding != "owner-provider" }?.let { current ->
        TextButton(onClick = { model.testerCredits.open(current) }, modifier = Modifier.testTag("rig-credits-test-code")) {
            Text(rigString(R.string.rig_use_test_code))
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
                            Text(rigVideos(videoCount(creditsCents)), fontSize = 20.sp)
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

@Composable private fun Progress(step: Int) { Row(Modifier.fillMaxWidth().padding(top = 12.dp, bottom = 20.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) { repeat(3) { n -> Box(Modifier.weight(1f).height(4.dp).background(if(n < step) Accent else Border, RoundedCornerShape(2.dp))) } } }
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
/** Two fixed examples on the start screen; the same videos as the website. */
@Composable
private fun StartExamples() {
    Text(rigString(R.string.flow_examples_title), color = Ink, fontWeight = FontWeight.Bold, fontSize = 18.sp,
        modifier = Modifier.padding(top = 28.dp, bottom = 12.dp))
    Row(Modifier.fillMaxWidth().testTag("rig-start-examples"), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        ExampleCard(R.raw.rig_voorbeeld_op_je_foto, rigString(R.string.flow_example_photo_label),
            rigString(R.string.flow_mode_photo), rigString(R.string.flow_mode_photo_help), Modifier.weight(1f))
        ExampleCard(R.raw.rig_voorbeeld_in_de_video, rigString(R.string.flow_example_video_label),
            rigString(R.string.flow_mode_video), rigString(R.string.flow_mode_video_help), Modifier.weight(1f))
    }
    Text(rigString(R.string.flow_examples_note), color = Muted, fontSize = 12.sp, lineHeight = 16.sp, modifier = Modifier.padding(top = 10.dp))
}

@Composable
private fun ExampleCard(rawId: Int, label: String, title: String, help: String, modifier: Modifier) {
    Column(modifier) {
        LoopingVideo(Uri.parse("android.resource://${LocalContext.current.packageName}/$rawId"), Modifier.fillMaxWidth().aspectRatio(9f / 16f).clip(RoundedCornerShape(12.dp))
            .background(Color(0xFF07090A)).clearAndSetSemantics { contentDescription = label })
        Text(title, color = Ink, fontWeight = FontWeight.Bold, fontSize = 13.sp, modifier = Modifier.padding(top = 8.dp))
        Text(help, color = Muted, fontSize = 13.sp, lineHeight = 18.sp)
    }
}

/** Muted, looping, no controls. The player exists only while the screen is started. */
@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
@Composable
internal fun LoopingVideo(uri: Uri, modifier: Modifier) {
    val context = LocalContext.current
    var player by remember(uri) { mutableStateOf<ExoPlayer?>(null) }
    LifecycleStartEffect(uri) {
        val active = ExoPlayer.Builder(context).build().apply {
            setMediaItem(MediaItem.fromUri(uri))
            volume = 0f
            repeatMode = androidx.media3.common.Player.REPEAT_MODE_ONE
            playWhenReady = true
            prepare()
        }
        player = active
        onStopOrDispose { player = null; active.release() }
    }
    AndroidView(factory = { PlayerView(it).apply { useController = false
        resizeMode = androidx.media3.ui.AspectRatioFrameLayout.RESIZE_MODE_ZOOM; this.player = player } },
        update = { it.player = player }, modifier = modifier)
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
        // Results last a few seconds. At the end the controls would return over the last frame and stay.
        active.repeatMode = androidx.media3.common.Player.REPEAT_MODE_ONE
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
        AndroidView(factory = { PlayerView(controlContext).apply { this.player=player; useController=true; setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING)
            // Only play and the time bar, and gone soon after a tap: the default five seconds is a whole result.
            controllerShowTimeoutMs = 1_500
            setShowRewindButton(false); setShowFastForwardButton(false); setShowPreviousButton(false); setShowNextButton(false)
            findViewById<android.view.View>(androidx.media3.ui.R.id.exo_settings)?.visibility = android.view.View.GONE
        } },update={it.player=player},modifier=modifier)
    }
}
@Composable private fun QuoteDialog(quote: RigQuote, balanceCents: Long?, registration: Boolean, busy: Boolean, error: String?,
    dismiss: () -> Unit, register: () -> Unit, confirm: () -> Unit, openPrivacy: () -> Unit) {
    val scroll = rememberScrollState()
    LaunchedEffect(error) { if (error != null) scroll.scrollTo(0) }
    AlertDialog(onDismissRequest = { if (!busy) dismiss() },
        title = { Text(rigString(if (quote.quality == VIDEO_SWAP) R.string.flow_mode_video else R.string.flow_mode_photo)) },
        text = {
            Column(Modifier.verticalScroll(scroll)) {
                if (error != null) Text(rigMessage(error), color = MaterialTheme.colorScheme.error,
                    modifier = Modifier.padding(bottom = 12.dp).testTag("rig-quote-error").semantics { liveRegion = LiveRegionMode.Polite })
                if (error != null) RigAgentHelpButton(error = error, step = RigFlowStep.CONFIRM)
                val message = when {
                    quote.funding == "owner-provider" -> rigString(R.string.flow_quote_own_fal,
                        usd(BigDecimal.valueOf(quote.raw.getLong("providerEstimateUsdMicros"), 6)), kotlin.math.ceil(quote.durationSeconds).toInt())
                    balanceCents != null -> rigString(R.string.flow_quote_cost, rigVideos(quote.videos ?: 0), rigVideos(videoCount(balanceCents)))
                    else -> rigString(R.string.flow_quote_test, rigVideos(quote.videos ?: 0))
                }
                Text(message, color = Ink, modifier = Modifier.testTag("rig-quote-message"))
                if (registration) Text(rigString(R.string.screen_device_confirmation_help), modifier = Modifier.padding(top = 12.dp), fontSize = 13.sp)
                TextButton(onClick = openPrivacy, contentPadding = PaddingValues(0.dp), modifier = Modifier.padding(top = 8.dp)) {
                    Text(rigString(R.string.flow_quote_privacy), fontSize = 13.sp)
                }
            }
        },
        confirmButton = { TextButton(onClick = if (registration) register else confirm, enabled = !busy,
            modifier = Modifier.testTag("rig-start-video")) {
            Text(if (registration) rigString(R.string.screen_set_up_device) else rigString(R.string.flow_start_video))
        } },
        dismissButton = { TextButton(onClick = dismiss, enabled = !busy) { Text(rigString(R.string.rig_close)) } })
}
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

private val BadBackground = Color(0xff3a1214)
private val BadBorder = Color(0xffff5a5f)
private val BadInk = Color(0xffffd7d8)
private val GoodBackground = Color(0xff12301f)

/** 0–100 for people: square root of the Laplacian variance, 600 and above is 100. */
private fun faceScore(sharpness: Double): Int = (kotlin.math.sqrt(sharpness.coerceAtLeast(0.0) / 600.0) * 100).roundToInt().coerceIn(0, 100)

@Composable
internal fun SwapFaceVerdict(check: SwapFaceCheck, enabled: Boolean, choosePhoto: () -> Unit) {
    val result = check.result
    val good = result is SwapFaceResult.Usable
    val neutral = !check.checked
    val color = when { neutral -> Muted; good -> Accent; else -> BadBorder }
    val label = rigString(when {
        neutral -> R.string.flow_face_checking
        result is SwapFaceResult.Usable -> R.string.flow_face_good
        result is SwapFaceResult.Blurry -> R.string.flow_face_blurry
        result == SwapFaceResult.NoFace -> R.string.flow_face_missing
        else -> R.string.flow_face_unknown
    })
    val sharpness = when (result) { is SwapFaceResult.Usable -> result.sharpness; is SwapFaceResult.Blurry -> result.sharpness; else -> 0.0 }
    val score = faceScore(sharpness)
    val needed = faceScore(SWAP_FACE_MIN_SHARPNESS) / 100f
    Surface(color = when { neutral -> Surface; good -> GoodBackground; else -> BadBackground }, shape = RoundedCornerShape(14.dp),
        border = BorderStroke(2.dp, if (neutral) Border else color),
        modifier = Modifier.fillMaxWidth().padding(top = 4.dp, bottom = 12.dp)
            .testTag(when { neutral -> "rig-face-checking"; good -> "rig-face-good"; else -> "rig-face-bad" })) {
        Column {
        Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(44.dp).background(color, androidx.compose.foundation.shape.CircleShape), contentAlignment = Alignment.Center) {
                Text(when { neutral -> "…"; good -> "✓"; else -> "✗" }, color = Background, fontSize = 26.sp, fontWeight = FontWeight.Bold)
            }
            Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                Row(verticalAlignment = Alignment.Bottom) {
                    if (!neutral) Text("$score", color = color, fontSize = 24.sp, fontWeight = FontWeight.Bold,
                        modifier = Modifier.padding(end = 6.dp).testTag("rig-face-score"))
                    Text(label, color = if (neutral) Muted else Ink, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                }
                // Score bar with a white tick at the minimum.
                Box(Modifier.fillMaxWidth().padding(top = 6.dp).height(8.dp).background(Border, RoundedCornerShape(4.dp))) {
                    if (!neutral) Box(Modifier.fillMaxWidth(score / 100f).height(8.dp).background(color, RoundedCornerShape(4.dp)))
                    if (!neutral) Box(Modifier.fillMaxWidth(needed).height(8.dp)) { Box(Modifier.align(Alignment.CenterEnd).width(2.dp).height(8.dp).background(Ink)) }
                }
            }
        }
        if (!neutral && !good) OutlinedButton(onClick = choosePhoto, enabled = enabled, border = BorderStroke(1.5.dp, BadBorder),
            modifier = Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, bottom = 12.dp).testTag("rig-face-change")) {
            Text(rigString(R.string.flow_face_change), color = BadBorder, fontWeight = FontWeight.Bold)
        }
        }
    }
}

private val BAYER_4 = floatArrayOf(0f, 8f, 2f, 10f, 12f, 4f, 14f, 6f, 3f, 11f, 1f, 9f, 15f, 7f, 13f, 5f)

/** While the video is being made: a quiet, slowly moving ordered-dither pattern in the accent colour. */
@Composable
private fun DitherWaiting(modifier: Modifier) {
    val phase by androidx.compose.animation.core.rememberInfiniteTransition(label = "dither").animateFloat(
        0f, (2 * Math.PI).toFloat(),
        androidx.compose.animation.core.infiniteRepeatable(androidx.compose.animation.core.tween(8000, easing = androidx.compose.animation.core.LinearEasing)),
        label = "dither-phase")
    Box(modifier.clip(RoundedCornerShape(18.dp)).background(Surface).border(1.dp, Border, RoundedCornerShape(18.dp))) {
        Canvas(Modifier.fillMaxSize().testTag("rig-result-dither")) {
            val cell = 6.dp.toPx()
            val cols = (size.width / cell).toInt() + 1
            val rows = (size.height / cell).toInt() + 1
            val dot = androidx.compose.ui.geometry.Size(cell * 0.4f, cell * 0.4f)
            for (y in 0 until rows) for (x in 0 until cols) {
                val nx = x.toFloat() / cols
                val ny = y.toFloat() / rows
                val wave = 0.5f + 0.25f * kotlin.math.sin(nx * 4f + ny * 2f + phase) + 0.25f * kotlin.math.cos(ny * 5f - nx * 1.5f - phase)
                // Only the brighter half of the wave draws, so most of the block stays empty.
                if (wave * 0.55f > (BAYER_4[(y % 4) * 4 + x % 4] + 0.5f) / 16f)
                    drawRect(Accent.copy(alpha = 0.03f + 0.15f * wave * wave), androidx.compose.ui.geometry.Offset(x * cell, y * cell), dot)
            }
        }
    }
}
