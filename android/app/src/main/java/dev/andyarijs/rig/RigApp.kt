@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
package dev.andyarijs.rig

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
import dev.andyarijs.rig.data.RigJob
import dev.andyarijs.rig.data.RigQuote
import dev.andyarijs.rig.data.ACCOUNT_DELETION_REQUEST
import dev.andyarijs.rig.data.REPORT_DETAILS_LIMIT
import dev.andyarijs.rig.data.RigContentReportReason
import dev.andyarijs.rig.media.*
import kotlinx.coroutines.delay
import java.math.BigDecimal
import java.math.RoundingMode
import java.util.Currency
import androidx.compose.ui.platform.testTag
import java.util.Locale
import java.text.NumberFormat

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
internal fun euro(cents: Long) = NumberFormat.getCurrencyInstance(Locale.forLanguageTag("nl-BE")).format(cents / 100.0)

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
    val openPrivacy: () -> Unit = {
        account = null
        runCatching { CustomTabsIntent.Builder().build().launchUrl(context, Uri.parse(PRIVACY_URL)) }
            .onFailure(model::showError)
    }
    var referenceTarget by remember { mutableStateOf("face") }
    val ownPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> uri?.let { model.select(it, "subject") } }
    val motionPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> uri?.let { model.select(it, "motion") } }
    val referencePicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> uri?.let { model.select(it, referenceTarget) } }
    val saveStartPhoto = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("image/jpeg")) { uri -> uri?.let(model::saveStartPhoto) }
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("video/mp4")) { uri -> uri?.let { model.saveResult(it) } }
    BackHandler(s.step > 0 || s.showHistory || s.showCredits || options) {
        when { options -> options = false; s.showHistory -> model.history(false); s.showCredits -> model.credits(false); s.step == 4 -> model.step(0); else -> model.step(s.step - 1) }
    }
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
                    { saveStartPhoto.launch("rig-startfoto.jpg") },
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
                        Text(s.stage, color = Muted, fontSize = 13.sp, modifier = Modifier.padding(bottom = 10.dp))
                        if (s.progress == null) LinearProgressIndicator(Modifier.fillMaxWidth().padding(bottom = 12.dp))
                        else LinearProgressIndicator(progress = { s.progress!! / 100f }, modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp))
                    }
                    val label = if (s.pendingSubmission) rigString(R.string.rig_check_status) else when (s.step) {
                        0 -> rigString(R.string.rig_make_video)
                        1, 2 -> rigString(R.string.rig_continue_flow)
                        3 -> if (s.session == null) rigString(R.string.rig_sign_in_quote) else rigString(R.string.rig_view_price)
                        else -> if (s.job?.terminal == false) rigString(R.string.rig_check_status) else rigString(R.string.rig_another_video)
                    }
                    val enabled = !s.busy && (s.pendingSubmission || when (s.step) {
                        1 -> s.subject != null && s.motion != null
                        2 -> s.placementAvailable && s.fragmentIssue == null
                        3 -> s.prompt.isNotBlank() && s.placementAvailable
                        else -> true
                    })
                    if (s.step == 4 && s.fullAvailable && !s.pendingSubmission) {
                        TextButton(onClick = model::continueFull, enabled = enabled, modifier = Modifier.align(Alignment.CenterHorizontally)) {
                            Text("Volledige versie maken")
                        }
                    } else Button(enabled = enabled, onClick = {
                        if (s.pendingSubmission) model.checkSubmission() else when (s.step) {
                            0, 1, 2 -> model.step(s.step + 1)
                            3 -> if (s.session == null) onLogin() else model.prepareQuote()
                            else -> if (s.job?.terminal == false) model.checkStatus() else model.newVideo()
                        }
                    }, modifier = Modifier.fillMaxWidth().height(56.dp), shape = RoundedCornerShape(16.dp)) { Text(label, fontSize = 17.sp, fontWeight = FontWeight.SemiBold) }
                }
            }
        }) { padding ->
            val screenScroll = key(s.step, s.showHistory, s.showCredits) { rememberScrollState() }
            Column(Modifier.fillMaxSize().padding(padding).verticalScroll(screenScroll).padding(horizontal = 20.dp)) {
                if (s.error != null) Card(colors = CardDefaults.cardColors(containerColor = Color(0xff3c2727)), modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp)) {
                    Column(Modifier.padding(16.dp)) { Text(s.error!!, color = Ink); TextButton(onClick = model::clearError) { Text(rigString(R.string.rig_close)) } }
                }
                if (s.showHistory) {
                    PageTitle(rigString(R.string.rig_history), "Je laatste opdracht bij RIG.", onBack = { model.history(false) })
                    if (s.history.isEmpty() && !s.busy) Text("Je hebt nog geen video om te bekijken.", color = Muted)
                    s.history.forEach { job -> ChoiceCard("Video · ${jobLabel(job)}", job.raw.optString("createdAt").takeIf { it.isNotBlank() } ?: "Open je opdracht", null, { model.open(job) }) }
                } else if (s.showCredits) {
                    PageTitle(if (billing.licenseTest) "Google Play-betaaltest" else rigString(R.string.rig_wallet), when {
                        billing.licenseTest -> "Deze aankoop zet testtegoed op je testaccount. Je Fal-saldo en je gewone RIG-tegoed blijven apart."
                        s.session?.funding == "owner-provider" -> "Je video’s gebruiken je eigen Fal-account."
                        else -> "Je ziet de prijs vóór je een video bevestigt."
                    }, { model.credits(false) })
                    if (s.session?.funding != "owner-provider" || billing.licenseTest) {
                        Text(billing.message, color = Muted, modifier = Modifier.padding(bottom = 16.dp))
                        billing.packages.forEach { pack -> ChoiceCard(
                            euro(pack.creditsCents) + if (billing.licenseTest) " testtegoed" else " RIG-tegoed",
                            pack.formattedPrice + " via Google Play", false, { onPurchase(pack.productId) }, enabled = billing.available && !billing.loading) }
                        TextButton(onClick = { model.credits(true) }, enabled = !billing.loading) { Text("Aankoopstatus controleren") }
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
                        Text(rigString(R.string.rig_intro_title), color = Ink, fontWeight = FontWeight.Bold, fontSize = 36.sp, lineHeight = 42.sp)
                        Text(rigString(R.string.rig_intro_body), color = Muted, fontSize = 16.sp, lineHeight = 24.sp, modifier = Modifier.padding(top = 20.dp))
                        Row(Modifier.fillMaxWidth().padding(vertical = 36.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            StartCard("01", rigString(R.string.rig_your_image), Modifier.weight(1f))
                            StartCard("02", rigString(R.string.rig_motion), Modifier.weight(1f))
                            StartCard("03", rigString(R.string.rig_your_video), Modifier.weight(1f))
                        }
                        Text(rigString(R.string.rig_price_intro), color = Accent, fontSize = 14.sp)
                        if (s.session == null) TextButton(onClick = openPrivacy,
                            modifier = Modifier.testTag("rig-start-privacy")) { Text(rigString(R.string.rig_privacy), color = Muted, fontSize = 13.sp) }
                    }
                    1 -> {
                        Progress(1)
                        PageTitle(rigString(R.string.rig_choose_image), rigString(R.string.rig_image_help), { model.step(0) })
                        MediaCard(rigString(R.string.rig_your_image), s.subject, s.frameMs, model::playbackFrame,
                            { ownPicker.launch(arrayOf("image/*", "video/*")) }, s.subjectCrop,
                            if (s.subject?.isVideo == false && !s.busy) ({ crop = "subject" }) else null)
                        if (s.subject != null) DancePhotoAdvice(dancePhotoCheck)
                        val showEditPhoto = s.startPhotoOffer.canEdit && s.subject?.isVideo == false
                        if (s.startPhotoOffer.canCreate || showEditPhoto) {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                if (s.startPhotoOffer.canCreate) TextButton(onClick = { startPhotoEdit = false }, enabled = !s.busy) {
                                    Text("Maak een typetje")
                                }
                                if (showEditPhoto) TextButton(onClick = { startPhotoEdit = true }, enabled = !s.busy) {
                                    Text("Bewerk mijn foto")
                                }
                            }
                        }
                        if (s.subject?.isVideo == true) Text("Pauzeer op het beeld dat je wilt gebruiken.", color = Muted, fontSize = 13.sp, modifier = Modifier.padding(top = 8.dp))
                        Spacer(Modifier.height(20.dp))
                        MediaCard(rigString(R.string.rig_reference_video), s.motion, s.startMs, { _, _ -> }, { motionPicker.launch(arrayOf("video/*")) })
                        s.motion?.let { motion ->
                            Text(s.fragmentIssue ?: "Fragment · ${seconds(s.startMs)} tot ${seconds(s.startMs + s.duration * 1000L)}", color = Ink, fontSize = 14.sp, modifier = Modifier.padding(top = 16.dp))
                            val maxStart = (motion.durationMs - RigMediaLimits.exportLengthMs(s.duration)).coerceAtLeast(0)
                            Text("Start", color = Muted, fontSize = 12.sp)
                            Slider(s.startMs.toFloat().coerceIn(0f, maxStart.toFloat()), onValueChange = { model.timing(it.toLong().coerceAtMost(maxStart), s.duration) }, enabled = maxStart > 0, valueRange = 0f..maxStart.toFloat().coerceAtLeast(1f))
                            val minimum = if(s.quality == "human-recast") 6 else 3
                            val maxDuration = minOf(if(s.quality == "pro") 30 else 15, ((motion.durationMs - s.startMs) / 1000).toInt()).coerceAtLeast(minimum)
                            Text("Duur · ${s.duration} seconden", color = Muted, fontSize = 12.sp)
                            Slider(s.duration.toFloat().coerceIn(minimum.toFloat(),maxDuration.toFloat()), { model.timing(s.startMs, it.toInt()) }, valueRange = minimum.toFloat()..maxDuration.toFloat().coerceAtLeast(minimum + .01f), steps = (maxDuration-minimum-1).coerceAtLeast(0))
                        }
                        TextButton(onClick = { options = true }, modifier = Modifier.padding(vertical = 12.dp)) { Text("Meer opties  +") }
                    }
                    2 -> {
                        Progress(2)
                        PageTitle("Waar gebeurt het?", "Kies wat je wilt overnemen.", { model.step(1) })
                        val config = s.config
                        val editing = s.quality?.takeIf { s.inVideo && s.placementAvailable } ?: config?.videoEditQuality
                        ChoiceCard("Op je foto", "Je neemt de beweging over. De omgeving van je foto blijft het uitgangspunt.",
                            !s.inVideo, { model.quality("pro") }, s.subject, enabled = config == null || (config.enabled && "pro" in config.qualities),
                            frameMs = s.frameMs, crop = s.subjectCrop)
                        val description = when {
                            config == null -> "Gebruik de scène uit je bewegingsvideo. Na het aanmelden zie je welke bewerking beschikbaar is."
                            !config.enabled -> "Video maken is tijdelijk niet beschikbaar."
                            editing == null -> "Videobewerking is nog niet beschikbaar voor je account."
                            editing == "human-recast" -> "Vervang de persoon in de scène door jou. 1080p · 6–15 seconden, met geluid van de video."
                            else -> "Bewerk de bestaande scène met jouw referentiefoto. Beschrijf precies wie of wat wordt vervangen."
                        }
                        ChoiceCard("In de video", description, s.inVideo, { model.quality(editing) }, s.motion,
                            enabled = config == null || editing != null, frameMs = s.startMs, crop = s.motionCrop)
                        if (s.inVideo && !s.placementAvailable && editing != null) {
                            Text("De eerdere bewerking is niet meer beschikbaar. Tik op ‘In de video’ om de beschikbare bewerking te kiezen.", color = Muted, fontSize = 14.sp)
                        }
                        s.fragmentIssue?.let { issue ->
                            Text(issue, color = Ink, fontSize = 14.sp)
                            val length = s.motion?.durationMs ?: 0L
                            if (length >= 6_000L) {
                                TextButton(onClick = { model.timing(length - 6_000L, 6) }) { Text("Gebruik de laatste 6 seconden") }
                            } else {
                                TextButton(onClick = { motionPicker.launch(arrayOf("video/*")) }) { Text("Andere bewegingsvideo kiezen") }
                            }
                        }
                    }
                    3 -> {
                        Progress(3)
                        PageTitle("Maak het van jou.", "Vertel wat je in het resultaat wilt zien.", { model.step(2) })
                        if (!s.inVideo && s.subject != null && dancePhotoCheck?.assessment != DancePhotoAssessment.FULL_BODY) {
                            DancePhotoAdvice(dancePhotoCheck)
                        }
                        OutlinedTextField(s.prompt, model::prompt, modifier = Modifier.fillMaxWidth().heightIn(min = 170.dp), placeholder = { Text("Wie zie je, wat doet die en wat blijft hetzelfde?") }, shape = RoundedCornerShape(16.dp), enabled = !s.busy)
                        Text(when (s.quality) {
                            "pro" -> "Beweging · Pro"
                            "standard" -> "Beweging"
                            "human-recast" -> "In de video · 1080p"
                            else -> "In de video"
                        }, color = Accent, fontSize = 13.sp, modifier = Modifier.padding(vertical = 16.dp))
                        val trialSeconds = if(s.quality == null || s.quality == "human-recast") 6 else 5
                        if (s.duration > trialSeconds) ChoiceCard("Eerst een proefje",
                            if (s.quality == null) "De proefduur zie je na het aanmelden. Het proefje gaat ook van je tegoed af." else "$trialSeconds seconden. Het proefje gaat ook van je tegoed af.",
                            s.trial, { model.trial(true) })
                        ChoiceCard("Je volledige fragment", "${s.duration} seconden · de prijs volgt na voorbereiding", !s.trial, { model.trial(false) })
                        TextButton(onClick = { options = true }) { Text("Meer opties  +") }
                    }
                    else -> {
                        val job = s.job
                        PageTitle(if(job?.completed == true) "Je video is klaar." else "Je video.", if(job == null) "Controleer je opdracht." else jobLabel(job), null)
                        s.result?.let { file ->
                            NativeVideo(Uri.fromFile(file), 0, { _, _ -> }, Modifier.fillMaxWidth().height(360.dp))
                            Row(Modifier.fillMaxWidth().padding(vertical = 16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                OutlinedButton(onClick = { save.launch("RIG-${job?.id ?: "video"}.mp4") }, modifier = Modifier.weight(1f)) { Text(rigString(R.string.rig_save)) }
                                OutlinedButton(onClick = {
                                    runCatching {
                                        val uri = FileProvider.getUriForFile(context, "dev.andyarijs.rig.files", file)
                                        context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("video/mp4").putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), "Video delen"))
                                    }.onFailure(model::showError)
                                }, modifier = Modifier.weight(1f)) { Text(rigString(R.string.rig_share)) }
                            }
                        }
                        if (job?.terminal == false) {
                            LinearProgressIndicator(Modifier.fillMaxWidth().padding(vertical = 24.dp))
                            Text("Je mag je scherm vergrendelen. RIG haalt de bestaande opdracht weer op als je terugkomt.", color = Muted, lineHeight = 22.sp)
                        }
                        if (job?.state == "failed") Text(job.raw.optString("error", "Deze video kon niet worden gemaakt. Controleer je tegoed en de opdrachtstatus."), color = Muted)
                        if (s.fullAvailable) Text("Je volledige selectie staat nog klaar. Je krijgt eerst een nieuwe prijs.", color = Muted, modifier = Modifier.padding(top = 12.dp))
                        if (s.draftLookupFailed) {
                            Text("Je video is klaar. Je volledige selectie kon niet worden gecontroleerd.", color = Muted)
                            TextButton(onClick = model::retryDraftLookup, enabled = !s.busy) { Text("Selectie opnieuw controleren") }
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
        if (s.quote != null) QuoteDialog(s.quote!!, s.quotedReference, s.needsRegistration, s.busy, model::closeQuote, onRegister, onConfirm)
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
                        Text("Privacybeleid")
                    }
                    TextButton(onClick = { account = null; model.openAccountDeletionRequest() }, enabled = !s.busy,
                        modifier = Modifier.testTag("rig-delete-account")) {
                        Text("Account verwijderen", color = if (s.busy) Muted else Ink)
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
        if (options) ModalBottomSheet(onDismissRequest = { options = false }, containerColor = Surface) {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp).navigationBarsPadding()) {
                Text("Meer opties", fontSize = 24.sp, fontWeight = FontWeight.Bold)
                s.subject?.let { TextButton(onClick = { crop = "subject"; options = false }) { Text("Jouw beeld uitsnijden") } }
                s.motion?.let { TextButton(onClick = { crop = "motion"; options = false }) { Text("Bewegingsvideo uitsnijden") } }
                if(s.quality == null) Text("Na het aanmelden zie je welke geluidsopties beschikbaar zijn.", color = Muted, fontSize = 14.sp, modifier = Modifier.padding(vertical = 12.dp))
                else if(s.quality == "human-recast") Text("Met het geluid van de video", color = Muted, fontSize = 14.sp, modifier = Modifier.padding(vertical = 12.dp))
                else Row(verticalAlignment = Alignment.CenterVertically) { Text("Geluid van de video behouden", modifier = Modifier.weight(1f)); Switch(s.keepSound, model::keepSound) }
                if (s.quality == "pro") {
                    HorizontalDivider(Modifier.padding(vertical = 16.dp))
                    Text("Gezicht en hoeken", fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                    Text("Optioneel. Gebruik een close-up en maximaal drie verschillende aanzichten.", color = Muted, fontSize = 13.sp, modifier = Modifier.padding(vertical = 8.dp))
                    Row { TextButton(onClick = { referenceTarget = "face"; referencePicker.launch(arrayOf("image/*")) }) { Text(if(s.face==null) "Close-up kiezen" else "Close-up vervangen") }
                        if (s.subject?.isVideo == true) TextButton(onClick = { model.referenceFrame(true) }) { Text("Gebruik dit beeld") } }
                    s.face?.let { ref -> ReferenceRow("Close-up", ref) { model.removeReference(-1) } }
                    s.angles.forEachIndexed { index, ref -> ReferenceRow("Hoek ${index+1}", ref) { model.removeReference(index) } }
                    if (s.face != null && s.angles.size < 3) Row {
                        TextButton(onClick = { referenceTarget = "angle"; referencePicker.launch(arrayOf("image/*")) }) { Text("Hoek kiezen") }
                        if (s.subject?.isVideo == true) TextButton(onClick = { model.referenceFrame(false) }) { Text("Gebruik dit beeld") }
                    }
                }
                Spacer(Modifier.height(24.dp))
            }
        }
        crop?.let { target ->
            val source = if(target == "subject") s.subject else s.motion
            if (source != null) NativeCropDialog(source = source, framePositionMs = if(target == "subject") s.frameMs else s.startMs,
                initialCrop = if(target == "subject") s.subjectCrop else s.motionCrop,
                onDismiss = { crop = null }, onApply = { model.crop(target == "subject", it); crop = null })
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
                state.error?.let { Text(it, modifier = Modifier.testTag("rig-test-code-error")) }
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
                    Text(if (creditsCents == null) "Fal-saldo" else rigString(R.string.rig_wallet), color = Muted)
                    if (creditsCents == null) {
                        RigOwnerBalance(providerBalance, loading, modifier = Modifier.testTag("rig-account-fal-balance"))
                        if (licenseTest) TextButton(onClick = openCredits, modifier = Modifier.testTag("rig-account-play-test")) {
                            Text("Google Play-betaaltest")
                        }
                    } else {
                        TextButton(onClick = openCredits, contentPadding = PaddingValues(horizontal = 0.dp)) {
                            Text(euro(creditsCents), fontSize = 20.sp)
                        }
                        Text("Je tegoed en video’s zijn ook beschikbaar op de website.", color = Muted)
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
        title = { Text(if (deletion) "Account verwijderen" else rigString(R.string.rig_report)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                val receipt = request.receipt
                if (receipt != null) {
                    Text(receipt.acknowledgement, modifier = Modifier.testTag("rig-request-receipt"))
                    Text("Ontvangstnummer: ${receipt.id}", style = MaterialTheme.typography.bodySmall, color = Muted)
                    if (deletion) Text("Dit bevestigt de ontvangst van je verzoek. Je account is nog niet verwijderd.",
                        style = MaterialTheme.typography.bodySmall)
                } else {
                    if (deletion) {
                        Text("Vraag om je RIG-account en bijbehorende gegevens te verwijderen. Dit verstuurt een verzoek; je account wordt niet meteen verwijderd.")
                        Text("Verplichte administratie kan bewaard blijven.", style = MaterialTheme.typography.bodySmall, color = Muted)
                    } else {
                        Text("Meld ongepaste of schadelijke inhoud in deze video.")
                        Box {
                            OutlinedButton(onClick = { reasonsExpanded = true }, enabled = !request.busy) {
                                Text(request.reason?.label ?: "Kies een reden")
                            }
                            DropdownMenu(expanded = reasonsExpanded, onDismissRequest = { reasonsExpanded = false }) {
                                RigContentReportReason.entries.forEach { item ->
                                    DropdownMenuItem(text = { Text(item.label) }, onClick = { reason(item); reasonsExpanded = false })
                                }
                            }
                        }
                        OutlinedTextField(value = request.details, onValueChange = details, enabled = !request.busy,
                            modifier = Modifier.fillMaxWidth().testTag("rig-report-details"),
                            label = { Text("Extra uitleg (optioneel)") }, minLines = 2, maxLines = 3,
                            supportingText = { Text("${request.details.codePointCount(0, request.details.length)}/$REPORT_DETAILS_LIMIT") })
                    }
                    if (request.busy) Row(verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                        Text("Je verzoek controleren…", style = MaterialTheme.typography.bodySmall)
                    }
                    request.error?.let { Text(it, color = MaterialTheme.colorScheme.error,
                        modifier = Modifier.testTag("rig-request-error")) }
                }
            }
        },
        confirmButton = {
            if (request.receipt != null) TextButton(onClick = close, enabled = !request.busy) { Text(rigString(R.string.rig_close)) }
            else TextButton(onClick = submit,
                enabled = !request.busy && (deletion || request.reason != null)) {
                Text(if (deletion) "Verwijderverzoek sturen" else "Melding versturen")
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
        fresh && balance != null -> NumberFormat.getCurrencyInstance(Locale.forLanguageTag("nl-BE")).apply {
            currency = Currency.getInstance("USD")
        }.format(BigDecimal.valueOf(balance.availableUsdMicros, 6).setScale(2, RoundingMode.DOWN))
        loading -> "Saldo laden…"
        else -> "Saldo niet beschikbaar"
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
        title = { Text("Bekijk je startfoto") },
        text = {
            Column {
                val preview = Modifier.fillMaxWidth().height(300.dp)
                when {
                    bitmap != null -> Image(bitmap.asImageBitmap(), "Voorbeeld van je startfoto",
                        modifier = preview, contentScale = ContentScale.Fit)
                    result == null -> Box(preview, contentAlignment = Alignment.Center) { CircularProgressIndicator() }
                    else -> Text("Het voorbeeld kon niet worden geopend. Sluit dit venster en probeer opnieuw.")
                }
                if (bitmap != null) TextButton(onClick = save, enabled = !busy) { Text("Bewaar foto") }
            }
        },
        confirmButton = {
            TextButton(onClick = use, enabled = bitmap != null && !busy) { Text("Gebruik deze foto") }
        },
        dismissButton = { TextButton(onClick = close, enabled = !busy) { Text(rigString(R.string.rig_close)) } },
    )
}

@Composable
private fun StartPhotoPromptDialog(edit: Boolean, dismiss: () -> Unit, openCrop: () -> Unit, submit: (String) -> Unit) {
    var prompt by rememberSaveable(edit) { mutableStateOf("") }
    val localCrop = edit && prompt.trim().trimEnd('.', '!').trimEnd().lowercase() in setOf("bijsnijden", "uitsnijden", "crop")
    AlertDialog(
        onDismissRequest = dismiss,
        title = { Text(if (edit) "Bewerk mijn foto" else "Maak een typetje") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(if (localCrop) "Kies zelf de uitsnede op je telefoon."
                    else if (edit) "Beschrijf wat je wilt veranderen. We sturen je geselecteerde foto naar OpenAI."
                    else "Beschrijf je personage, outfit en omgeving. OpenAI maakt er een startfoto van.")
                OutlinedTextField(value = prompt, onValueChange = { if (it.length <= 400) prompt = it },
                    label = { Text("Beschrijving") }, modifier = Modifier.fillMaxWidth().testTag("rig-start-photo-description"),
                    minLines = 2, maxLines = 5)
            }
        },
        confirmButton = {
            TextButton(onClick = { if (localCrop) openCrop() else submit(prompt.trim()) }, enabled = prompt.isNotBlank()) {
                Text(if (localCrop) "Kies de uitsnede" else "Maak foto")
            }
        },
        dismissButton = { TextButton(onClick = dismiss) { Text("Annuleer") } },
    )
}

@Composable private fun DancePhotoAdvice(result: DancePhotoCheckResult?) {
    val message = when (result?.assessment) {
        DancePhotoAssessment.FULL_BODY -> "Het lichaam is van hoofd tot voeten herkend. Dit beeld lijkt geschikt voor een dansvideo."
        DancePhotoAssessment.PARTIAL_BODY -> "De houding is niet goed te zien. Kies een beeld waarop één persoon van hoofd tot voeten duidelijk zichtbaar is, met beide handen in beeld."
        DancePhotoAssessment.NO_CLEAR_PERSON -> "Geen duidelijke lichaamshouding herkend. Kies voor dans liefst een scherp beeld waarop één persoon van hoofd tot voeten zichtbaar is."
        null -> if (result == null) "Je apparaat controleert de houding in dit beeld…" else "De fotocheck kon dit beeld niet beoordelen. Je kunt verdergaan."
    }
    Column(Modifier.padding(vertical = 10.dp).testTag("rig-dance-photo-check").semantics { liveRegion = LiveRegionMode.Polite }) {
        Text("Fotocheck voor dans", color = Ink, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
        Text(message, color = Muted, fontSize = 14.sp, lineHeight = 20.sp)
    }
}

@Composable private fun MediaCard(title: String, source: NativeMediaSource?, position: Long, onPosition: (Uri, Long) -> Unit, choose: () -> Unit,
    crop: NormalizedCrop = NormalizedCrop.FULL, onCrop: (() -> Unit)? = null) {
    Surface(shape = RoundedCornerShape(18.dp), color = Surface, border = BorderStroke(1.dp,Border), modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) { Text(title, color = Ink, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f)); TextButton(onClick = choose) { Text(if(source==null) "Kiezen" else "Wijzigen") } }
            if(source==null) Box(Modifier.fillMaxWidth().height(150.dp), contentAlignment = Alignment.Center) { Text("+", fontSize = 32.sp, color = Accent) }
            else if(source.isVideo) NativeVideo(source.uri, position, onPosition, Modifier.fillMaxWidth().height(230.dp))
            else MediaThumbnail(source, 0, Modifier.fillMaxWidth().height(230.dp), crop)
            if (source?.isVideo == true && crop != NormalizedCrop.FULL) {
                Text(rigString(R.string.rig_selected_crop), color = Muted, fontSize = 13.sp)
                MediaThumbnail(source, position, Modifier.fillMaxWidth().height(100.dp), crop)
            }
            if (onCrop != null) TextButton(onClick = onCrop) { Text("Foto bijsnijden") }
            source?.let { Text(it.displayName, color = Muted, fontSize = 12.sp, maxLines = 2, modifier = Modifier.padding(top=8.dp)) }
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
        contentDescription = if (crop == NormalizedCrop.FULL) "Gekozen beeld" else "Gekozen uitsnede",
        modifier = modifier, contentScale = ContentScale.Fit)
    else Box(modifier.background(Background), contentAlignment = Alignment.Center) {
        Text(if (preview == null) "Beeld laden…" else "Dit voorbeeld kon niet worden geopend.", color = Muted, fontSize = 12.sp)
    }
}
@Composable private fun ReferenceRow(title: String, source: NativeMediaSource, remove: () -> Unit) {
    Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically) { MediaThumbnail(source,0,Modifier.size(54.dp)); Text(title,modifier=Modifier.weight(1f).padding(12.dp),color=Ink); TextButton(onClick=remove) { Text("Verwijderen") } }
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
    AndroidView(factory = { PlayerView(it).apply { this.player=player; useController=true; setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING) } },update={it.player=player},modifier=modifier)
}
@Composable private fun QuoteDialog(quote: RigQuote, reference: NativeMediaSource?, registration: Boolean, busy: Boolean, dismiss: () -> Unit, register: () -> Unit, confirm: () -> Unit) {
    var consent by remember(quote.id) { mutableStateOf(false) }
    AlertDialog(onDismissRequest={if(!busy)dismiss()},title={Text("Je video bevestigen")},text={
        Column(Modifier.verticalScroll(rememberScrollState())) {
            reference?.let {
                Text(rigString(R.string.rig_recast_reference), color = Muted)
                MediaThumbnail(it, 0, Modifier.fillMaxWidth().height(140.dp))
            }
            Text(if(quote.funding=="owner-provider") NumberFormat.getCurrencyInstance(Locale.US).format(quote.raw.getLong("providerEstimateUsdMicros")/1000000.0) + " geraamd Fal-verbruik" else euro(quote.priceCents!!),fontSize=26.sp,fontWeight=FontWeight.Bold,color=Accent)
            Text("${String.format(Locale.forLanguageTag("nl-BE"), "%.1f", quote.durationSeconds)} seconden",modifier=Modifier.padding(vertical=12.dp))
            if(quote.funding=="owner-provider") Text("Je eigen Fal-account betaalt de verwerking. De werkelijke Fal-kosten kunnen afwijken.",fontSize=13.sp,color=Muted)
            else Text("Dit bedrag gaat van je RIG-tegoed af na je bevestiging.",fontSize=13.sp,color=Muted)
            if(quote.transferPolicy!=null) Row(verticalAlignment=Alignment.CenterVertically) { Checkbox(consent,{consent=it},enabled=!busy); Text("Akkoord met tijdelijke Fal-links voor mijn beelden en resultaat (24 uur). Iedereen met die link kan ze openen.",fontSize=13.sp) }
            if(registration) Text("Stel eerst je apparaatbevestiging in. Daarmee bescherm je je tegoed.",modifier=Modifier.padding(top=12.dp),fontSize=13.sp)
        }
    },confirmButton={TextButton(onClick=if(registration)register else confirm,enabled=!busy&&(quote.transferPolicy==null||consent)) { Text(if(registration)"Apparaat instellen" else "Bevestig en genereer") }},dismissButton={TextButton(onClick=dismiss,enabled=!busy){Text(rigString(R.string.rig_back))}})
}
private fun seconds(ms: Long) = "%d:%02d".format(ms/60000,(ms/1000)%60)
private fun jobLabel(job: RigJob) = when(job.state) { "completed" -> "Klaar"; "failed" -> "Mislukt"; "canceled" -> "Geannuleerd"; "queued" -> "In de wachtrij"; "processing","running" -> "Wordt gemaakt"; else -> "Status controleren" }
