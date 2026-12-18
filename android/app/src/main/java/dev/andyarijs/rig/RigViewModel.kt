package dev.andyarijs.rig

import android.app.Activity
import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import android.content.Intent
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import dev.andyarijs.rig.billing.RigPlayBilling
import dev.andyarijs.rig.billing.PlayStoreGateway
import dev.andyarijs.rig.data.*
import dev.andyarijs.rig.media.*
import dev.andyarijs.rig.security.CredentialAssertion
import dev.andyarijs.rig.security.RigDeviceSecurity
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.UUID
import kotlin.math.max
import kotlin.math.min

data class RigAccountRequestDialog(
    val type: String,
    val accountUserId: String,
    val requestId: String = UUID.randomUUID().toString(),
    val jobId: String? = null,
    val reason: RigContentReportReason? = null,
    val details: String = "",
    val busy: Boolean = false,
    val error: String? = null,
    val receipt: RigAccountRequestReceipt? = null,
)

/** The customer flow mirrors web/frontend/multiuser/app.js: four screens. */
internal object RigFlowStep {
    const val START = 0
    const val CHOOSE = 1
    const val CONFIRM = 2
    const val RESULT = 3
}

internal const val MODE_PHOTO = "photo"
internal const val MODE_VIDEO = "video"
internal const val TIER_STANDARD = "standard"
internal const val TIER_PRO = "pro"

/** The opened filter: first its still image, then the clip itself. */
internal data class RigFilterPreview(val filter: RigFilter, val clip: File? = null, val failed: Boolean = false)

/** Why 'In de video' cannot use the chosen video (mirrors the web's swapIssue). */
sealed class RigSwapIssue {
    object TooSmall : RigSwapIssue()
    data class FrameRate(val fps: Int) : RigSwapIssue()
}

data class RigScreenState(
    val step: Int = RigFlowStep.START, val session: RigSession? = null, val config: RigVideoConfig? = null,
    val providerBalance: RigProviderBalance? = null, val providerBalanceLoading: Boolean = false,
    val subject: NativeMediaSource? = null, val motion: NativeMediaSource? = null,
    /** Set while [motion] is a clip from the filter gallery; carries its credit. */
    val filter: RigFilter? = null,
    val subjectCrop: NormalizedCrop = NormalizedCrop.FULL, val motionCrop: NormalizedCrop = NormalizedCrop.FULL,
    val mode: String = MODE_PHOTO, val tier: String = TIER_STANDARD,
    val startMs: Long = 0, val duration: Int = 0, val consent: Boolean = false,
    val busy: Boolean = false, val stage: String = "", val progress: Int? = null,
    val error: String? = null, val quote: RigQuote? = null, val quoteBalanceCents: Long? = null,
    val job: RigJob? = null, val pendingSubmission: Boolean = false, val result: File? = null,
    val history: List<RigJob> = emptyList(), val showHistory: Boolean = false,
    val showCredits: Boolean = false, val needsRegistration: Boolean = false,
    val accountRequest: RigAccountRequestDialog? = null,
    val startPhotoOffer: RigStartPhotoOffer = RigStartPhotoOffer(),
    val startPhotoPreview: NativeMediaSource? = null,
) {
    val quality: String get() = when { mode == MODE_VIDEO -> VIDEO_SWAP; tier == TIER_PRO -> PHOTO_PRO; else -> PHOTO_STANDARD }
    val product: RigFixedProduct get() = fixedProduct(quality)
    /** Videos the current choice costs: 1 for Standaard, 2 for Pro or In de video. */
    val costVideos: Int get() = product.videos
    fun offered(value: String): Boolean = config?.offers(value) == true
    val photoOffered: Boolean get() = config?.photoOffered == true
    val canStartNewProject: Boolean get() = config?.canStartNewProject == true
    val enabled: Boolean get() = session != null && offered(quality)
    val ownProvider: Boolean get() = session?.funding == "owner-provider"
    val balanceVideos: Long? get() = session?.takeUnless { ownProvider }?.let { videoCount(it.balanceCents) }
    // Only credit-funded accounts have a video balance; the owner's own provider account has none.
    val countsBalance: Boolean get() = session?.funding in setOf("credits", "sponsored", "owner")
    val balanceTooLow: Boolean get() = countsBalance && session!!.balanceCents < product.priceCents
    val motionSeconds: Int get() = motion?.takeIf { it.isVideo }?.let { (it.durationMs / 1000).toInt() } ?: 0
    /** Longest fragment for this product from the chosen start. */
    val maxLength: Int get() = maxLength(product.maxSeconds, startMs)
    fun maxLength(limit: Int, start: Long): Int = fragmentMax(limit, motion?.durationMs ?: 0L, start)
    val fragmentValid: Boolean get() = motion != null && duration in FIXED_MIN_SECONDS..product.maxSeconds &&
        startMs + RigMediaLimits.exportLengthMs(duration) <= motion.durationMs
    val swapIssue: RigSwapIssue? get() {
        val video = motion?.takeIf { mode == MODE_VIDEO && it.isVideo } ?: return null
        val rect = RigMediaLimits.pixelCrop(video.width, video.height, motionCrop)
        if (min(rect[2], rect[3]) < SWAP_MIN_SIDE) return RigSwapIssue.TooSmall
        val fps = video.frameRate?.toDouble()
        if (fps != null && fps.isFinite() && (fps < SWAP_MIN_FPS || fps > SWAP_MAX_FPS)) return RigSwapIssue.FrameRate(Math.round(fps).toInt())
        return null
    }
    val filesReady: Boolean get() = subject != null && !subject.isVideo && motion?.isVideo == true && motion.durationMs >= RigMediaLimits.exportLengthMs(FIXED_MIN_SECONDS)
    val canContinueChoose: Boolean get() = !busy && enabled && swapIssue == null && fragmentValid
    val openJob: Boolean get() = pendingSubmission || job?.terminal == false

    /** A fragment left at the longest allowed length follows the new product's maximum. */
    internal fun withChoice(nextMode: String, nextTier: String): RigScreenState {
        val next = copy(mode = nextMode, tier = nextTier)
        return next.copy(duration = refitFragment(motion?.durationMs ?: 0L, startMs, duration, product.maxSeconds, next.product.maxSeconds))
    }

    /** Follow what the server offers, like the web's rig-video-availability handler. */
    internal fun fitToOffer(): RigScreenState {
        if (config == null) return this
        var next = this
        if (next.mode == MODE_PHOTO && !next.photoOffered && next.offered(VIDEO_SWAP)) next = next.withChoice(MODE_VIDEO, next.tier)
        if (next.mode == MODE_VIDEO && !next.offered(VIDEO_SWAP) && next.photoOffered) next = next.withChoice(MODE_PHOTO, next.tier)
        if (next.mode == MODE_PHOTO && !next.offered(next.quality) && next.photoOffered)
            next = next.withChoice(MODE_PHOTO, if (next.offered(PHOTO_STANDARD)) TIER_STANDARD else TIER_PRO)
        return next
    }
}

/** Longest whole-second fragment for a product limit from [startMs]. */
internal fun fragmentMax(limit: Int, motionMs: Long, startMs: Long): Int = max(0, min(limit, ((motionMs - startMs) / 1000L).toInt()))

/** A fragment at the longest allowed length follows the new product's maximum; a
 * shorter, deliberately trimmed fragment is kept when it still fits (web fitClip). */
internal fun refitFragment(motionMs: Long, startMs: Long, duration: Int, oldLimit: Int, newLimit: Int): Int {
    val wasMax = duration == fragmentMax(oldLimit, motionMs, startMs)
    val max = fragmentMax(newLimit, motionMs, startMs)
    return if (wasMax) max else max(min(duration, max), min(FIXED_MIN_SECONDS, max))
}

// Keep the verification tail required for a three-second export, including in restored drafts.
private fun boundedFragmentStart(motionMs: Long, valueMs: Long): Long? {
    val latestStart = motionMs - RigMediaLimits.exportLengthMs(FIXED_MIN_SECONDS)
    if (latestStart < 0) return null
    return (valueMs.coerceIn(0L, latestStart) / 100L) * 100L
}

/** Moving the start edge keeps the end where possible; start in 0.1 s steps. */
internal fun trimFragmentStart(motionMs: Long, startMs: Long, duration: Int, valueMs: Long, limit: Int): Pair<Long, Int>? {
    val start = boundedFragmentStart(motionMs, valueMs) ?: return null
    val end = startMs + duration * 1000L
    val length = ((end - start) / 1000L).toInt().coerceAtMost(limit)
        .coerceAtMost(((motionMs - start) / 1000L).toInt()).coerceAtLeast(FIXED_MIN_SECONDS)
    return start to length
}

/** Moving the end edge changes the whole-second length between 3 s and the product maximum. */
internal fun trimFragmentEnd(motionMs: Long, startMs: Long, valueMs: Long, limit: Int): Int? {
    if (motionMs - startMs < RigMediaLimits.exportLengthMs(FIXED_MIN_SECONDS)) return null
    return ((valueMs - startMs) / 1000L).toInt().coerceAtMost(limit)
        .coerceAtMost(((motionMs - startMs) / 1000L).toInt()).coerceAtLeast(FIXED_MIN_SECONDS)
}

private const val STATUS_RETRY_NOTICE = "De status is tijdelijk niet beschikbaar. RIG controleert je bestaande opdracht automatisch opnieuw."
private const val STATUS_INTERVAL_MS = 5_000L
internal const val CAPACITY_MESSAGE = "Deze video kan nu niet gemaakt worden. Kies een korter fragment of probeer later opnieuw."
/** [result] null while [checked] is false: still checking; null after checking: the check itself failed. */
internal data class SwapFaceCheck(val subject: NativeMediaSource, val crop: NormalizedCrop, val result: SwapFaceResult?, val checked: Boolean = false)
internal const val SWAP_FACE_MESSAGE = "Geen goede foto: je gezicht is niet scherp. Er is niets betaald."
internal const val INSUFFICIENT_MESSAGE = "Je hebt niet genoeg video's voor deze video. Koop video's om verder te gaan."
private fun Exception.isTemporaryStatusFailure() = this is IOException ||
    this is RigApiException && (status in setOf(408, 429) || status in 500..599)

class RigViewModel internal constructor(
    app: Application, val repository: RigRepository, playGateway: PlayStoreGateway? = null,
    credentialAssertion: CredentialAssertion? = null,
    swapFaceCheck: (suspend (NativeMediaSource, NormalizedCrop) -> SwapFaceResult)? = null,
) : AndroidViewModel(app) {
    constructor(app: Application) : this(app, RigRepository(app))
    private val media = RigMediaPreparer(app)
    private val checkSwapFace = swapFaceCheck ?: SwapFaceGate(media)::check
    private val security = if (credentialAssertion == null) RigDeviceSecurity(repository) else RigDeviceSecurity(repository, credentialAssertion)
    private val mutable = MutableStateFlow(RigScreenState())
    val billing = if (playGateway == null) RigPlayBilling(app, repository, viewModelScope) { user -> mutable.value.session?.takeIf { it.userId == user }?.funding }
        else RigPlayBilling(null, repository, viewModelScope, { user -> mutable.value.session?.takeIf { it.userId == user }?.funding }, playGateway, Dispatchers.Main.immediate)
    val state = mutable.asStateFlow()
    private val faceCheck = MutableStateFlow<SwapFaceCheck?>(null)
    private val filterList = MutableStateFlow<List<RigFilter>>(emptyList())
    /** Ready-made clips from the filter host; empty until the list has arrived. */
    internal val filters: StateFlow<List<RigFilter>> = filterList.asStateFlow()
    private val filterPreview = MutableStateFlow<RigFilterPreview?>(null)
    internal val openFilter: StateFlow<RigFilterPreview?> = filterPreview.asStateFlow()
    private var filterLoad: Job? = null
    private var clipLoad: Job? = null
    /** The face verdict for the selected photo while 'In de video' is chosen; shown in red or green. */
    internal val swapFace: StateFlow<SwapFaceCheck?> = faceCheck.asStateFlow()
    val testerCredits = RigTesterCredits(repository, viewModelScope, onBalance = { balance ->
        mutable.update { current ->
            if (current.session?.userId == balance.userId)
                current.copy(session = balance.copy(funding = current.session.funding)) else current
        }
    }, onAccountError = ::showError)
    private var running: Job? = null
    private var poll: Job? = null
    private var draftRestored = false
    private var activeUser: String? = null
    private var resuming: Job? = null
    internal var chatWindow by androidx.compose.runtime.mutableStateOf<RigChatWindow?>(null)
    internal fun closeChat() {
        chatWindow?.close(getApplication<Application>())
        chatWindow = null
    }
    private var foreground = true
    private var balancePolling: Job? = null
    private var accountRequestJob: Job? = null

    init {
        media.pruneCache()
        viewModelScope.launch {
            state.map { st -> st.subject?.takeIf { st.mode == MODE_VIDEO && !it.isVideo }?.let { it to st.subjectCrop } }
                .distinctUntilChanged().collectLatest { selection ->
                    if (selection == null) { faceCheck.value = null; return@collectLatest }
                    faceCheck.value = SwapFaceCheck(selection.first, selection.second, null)
                    val result = try { checkSwapFace(selection.first, selection.second) }
                    catch (error: CancellationException) { throw error } catch (_: Exception) { null }
                    faceCheck.value = SwapFaceCheck(selection.first, selection.second, result, checked = true)
                }
        }
        running = viewModelScope.launch {
            mutable.update { it.copy(busy = true, stage = "Je selectie terughalen") }
            try {
                if(repository.signedIn()) { refreshAccount(); recoverSubmission() }
                else restoreDraft("draft-anonymous")
            } catch(e: CancellationException) { throw e } catch(e: Exception) { showError(e) }
            finally { mutable.update { it.copy(busy = false) } }
        }
        viewModelScope.launch {
            var previous: Triple<String, String, String>? = null
            billing.state.collect { value ->
                val change = value.userId?.let { user -> value.walletChange?.let { Triple(user, it.intentId, it.state) } }
                if (change != null && change != previous && !value.licenseTest) {
                    try { if (repository.store.session()?.userId == change.first) { refreshAccount(); previous = change } }
                    catch (e: CancellationException) { throw e } catch (e: Exception) { showError(e) }
                }
            }
        }
    }
    fun showError(error: Throwable) {
        val pending = try {
            if (error is RigStorageUnavailable) throw error
            val session = repository.store.session()
            if (session == null && (activeUser != null || mutable.value.session != null)) {
                clearExpiredAccount(error.message ?: "Meld je opnieuw aan om verder te gaan.")
                return
            }
            session?.let { repository.store.pending(it.userId) }
        } catch (e: RigStorageUnavailable) {
            mutable.update { it.copy(error = e.message) }
            return
        }
        val uncertain = pending != null && pending.jobId == null
        val api = error as? RigApiException
        val refusedBeforeStart = api != null && (api.capacityRefusedBeforeStart || api.code == "provider_limit_exceeded" ||
            api.code in setOf("subject_rejected", "reference_photo_previously_rejected") && api.generationStarted == false)
        mutable.update {
            it.copy(
                quote = if (uncertain || refusedBeforeStart) null else it.quote,
                pendingSubmission = uncertain,
                error = when {
                    uncertain -> "De ontvangst van je videoaanvraag is nog niet bevestigd. Controleer de status."
                    api == null -> error.message?.take(350) ?: "Dit lukte niet. Probeer het opnieuw."
                    api.capacityRefusedBeforeStart || api.code == "provider_limit_exceeded" -> CAPACITY_MESSAGE
                    api.code in setOf("subject_rejected", "reference_photo_previously_rejected") && api.generationStarted == false ->
                        "Deze video is niet gestart: de videodienst herkende geen geschikte persoon op je foto. Kies een andere foto."
                    api.status == 428 && api.code == "security_setup_required" -> "Stel eerst je passkey in. Start daarna je video opnieuw."
                    api.status == 428 && api.code in setOf("step_up_required", "verification_invalid", "verification_expired") ->
                        "Je apparaatbevestiging is niet geldig of verlopen. Start je video opnieuw."
                    else -> error.message?.take(350) ?: "Dit lukte niet. Probeer het opnieuw."
                },
            )
        }
    }
    private fun clearExpiredAccount(message: String) {
        closeChat()
        running?.cancel()
        poll?.cancel()
        resuming?.cancel()
        balancePolling?.cancel()
        accountRequestJob?.cancel()
        testerCredits.clear()
        activeUser = null
        draftRestored = false
        // The foreground operation releases its own busy/progress state in finally.
        mutable.update { RigScreenState(error = message, busy = it.busy, progress = it.progress, stage = it.stage) }
    }
    fun closeQuote() { if (!mutable.value.busy) mutable.update { it.copy(quote = null) } }
    fun saveResult(uri: Uri) = work("Video bewaren") {
        val file = mutable.value.result ?: error("Je video is nog niet klaar.")
        withContext(Dispatchers.IO) {
            getApplication<Application>().contentResolver.openOutputStream(uri)?.use { out -> file.inputStream().use { it.copyTo(out) } } ?: error("Je video kon niet worden bewaard.")
        }
    }
    fun clearError() { mutable.update { it.copy(error = null) } }

    fun openAccountDeletionRequest() {
        val dialog = openAccountRequest(ACCOUNT_DELETION_REQUEST) ?: return
        accountRequestWork(dialog) { session -> repository.accountDeletionRequests(session).firstOrNull() }
    }

    fun openVideoReport() {
        val job = mutable.value.job?.takeIf { it.completed && RIG_REQUEST_ID.matches(it.id) } ?: return
        openAccountRequest(VIDEO_REPORT_REQUEST, job.id)
    }

    private fun openAccountRequest(type: String, jobId: String? = null): RigAccountRequestDialog? {
        if (mutable.value.accountRequest?.busy == true) return null
        return try {
            val session = repository.requireSession()
            check(session.userId == mutable.value.session?.userId) { "Je account is gewijzigd. Open het verzoek opnieuw." }
            RigAccountRequestDialog(type, session.userId, jobId = jobId).also { dialog ->
                accountRequestJob?.cancel()
                mutable.update { it.copy(accountRequest = dialog) }
            }
        } catch (error: Exception) { showError(error); null }
    }

    fun closeAccountRequest() {
        if (mutable.value.accountRequest?.busy != true) mutable.update { it.copy(accountRequest = null) }
    }

    fun reportReason(reason: RigContentReportReason) = editVideoReport { it.copy(reason = reason) }

    fun reportDetails(value: String) {
        val text = value.replace('\r', ' ').replace('\n', ' ').replace('\t', ' ')
        val end = text.offsetByCodePoints(0, minOf(REPORT_DETAILS_LIMIT, text.codePointCount(0, text.length)))
        editVideoReport { it.copy(details = text.substring(0, end)) }
    }

    private fun editVideoReport(edit: (RigAccountRequestDialog) -> RigAccountRequestDialog) {
        mutable.update { state ->
            val current = state.accountRequest ?: return@update state
            if (current.type != VIDEO_REPORT_REQUEST || current.busy || current.receipt != null) return@update state
            val next = edit(current)
            if (next.reason == current.reason && next.details == current.details) state
            else state.copy(accountRequest = next.copy(requestId = UUID.randomUUID().toString(), error = null))
        }
    }

    fun submitAccountRequest() {
        val dialog = mutable.value.accountRequest ?: return
        if (dialog.busy || dialog.receipt != null) return
        if (dialog.type == VIDEO_REPORT_REQUEST && dialog.reason == null) {
            mutable.update { it.copy(accountRequest = dialog.copy(error = "Kies eerst een reden.")) }
            return
        }
        accountRequestWork(dialog) { session ->
            if (dialog.type == ACCOUNT_DELETION_REQUEST) repository.requestAccountDeletion(dialog.requestId, session)
            else repository.reportVideo(requireNotNull(dialog.jobId), dialog.requestId, requireNotNull(dialog.reason), dialog.details, session)
        }
    }

    private fun accountRequestWork(dialog: RigAccountRequestDialog,
        action: suspend (NativeAuthSession) -> RigAccountRequestReceipt?) {
        if (mutable.value.accountRequest?.requestId != dialog.requestId || mutable.value.accountRequest?.busy == true) return
        fun changeDialog(update: (RigAccountRequestDialog) -> RigAccountRequestDialog) {
            mutable.update { state ->
                val current = state.accountRequest
                if (current?.requestId == dialog.requestId && state.session?.userId == dialog.accountUserId)
                    state.copy(accountRequest = update(current)) else state
            }
        }
        val session = try {
            repository.requireSession().also { check(it.userId == dialog.accountUserId) { "Je account is gewijzigd. Open het verzoek opnieuw." } }
        } catch (error: Exception) {
            if (error is RigApiException && error.status == 401) showError(error)
            else changeDialog { it.copy(error = "Je account kon niet worden gecontroleerd. Open het verzoek opnieuw.") }
            return
        }
        changeDialog { it.copy(busy = true, error = null) }
        accountRequestJob = viewModelScope.launch {
            try {
                val receipt = action(session)
                repository.api.checkSession(session)
                changeDialog { it.copy(receipt = receipt) }
            } catch (error: CancellationException) { throw error }
            catch (error: Exception) {
                if (error is RigApiException && error.status == 401) showError(error)
                else changeDialog { it.copy(error = when (error) {
                    is RigApiException, is RigSessionReplacedException, is RigStorageUnavailable -> error.message
                    is IllegalArgumentException -> error.message?.takeIf { message -> message.startsWith("Gebruik maximaal") }
                    else -> null
                } ?: "Je verzoek kon niet worden bevestigd. Probeer het opnieuw.") }
            } finally { changeDialog { it.copy(busy = false) } }
        }
    }

    /** Every edit of the choice invalidates an earlier quote, like the web's invalidate(). */
    private fun change(block: (RigScreenState) -> RigScreenState) {
        val current = mutable.value
        if (current.busy) return
        val edited = block(current)
        if (current == edited) return
        mutable.value = edited.copy(quote = null, error = null)
        try { persistDraft() } catch (e: RigStorageUnavailable) { showError(e) }
    }

    /** Screen navigation: Start -> Choose -> Confirm; Back keeps files, choice and fragment. */
    fun step(step: Int) {
        val state = mutable.value
        if (state.busy) return
        val target = step.coerceIn(RigFlowStep.START, RigFlowStep.RESULT)
        when {
            target == RigFlowStep.CHOOSE && state.step == RigFlowStep.START && !(state.filesReady && state.canStartNewProject) -> return
            target == RigFlowStep.CONFIRM && !state.canContinueChoose -> return
            target == RigFlowStep.RESULT && state.job == null -> return
        }
        mutable.update { it.copy(step = target, error = null, consent = if (target == RigFlowStep.CONFIRM && it.step != RigFlowStep.CONFIRM) false else it.consent) }
        try { persistDraft() } catch (e: RigStorageUnavailable) { showError(e) }
    }
    fun mode(value: String) = change {
        if (value !in setOf(MODE_PHOTO, MODE_VIDEO) || value == it.mode) it
        else if (value == MODE_PHOTO && !it.photoOffered || value == MODE_VIDEO && !it.offered(VIDEO_SWAP)) it
        else {
            val tier = if (value == MODE_PHOTO && !it.offered(if (it.tier == TIER_PRO) PHOTO_PRO else PHOTO_STANDARD))
                (if (it.offered(PHOTO_STANDARD)) TIER_STANDARD else TIER_PRO) else it.tier
            it.withChoice(value, tier)
        }
    }
    /** The Standaard/Pro slider: only for 'Op je foto' and only when the server offers both. */
    fun tier(value: String) = change {
        val quality = if (value == TIER_PRO) PHOTO_PRO else PHOTO_STANDARD
        if (it.mode != MODE_PHOTO || value == it.tier || value !in setOf(TIER_STANDARD, TIER_PRO) || !it.offered(quality)) it
        else it.withChoice(MODE_PHOTO, value)
    }
    /** Start edge of the trim rail; keeps the end where possible (web flowClipStart). */
    fun fragmentStart(valueMs: Long) = change {
        val motion = it.motion ?: return@change it
        val (start, length) = trimFragmentStart(motion.durationMs, it.startMs, it.duration, valueMs, it.product.maxSeconds) ?: return@change it
        it.copy(startMs = start, duration = length)
    }
    /** End edge of the trim rail, in whole seconds (web flowClipEnd). */
    fun fragmentEnd(valueMs: Long) = change {
        val motion = it.motion ?: return@change it
        val length = trimFragmentEnd(motion.durationMs, it.startMs, valueMs, it.product.maxSeconds) ?: return@change it
        it.copy(duration = length)
    }
    fun consent(value: Boolean) { if (!mutable.value.busy) mutable.update { it.copy(consent = value, quote = null, error = null) } }
    fun crop(subject: Boolean, crop: NormalizedCrop) = change { if (subject) it.copy(subjectCrop = crop) else it.copy(motionCrop = crop) }
    fun history(visible: Boolean) {
        poll?.cancel()
        mutable.update { it.copy(showHistory = visible, error = it.error.takeUnless { message -> message == STATUS_RETRY_NOTICE }) }
        if (!visible) { resumeVisibleStatus(); return }
        work("Video’s ophalen") {
            val jobs = try { repository.recent() } catch (e: Exception) {
                if (!e.isTemporaryStatusFailure()) throw e
                if (mutable.value.showHistory) {
                    mutable.update { it.copy(error = STATUS_RETRY_NOTICE) }
                    watchHistory(reload = true)
                }
                return@work
            }
            if (mutable.value.showHistory) {
                mutable.update { it.copy(history = jobs) }
                watchHistory(reload = false)
            }
        }
    }
    private fun watchHistory(reload: Boolean) {
        poll?.cancel()
        if (!foreground) return
        poll = viewModelScope.launch {
            try {
                if (reload) {
                    delay(STATUS_INTERVAL_MS)
                    val jobs = readStatus { repository.recent() }
                    mutable.update { it.copy(history = jobs) }
                }
                if (mutable.value.history.any { it.terminal }) refreshVideoBalance()
                while (mutable.value.history.any { !it.terminal }) {
                    delay(STATUS_INTERVAL_MS)
                    for (job in mutable.value.history.filterNot { it.terminal }) {
                        val fresh = readStatus { repository.job(job.id) }
                        mutable.update { s -> s.copy(history = s.history.map { if (it.id == fresh.id) fresh else it }) }
                        if (fresh.terminal) refreshVideoBalance()
                    }
                }
            } catch (e: CancellationException) { throw e } catch (e: Exception) { showError(e) }
        }
    }
    fun credits(visible: Boolean) { mutable.update { it.copy(showCredits = visible) }; if (visible) viewModelScope.launch { billing.refresh() } }
    /** Filters are an extra: without a connection the start screen simply works with your own video. */
    fun loadFilters() {
        if (filterLoad?.isActive == true || filterList.value.isNotEmpty()) return
        filterLoad = viewModelScope.launch {
            try { filterList.value = repository.filters.list() } catch (_: IOException) {}
        }
    }
    /** Also the retry after a failed download. */
    fun openFilter(filter: RigFilter) {
        clipLoad?.cancel()
        filterPreview.value = RigFilterPreview(filter)
        clipLoad = viewModelScope.launch {
            filterPreview.value = try { RigFilterPreview(filter, repository.filters.clip(filter)) }
            catch (_: IOException) { RigFilterPreview(filter, failed = true) }
        }
    }
    fun closeFilter() { clipLoad?.cancel(); filterPreview.value = null }
    /** The verified clip the customer just watched; from here it is an ordinary video. */
    fun useFilter() = work("Bestand openen") {
        val (filter, file) = filterPreview.value ?: return@work
        if (file == null) return@work
        closeFilter()
        val source = media.inspect(Uri.fromFile(file))
        check(source.isVideo) { "Kies een MP4-, MOV- of WebM-video." }
        RigMediaLimits.requireMotionLength(source.durationMs, null)
        mutable.update {
            val next = it.copy(motion = source, filter = filter, motionCrop = NormalizedCrop.FULL, startMs = 0, quote = null,
                mode = if (filter.bestInVideo && (it.config == null || it.offered(VIDEO_SWAP))) MODE_VIDEO else it.mode)
            next.copy(duration = next.maxLength)
        }
        persistDraft()
    }
    fun select(uri: Uri, target: String) = work("Bestand openen") {
        require(target in setOf("subject", "motion"))
        runCatching { getApplication<Application>().contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) }
        val source = media.inspect(uri)
        if (target == "subject") {
            check(!source.isVideo) { "Kies een JPG-, PNG- of WebP-foto." }
            check(min(source.width, source.height) >= RigMediaLimits.MIN_SIDE) { "Kies een foto van minstens 340 × 340 pixels." }
            mutable.update { it.copy(subject = source, subjectCrop = NormalizedCrop.FULL, quote = null) }
        } else {
            check(source.isVideo) { "Kies een MP4-, MOV- of WebM-video." }
            RigMediaLimits.requireMotionLength(source.durationMs, null)
            mutable.update {
                val next = it.copy(motion = source, filter = null, motionCrop = NormalizedCrop.FULL, startMs = 0, quote = null)
                next.copy(duration = next.maxLength)
            }
        }
        persistDraft()
    }
    fun generateStartPhoto(prompt: String, edit: Boolean) = work("Startfoto maken") {
        val state = mutable.value
        val session = repository.requireSession()
        check(state.step == RigFlowStep.START && state.session?.userId == session.userId)
        check(if (edit) state.startPhotoOffer.canEdit else state.startPhotoOffer.canCreate) { "Deze fotobewerking is niet beschikbaar." }
        require(prompt.isNotBlank() && prompt.length <= 400) { "Geef een beschrijving van maximaal 400 tekens." }
        val source = if (edit) {
            val selected = state.subject?.takeUnless { it.isVideo } ?: error("Kies eerst een foto om te bewerken.")
            media.prepareImage(selected, state.subjectCrop)
        } else null
        val file = repository.startPhoto(prompt.trim(), source?.file, session)
        val preview = media.inspect(Uri.fromFile(file))
        repository.api.checkSession(session)
        mutable.update { it.copy(startPhotoPreview = preview) }
    }

    private suspend fun refreshStartPhotoAvailability(session: NativeAuthSession) {
        val offer = try { repository.startPhotoOffer(session) }
        catch (error: CancellationException) { throw error }
        catch (_: Exception) { return }
        if (repository.store.session() == session && mutable.value.session?.userId == session.userId)
            mutable.update { it.copy(startPhotoOffer = offer) }
    }

    fun discardStartPhoto() {
        if (!mutable.value.busy) mutable.update { it.copy(startPhotoPreview = null) }
    }

    fun useStartPhoto() {
        val preview = mutable.value.startPhotoPreview ?: return
        change { it.copy(subject = preview, subjectCrop = NormalizedCrop.FULL, startPhotoPreview = null) }
    }

    fun saveStartPhoto(uri: Uri) = work("Startfoto bewaren") {
        val preview = mutable.value.startPhotoPreview ?: return@work
        withContext(Dispatchers.IO) {
            val resolver = getApplication<Application>().contentResolver
            resolver.openOutputStream(uri)?.use { output ->
                resolver.openInputStream(preview.uri)?.use { it.copyTo(output) } ?: error("De foto kon niet worden geopend.")
            } ?: error("De foto kon niet worden bewaard.")
        }
    }

    fun beginLogin(): Uri {
        val uri = repository.login.beginLogin()
        val draft = if (activeUser == null && mutable.value.session == null) repository.store.read("draft-anonymous") else null
        repository.store.write("draft-login", draft?.put("loginState", uri.getQueryParameter("state")))
        return uri
    }
    suspend fun completeLogin(uri: Uri) {
        mutable.update { it.copy(busy = true, stage = "Je RIG-account openen") }
        try {
            val pending = repository.store.read("draft-login")?.takeIf { it.optString("loginState") == uri.getQueryParameter("state") && it.optLong("expiresAt") > System.currentTimeMillis() }
            repository.login.completeCallback(uri)
            if(pending != null) {
                val user = repository.requireSession().userId
                pending.remove("loginState")
                repository.store.write("draft-$user", pending)
                draftRestored = false
            }
            repository.store.write("draft-login", null)
            repository.store.write("draft-anonymous", null)
            refreshAccount()
            recoverSubmission()
        } catch (e: CancellationException) { throw e } catch (e: Exception) { showError(e) }
        finally { mutable.update { it.copy(busy = false) } }
    }
    fun resume() {
        val wasPaused = !foreground
        foreground = true
        if (wasPaused) resumeVisibleStatus()
        restartBalancePolling()
        if (running?.isActive == true || mutable.value.busy || resuming?.isActive == true) return
        resuming = viewModelScope.launch {
            try {
                if (!repository.signedIn()) {
                    if (activeUser != null) clearExpiredAccount("Meld je opnieuw aan om verder te gaan.")
                    return@launch
                }
                refreshAccount()
                recoverSubmission()
                billing.refresh()
            } catch (e: CancellationException) { throw e } catch (e: Exception) { showError(e) }
        }
    }
    private suspend fun refreshAccount() {
        val session = repository.session()
        val config = repository.videoConfig()
        if (repository.store.session()?.userId != session.userId) return
        testerCredits.accountChanged(session.userId)
        if (activeUser != null && activeUser != session.userId) {
            closeChat()
            poll?.cancel()
            draftRestored = false
            mutable.update { RigScreenState(busy = it.busy, stage = it.stage, progress = it.progress) }
        }
        val discoverBilling = activeUser != session.userId || mutable.value.session?.funding != config.funding
        activeUser = session.userId
        mutable.update { it.copy(session = session.copy(funding = config.funding), config = config,
            providerBalance = it.providerBalance?.takeIf { config.funding == "owner-provider" && it.isFresh() }).fitToOffer() }
        if (discoverBilling) viewModelScope.launch { billing.refresh() }
        restartBalancePolling()
        repository.store.session()?.takeIf { it.userId == session.userId }?.let { credential ->
            viewModelScope.launch { refreshStartPhotoAvailability(credential) }
        }
        if (!draftRestored) {
            draftRestored = true
            try { restoreDraft() } catch (error: Exception) {
                if (activeUser == session.userId) draftRestored = false
                throw error
            }
        }
        // A restored confirmation needs an offered product and a valid fragment.
        mutable.update {
            val fitted = it.fitToOffer()
            if (fitted.step == RigFlowStep.CONFIRM && !fitted.canContinueChoose) fitted.copy(step = RigFlowStep.CHOOSE) else fitted
        }
    }
    fun pause() {
        foreground = false
        poll?.cancel()
        balancePolling?.cancel()
        balancePolling = null
        mutable.update { it.copy(providerBalanceLoading = false) }
    }
    private fun restartBalancePolling() {
        balancePolling?.cancel()
        balancePolling = null
        val user = mutable.value.session?.takeIf { it.funding == "owner-provider" }?.userId ?: return
        if(!foreground) return
        balancePolling = viewModelScope.launch {
            while(foreground && mutable.value.session?.userId == user && mutable.value.session?.funding == "owner-provider") {
                mutable.update { it.copy(providerBalanceLoading = true) }
                try {
                    repository.checkUser(user)
                    val balance = repository.providerBalance()
                    repository.checkUser(user)
                    mutable.update { if(it.session?.userId == user && it.session.funding == "owner-provider") it.copy(providerBalance = balance, providerBalanceLoading = false) else it }
                } catch(e: CancellationException) { throw e }
                catch(e: Exception) {
                    mutable.update { if(it.session?.userId == user) it.copy(providerBalance = null, providerBalanceLoading = false) else it }
                    if (e is RigStorageUnavailable || e is RigApiException && e.status == 401) { showError(e); return@launch }
                }
                val remaining = mutable.value.providerBalance?.let { it.expiresAt - System.currentTimeMillis() - 2_000L }
                delay(if(remaining == null) 15_000L else remaining.coerceIn(1_000L, 20_000L))
            }
        }
    }
    /** 'Maak mijn video': prepare the files, upload them and ask the server for its fixed quote. */
    fun prepareQuote() = work("Je foto voorbereiden…") {
        val s = mutable.value
        check(s.session != null) { "Meld je aan om verder te gaan." }
        val session = repository.requireSession()
        if (s.session.userId != session.userId) throw RigSessionReplacedException()
        check(s.step == RigFlowStep.CONFIRM && s.consent) { "Geef eerst toestemming om je video te maken." }
        check(s.enabled) { "Deze video is nu niet beschikbaar." }
        check(repository.store.pending(session.userId) == null && s.job?.terminal != false) { "Er loopt nog een opdracht. Bekijk eerst de status via Mijn video's." }
        val subject = s.subject?.takeUnless { it.isVideo } ?: error("Kies eerst je foto en video.")
        val motion = s.motion?.takeIf { it.isVideo } ?: error("Kies eerst je foto en video.")
        val quality = s.quality
        val limit = s.product.maxSeconds
        val seconds = s.duration
        check(s.fragmentValid) { "Kies een fragment van $FIXED_MIN_SECONDS tot $limit seconden." }
        check(s.swapIssue == null) { "Kies een andere video, of kies ‘Op je foto’." }
        // The same photo rules as the web confirmation (photo-standard: 340–3850 px, ratio 0.4–2.5).
        val rect = RigMediaLimits.pixelCrop(subject.width, subject.height, s.subjectCrop)
        check(min(rect[2], rect[3]) >= RigMediaLimits.MIN_SIDE) { "Je foto is te klein. Kies een foto van minstens 340 × 340 pixels." }
        check(rect[2].toDouble() / rect[3] in 0.4..2.5) { "Je foto is te breed of te hoog. Snij je foto bij (Foto bijsnijden) en probeer opnieuw." }
        val swap = quality == VIDEO_SWAP
        // Kling O3 returns, and fal bills, the unchanged video when it finds no usable
        // face. Refuse that photo here, before anything is uploaded or paid.
        val face = if (swap) {
            mutable.update { it.copy(stage = "Je gezicht controleren…") }
            when (val result = checkSwapFace(subject, s.subjectCrop)) {
                is SwapFaceResult.Usable -> result
                SwapFaceResult.NoFace, is SwapFaceResult.Blurry -> error(SWAP_FACE_MESSAGE)
            }
        } else null
        checkUnchanged(s)
        val image = media.prepareImage(subject, s.subjectCrop)
        val closeUp = face?.let { media.prepareImage(subject, it.closeUp) }
        mutable.update { it.copy(stage = "Je fragment voorbereiden… Houd RIG in beeld.") }
        val clip = media.prepareMotion(motion, s.startMs, seconds, s.motionCrop, true,
            minSide = if (swap) SWAP_MIN_SIDE else 0, maxDurationSeconds = 15,
            minimumFps = if (swap) SWAP_MIN_FPS - 0.1 else 19.9) { progress -> mutable.update { it.copy(progress = progress) } }
        checkUnchanged(s)
        mutable.update { it.copy(stage = "Je bestanden worden veilig verstuurd…", progress = null) }
        val imageId = repository.upload("image", image.file, session = session)
        val videoId = repository.upload("video", clip.file, seconds, true, session)
        val faceId = closeUp?.let { repository.upload("image", it.file, session = session) }
        val request = RigQuoteRequest(imageId, videoId, quality, keepSound = true, faceId = faceId)
        checkUnchanged(s)
        val quote = try { repository.quote(request, session) } catch (error: RigApiException) {
            if (error.status == 402 && error.code == "insufficient_credits") { openBuySheet(INSUFFICIENT_MESSAGE); return@work }
            throw error
        }
        checkUnchanged(s)
        var balance: Long? = null
        if (quote.funding in setOf("credits", "sponsored")) {
            val fresh = repository.session()
            check(fresh.userId == session.userId) { "Je account is gewijzigd. Open je opdracht opnieuw." }
            balance = fresh.balanceCents
            mutable.update { if (it.session?.userId == fresh.userId) it.copy(session = fresh.copy(funding = it.session.funding)) else it }
            val price = requireNotNull(quote.priceCents)
            if (price > fresh.balanceCents) {
                val text = "Deze video kost ${videosNl(videoCount(price))}. Je hebt nog ${videosNl(videoCount(fresh.balanceCents))}."
                if (quote.funding == "credits") openBuySheet(text) else mutable.update { it.copy(error = text) }
                return@work
            }
        }
        val device = if (quote.funding in setOf("credits", "owner-provider")) security.status(quote.funding == "owner-provider", session) else JSONObject().put("configured", true)
        repository.api.checkSession(session)
        checkUnchanged(s)
        mutable.update { it.copy(quote = quote, quoteBalanceCents = balance, needsRegistration = quote.funding == "credits" && !device.optBoolean("configured")) }
    }
    private fun checkUnchanged(reviewed: RigScreenState) {
        val now = mutable.value
        check(now.session?.userId == reviewed.session?.userId && now.subject == reviewed.subject && now.motion == reviewed.motion &&
            now.subjectCrop == reviewed.subjectCrop && now.motionCrop == reviewed.motionCrop && now.quality == reviewed.quality &&
            now.startMs == reviewed.startMs && now.duration == reviewed.duration) { "Je keuze is gewijzigd. Druk opnieuw op Maak mijn video." }
    }
    private fun openBuySheet(message: String) {
        mutable.update { it.copy(quote = null, error = message, showCredits = it.session?.funding == "credits") }
        if (mutable.value.showCredits) viewModelScope.launch { billing.refresh() }
    }
    /** The low-balance main action 'Koop video's' opens the buy sheet. */
    fun buyVideos() = credits(true)

    suspend fun register(activity: Activity) {
        if (mutable.value.busy) return
        mutable.update { it.copy(busy = true, stage = "Je apparaat instellen") }
        try { security.register(activity); mutable.update { it.copy(needsRegistration = false) } } catch (e: CancellationException) { throw e } catch (e: Exception) { showError(e) }
        finally { mutable.update { it.copy(busy = false) } }
    }
    /** 'Start mijn video': the only action that starts the paid job. */
    suspend fun confirm(activity: Activity) {
        if (mutable.value.busy) return
        val q = mutable.value.quote ?: return
        mutable.update { it.copy(busy = true, stage = "Bevestig op je apparaat", error = null) }
        try {
            val verification = if(q.funding in setOf("credits", "owner-provider")) security.verify(activity, q) else null
            check(mutable.value.quote == q) { "Je keuze is gewijzigd. Druk opnieuw op Maak mijn video." }
            mutable.update { it.copy(stage = "Je video wordt gestart…") }
            accept(repository.submit(q, verification))
        } catch (e: CancellationException) { throw e } catch (e: Exception) { showError(e) }
        finally { mutable.update { it.copy(busy = false) } }
    }
    private fun accept(job: RigJob) {
        mutable.update { it.copy(job = job, step = RigFlowStep.RESULT, error = null, quote = null, consent = false,
            showHistory = false, result = null) }
        observeJob(job)
    }
    private fun resumeVisibleStatus() {
        val s = mutable.value
        if (s.showHistory) watchHistory(reload = true)
        else s.job?.takeIf { !it.terminal || it.completed && s.result == null }?.let { observeJob(it) }
    }
    private suspend fun <T> readStatus(read: suspend () -> T): T {
        var retryDelay = STATUS_INTERVAL_MS
        while (true) {
            try {
                val response = read()
                currentCoroutineContext().ensureActive()
                mutable.update { if (it.error == STATUS_RETRY_NOTICE) it.copy(error = null) else it }
                return response
            } catch (e: Exception) {
                if (!e.isTemporaryStatusFailure()) throw e
                currentCoroutineContext().ensureActive()
                mutable.update { if (it.error == null) it.copy(error = STATUS_RETRY_NOTICE) else it }
                delay(retryDelay)
                retryDelay = (retryDelay * 2).coerceAtMost(30_000L)
            }
        }
    }
    private suspend fun refreshVideoBalance() {
        val fresh = readStatus { repository.session() }
        mutable.update { if (it.session?.userId == fresh.userId) it.copy(session = fresh.copy(funding = it.config?.funding ?: fresh.funding)) else it }
        restartBalancePolling()
    }
    private fun observeJob(job: RigJob, checkNow: Boolean = false) {
        poll?.cancel()
        if (!foreground) return
        poll = viewModelScope.launch {
            try {
                var current = job
                var wait = !checkNow
                while (!current.terminal) {
                    if (wait) delay(STATUS_INTERVAL_MS)
                    current = readStatus { repository.job(job.id) }
                    mutable.update { it.copy(job = current, history = it.history.map { row -> if (row.id == job.id) current else row }) }
                    wait = true
                }
                if (current.completed) {
                    val result = repository.download(current)
                    currentCoroutineContext().ensureActive()
                    mutable.update { if (it.job?.id == current.id) it.copy(result = result) else it }
                }
                refreshVideoBalance()
            } catch (e: CancellationException) { throw e } catch (e: Exception) { showError(e) }
        }
    }
    fun open(job: RigJob) = accept(job)
    fun checkSubmission() = work("Je videoaanvraag controleren") { recoverSubmission() }
    private suspend fun recoverSubmission() {
        val known = repository.store.session()?.let { repository.store.pending(it.userId)?.jobId }
        if (known != null && mutable.value.showHistory) return
        if (known != null && mutable.value.job?.id == known && poll?.isActive == true) return
        val job = try { repository.recoverPending() } catch (e: Exception) {
            if (known == null || !e.isTemporaryStatusFailure()) throw e
            // The server already returned this opaque job ID before interruption.
            // Its current progress will be read by the normal lifecycle-aware observer.
            RigJob(known, "unknown", null, JSONObject())
        }
        mutable.update {
            it.copy(pendingSubmission = false, error = when {
                !it.pendingSubmission -> it.error
                job == null -> "De opdracht is niet gestart. Je kunt opnieuw beginnen."
                else -> null
            })
        }
        if (job != null && !mutable.value.showHistory) accept(job)
    }
    fun checkStatus() { val job = mutable.value.job; if (job != null) observeJob(job, checkNow = true) else resume() }
    suspend fun purchase(activity: Activity, id: String) { try { billing.purchase(activity, id); refreshAccount() } catch (e: CancellationException) { throw e } catch (e: Exception) { showError(e) } }
    fun logout() = work("Afmelden") {
        closeChat()
        val user = activeUser ?: mutable.value.session?.userId
        poll?.cancel()
        resuming?.cancel()
        accountRequestJob?.cancel()
        testerCredits.clear()
        try {
            repository.logout()
        } finally {
            activeUser = null
            draftRestored = false
            mutable.value = RigScreenState()
            // Also drop the recovery record of the removed photo-recast flow.
            user?.let { repository.store.write("draft-$it", null); repository.store.write("recast-recovery-$it", null) }
            repository.store.write("draft-anonymous", null)
            repository.store.write("draft-login", null)
        }
    }
    /** 'Nog eentje': a new draft keeps the files but never hides an open job. */
    fun newVideo() {
        val s = mutable.value
        if (s.busy || s.openJob) return
        poll?.cancel()
        change { it.copy(step = RigFlowStep.START, job = null, result = null, consent = false) }
    }
    private fun work(stage: String, block: suspend () -> Unit) {
        if (running?.isActive == true || mutable.value.busy) return
        running = viewModelScope.launch {
            mutable.update { it.copy(busy = true, stage = stage, progress = null, error = null) }
            try { block() } catch (e: CancellationException) { throw e } catch (e: Exception) { showError(e) }
            finally { mutable.update { it.copy(busy = false, progress = null) } }
        }
    }
    private fun persistDraft() {
        val s = mutable.value
        val user = s.session?.userId
        val key = if(user == null) "draft-anonymous" else "draft-$user"
        repository.store.write(key, draftSnapshot(s))
    }
    private fun draftSnapshot(s: RigScreenState): JSONObject =
        JSONObject().put("version", "fixed-flow-v1").put("expiresAt", System.currentTimeMillis() + 86400000)
            .put("subject", s.subject?.uri?.toString()).put("motion", s.motion?.uri?.toString())
            .put("startMs", s.startMs).put("duration", s.duration).put("step", s.step.coerceIn(RigFlowStep.START, RigFlowStep.CONFIRM))
            .put("subjectCrop", cropJson(s.subjectCrop)).put("motionCrop", cropJson(s.motionCrop))
            .put("mode", s.mode).put("tier", s.tier).put("filter", s.filter?.toJson())
    private suspend fun restoreDraft(anonymousKey: String? = null) {
        val user = mutable.value.session?.userId
        val key = if(anonymousKey == "draft-anonymous" && user == null) anonymousKey else user?.let { "draft-$it" } ?: return
        val d = repository.store.read(key) ?: return
        if (d.optLong("expiresAt") <= System.currentTimeMillis()) { repository.store.write(key, null); return }
        suspend fun source(key: String): NativeMediaSource? = d.optString(key).takeIf { it.isNotBlank() && it != "null" }?.let { runCatching { media.inspect(Uri.parse(it)) }.getOrNull() }
        // Drafts from the removed editor (pairs, trials, close-ups) restore only their files.
        val current = d.optString("version") == "fixed-flow-v1"
        val subject = source("subject")?.takeUnless { it.isVideo }
        val motion = source("motion")?.takeIf { it.isVideo }
        currentCoroutineContext().ensureActive()
        if (mutable.value.session?.userId != user || repository.store.session()?.userId != user) return
        mutable.update {
            var restored = it.copy(subject = subject, motion = motion,
                filter = if (motion == null) null else RigFilter.from(d.optJSONObject("filter")),
                subjectCrop = if (subject == null) NormalizedCrop.FULL else cropFrom(d.optJSONArray("subjectCrop")),
                motionCrop = if (motion == null) NormalizedCrop.FULL else cropFrom(d.optJSONArray("motionCrop")),
                mode = if (current && d.optString("mode") == MODE_VIDEO) MODE_VIDEO else MODE_PHOTO,
                tier = if (current && d.optString("tier") == TIER_PRO) TIER_PRO else TIER_STANDARD,
                startMs = 0, duration = 0, consent = false)
            if (motion != null) {
                val savedStart = if (current) d.optLong("startMs") else 0L
                val start = boundedFragmentStart(motion.durationMs, savedStart) ?: 0L
                restored = restored.copy(startMs = start)
                val saved = if (current) d.optInt("duration") else 0
                restored = restored.copy(duration = if (saved in FIXED_MIN_SECONDS..restored.maxLength) saved else restored.maxLength)
            }
            val step = if (current && restored.filesReady) d.optInt("step").coerceIn(RigFlowStep.START, RigFlowStep.CONFIRM) else RigFlowStep.START
            // Review a corrected legacy selection before confirming it.
            val moved = current && restored.startMs != d.optLong("startMs")
            restored.copy(step = if (moved && step == RigFlowStep.CONFIRM) RigFlowStep.CHOOSE else step).fitToOffer()
        }
    }
    private fun cropJson(c: NormalizedCrop) = JSONArray(listOf(c.left,c.top,c.right,c.bottom))
    private fun cropFrom(a: JSONArray?) = runCatching { if(a==null) NormalizedCrop.FULL else NormalizedCrop(a.getDouble(0).toFloat(),a.getDouble(1).toFloat(),a.getDouble(2).toFloat(),a.getDouble(3).toFloat()) }.getOrDefault(NormalizedCrop.FULL)
    override fun onCleared() { closeChat(); testerCredits.clear(); billing.close(); super.onCleared() }
}

/** Dutch wording for server-side style messages; the UI translates them through the catalog. */
internal fun videosNl(count: Long) = if (count == 1L) "1 video" else "$count video's"
