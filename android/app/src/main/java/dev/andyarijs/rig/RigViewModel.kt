package dev.andyarijs.rig

import android.app.Activity
import android.app.Application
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
import kotlinx.coroutines.flow.update
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.UUID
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

data class RigScreenState(
    val step: Int = 0, val session: RigSession? = null, val config: RigVideoConfig? = null,
    val providerBalance: RigProviderBalance? = null, val providerBalanceLoading: Boolean = false,
    val subject: NativeMediaSource? = null, val motion: NativeMediaSource? = null,
    val subjectRevision: Long = 0, val legacyPairSelection: Boolean = false,
    val legacyOnlyOptions: Boolean = false, val legacyCleanup: Boolean = false,
    val missingLegacyFace: Boolean = false, val missingLegacyAngles: Int = 0,
    val sourceAStartMs: Long = 0, val sourceASeconds: Int = 5, val sourceBSeconds: Int = 5,
    val frameMs: Long = 0, val startMs: Long = 0, val duration: Int = 5,
    val subjectCrop: NormalizedCrop = NormalizedCrop.FULL, val motionCrop: NormalizedCrop = NormalizedCrop.FULL,
    val face: NativeMediaSource? = null, val angles: List<NativeMediaSource> = emptyList(),
    // A null quality keeps an explicit in-video selection until account capabilities are known.
    val quality: String? = REFERENCE_PAIR, val prompt: String = "", val keepSound: Boolean = true,
    val trial: Boolean = false, val busy: Boolean = false, val stage: String = "", val progress: Int? = null,
    val error: String? = null, val priceShortfall: RigPriceShortfall? = null, val quote: RigQuote? = null, val job: RigJob? = null,
    val pendingSubmission: Boolean = false,
    val quotedReference: NativeMediaSource? = null, val quotedReferenceDigest: String? = null,
    val canRefineReference: Boolean = false, val rejectedReference: NativeMediaSource? = null,
    val rejectedReferenceIsUpload: Boolean = false,
    val refiningJobId: String? = null,
    val result: File? = null, val fullAvailable: Boolean = false,
    val draftLookupFailed: Boolean = false,
    val history: List<RigJob> = emptyList(), val showHistory: Boolean = false,
    val showCredits: Boolean = false, val needsRegistration: Boolean = false,
    val accountRequest: RigAccountRequestDialog? = null,
    val startPhotoOffer: RigStartPhotoOffer = RigStartPhotoOffer(),
    val startPhotoPreview: NativeMediaSource? = null,
) {
    val placementAvailable: Boolean get() = config == null || (config.enabled && quality in config.qualities)
    val paired: Boolean get() = quality == REFERENCE_PAIR
    val needsLegacyPhoto: Boolean get() = legacyPairSelection && subject?.isVideo == true
    val needsLegacyVideo: Boolean get() = legacyPairSelection && motion?.isVideo == false
    val prompted: Boolean get() = quality == PROMPT_EDIT
    val showPromptClip: Boolean get() = prompted && (config == null || !config.enabled || config.qualities.isEmpty() || PROMPT_EDIT in config.qualities)
    val inVideo: Boolean get() = paired || prompted || quality == null || quality == "human-recast" || quality == "edit-standard"

    val fragmentIssue: String? get() = when {
        quality != "human-recast" || motion == null || !placementAvailable -> null
        motion.durationMs < 6_000L -> "Kies een bewegingsvideo van minstens 6 seconden."
        motion.durationMs - startMs < 6_000L -> "Kies een eerder beginpunt zodat er minstens 6 seconden overblijven."
        else -> null
    }

    fun withQuality(value: String?): RigScreenState {
        val seconds = duration.coerceIn(if (value == "human-recast") 6 else 3, maxClipSeconds(value))
        val updated = copy(quality = value, duration = seconds, keepSound = value == "human-recast" || keepSound,
            trial = trial && seconds > if (value == "human-recast") 6 else 5)
        if (value != REFERENCE_PAIR || paired) return updated

        // In a legacy job the first video provided a still frame. Both videos are clips in a pair.
        val first = subject?.takeUnless { it.isVideo && it.durationMs < 3_000L }
        val second = motion?.takeUnless { it.isVideo && it.durationMs < 3_000L }
        return updated.copy(subject = first, motion = second, legacyPairSelection = false,
            sourceAStartMs = 0, sourceASeconds = first.initialPairSeconds(),
            startMs = 0, sourceBSeconds = second.initialPairSeconds())
    }

    internal fun forNewVideo(): RigScreenState {
        val quality = if (config == null || REFERENCE_PAIR in config.qualities) REFERENCE_PAIR else PROMPT_EDIT
        return withQuality(quality).copy(legacyPairSelection = false, prompt = "", face = null, angles = emptyList(),
            legacyOnlyOptions = false, legacyCleanup = false,
            missingLegacyFace = false, missingLegacyAngles = 0,
            step = 1, result = null, job = null, fullAvailable = false, draftLookupFailed = false, trial = false,
            refiningJobId = null, canRefineReference = false, rejectedReference = null)
    }
}

private const val STATUS_RETRY_NOTICE = "De status is tijdelijk niet beschikbaar. RIG controleert je bestaande opdracht automatisch opnieuw."
private const val STATUS_INTERVAL_MS = 5_000L
private fun Exception.isTemporaryStatusFailure() = this is IOException ||
    this is RigApiException && (status in setOf(408, 429) || status in 500..599)

private fun NativeMediaSource?.initialPairSeconds(remaining: Int = 30): Int =
    if (this?.isVideo == true) minOf(remaining.toLong(), durationMs / 1000L, 5L).toInt() else 5

internal data class DancePhotoSelection(
    val source: NativeMediaSource, val frameMs: Long, val crop: NormalizedCrop,
    val userId: String?, val revision: Long,
)

internal fun RigScreenState.dancePhotoSelection() = subject?.takeIf { quality == "pro" || quality == "standard" }?.let {
    DancePhotoSelection(it, if (it.isVideo) frameMs else 0, subjectCrop, session?.userId, subjectRevision)
}

private fun selectedFrame(source: NativeMediaSource?, positionMs: Long): Long =
    if (source?.isVideo == true) positionMs.coerceIn(0L, (source.durationMs - 1).coerceAtLeast(0L)) else 0L

internal data class DancePhotoCheckResult(val selection: DancePhotoSelection, val assessment: DancePhotoAssessment?)

internal typealias AssessDancePhoto = suspend (NativeMediaSource, Long, NormalizedCrop) -> DancePhotoAssessment

class RigViewModel internal constructor(
    app: Application, val repository: RigRepository, assessPhoto: AssessDancePhoto? = null, playGateway: PlayStoreGateway? = null,
    credentialAssertion: CredentialAssertion? = null,
) : AndroidViewModel(app) {
    constructor(app: Application) : this(app, RigRepository(app))
    private val media = RigMediaPreparer(app)
    private val checkDancePhoto = assessPhoto ?: DancePhotoChecker(media)::check
    private val checkedPhoto = MutableStateFlow<DancePhotoCheckResult?>(null)
    internal val dancePhotoCheck = checkedPhoto.asStateFlow()
    private val security = if (credentialAssertion == null) RigDeviceSecurity(repository) else RigDeviceSecurity(repository, credentialAssertion)
    private val mutable = MutableStateFlow(RigScreenState())
    val billing = if (playGateway == null) RigPlayBilling(app, repository, viewModelScope) { user -> mutable.value.session?.takeIf { it.userId == user }?.funding }
        else RigPlayBilling(null, repository, viewModelScope, { user -> mutable.value.session?.takeIf { it.userId == user }?.funding }, playGateway, Dispatchers.Main.immediate)
    val state = mutable.asStateFlow()
    val testerCredits = RigTesterCredits(repository, viewModelScope, onBalance = { balance ->
        mutable.update { current ->
            if (current.session?.userId == balance.userId)
                current.copy(session = balance.copy(funding = current.session.funding)) else current
        }
    }, onAccountError = ::showError)
    private var running: Job? = null
    private var poll: Job? = null
    private var fullPrepared: PreparedMediaRefs? = null
    private var restoredFullRequest: RigQuoteRequest? = null
    private var draftRestored = false
    private var activeUser: String? = null
    private var resuming: Job? = null
    private var foreground = true
    private var balancePolling: Job? = null
    private var accountRequestJob: Job? = null

    init {
        media.pruneCache()
        viewModelScope.launch {
            state.map { it.dancePhotoSelection() }.distinctUntilChanged().collectLatest { selection ->
                checkedPhoto.value = null
                if (selection == null) return@collectLatest
                val assessment = try {
                    checkDancePhoto(selection.source, selection.frameMs, selection.crop)
                } catch (error: CancellationException) {
                    throw error
                } catch (_: Exception) {
                    null
                }
                currentCoroutineContext().ensureActive()
                if (selection == mutable.value.dancePhotoSelection()) {
                    checkedPhoto.value = DancePhotoCheckResult(selection, assessment)
                }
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
            mutable.update { it.copy(error = e.message, priceShortfall = null) }
            return
        }
        val uncertain = pending != null && pending.jobId == null
        mutable.update {
            it.copy(
                quote = if (uncertain || error is RigApiException && error.capacityRefusedBeforeStart) null else it.quote,
                pendingSubmission = uncertain,
                priceShortfall = (error as? RigApiException)?.shortfall?.takeUnless { uncertain },
                error = if (uncertain) "De ontvangst van je videoaanvraag is nog niet bevestigd. Controleer de status."
                        else if (error is RigApiException && error.code == "reference_model_unsupported") "Geen beschikbaar model ondersteunt deze opdracht met deze bestanden en duur."
                        else if (error is RigApiException && error.code == "reference_photo_previously_rejected") "Dit model heeft deze foto eerder afgewezen. Vraag een nieuwe prijsopgave met een andere verwerking of kies een andere foto."
                        else if (error is RigApiException && error.code == "reference_pair_format") "Controleer beide bronnen. Elk videofragment mag 3 tot 30 seconden duren en beide fragmenten samen maximaal 30 seconden."
                        else error.message?.take(350) ?: "Dit lukte niet. Probeer het opnieuw.",
            )
        }
    }
    private fun clearExpiredAccount(message: String) {
        running?.cancel()
        poll?.cancel()
        resuming?.cancel()
        balancePolling?.cancel()
        accountRequestJob?.cancel()
        testerCredits.clear()
        fullPrepared = null
        restoredFullRequest = null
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
    fun clearError() { mutable.update { it.copy(error = null, priceShortfall = null) } }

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
    private fun change(mediaChanged: Boolean = true, block: (RigScreenState) -> RigScreenState) {
        val current = mutable.value
        if (current.busy) return
        val edited = block(current)
        if (current == edited) return
        mutable.value = edited.copy(quote = null, error = null)
        if (mediaChanged) {
            fullPrepared = null
            restoredFullRequest = null
        }
        try { persistDraft() } catch (e: RigStorageUnavailable) { showError(e) }
    }
    fun step(step: Int) {
        val state = mutable.value
        if (state.busy) return
        if (state.step == 0 && step == 1 && (state.refiningJobId != null || state.job != null)) newVideo()
        else mutable.update { it.copy(step = step, error = null) }
    }
    fun prompt(value: String) = change(mediaChanged = false) { it.copy(prompt = value.take(1900)) }
    fun quality(value: String?) = change {
        if (it.quality == value || it.config?.let { config -> !config.enabled || value !in config.qualities } == true) it
        else it.withQuality(value).copy(trial = false)
    }
    fun keepSound(value: Boolean) = change { it.copy(keepSound = if(it.quality == "human-recast") true else value) }
    fun trial(value: Boolean) = change { it.copy(trial = value) }
    fun playbackFrame(uri: Uri, value: Long) {
        if (mutable.value.subject?.uri == uri) frame(value)
    }
    fun frame(value: Long) = change { it.copy(frameMs = selectedFrame(it.subject, value)) }
    fun timing(start: Long, duration: Int) = change { it.copy(startMs = start, duration = duration.coerceIn(if(it.quality == "human-recast") 6 else 3, maxClipSeconds(it.quality))) }
    fun sourceTiming(first: Boolean, start: Long, seconds: Int) = change {
        val source = if (first) it.subject else it.motion
        val other = if (first) it.motion else it.subject
        val otherSeconds = if (first) it.sourceBSeconds else it.sourceASeconds
        if (!it.paired || source?.isVideo != true) return@change it
        val maxSeconds = minOf((source.durationMs / 1000).toInt(), 30 - if (other?.isVideo == true) otherSeconds else 0)
        val length = seconds.coerceIn(3, maxSeconds)
        val offset = start.coerceIn(0L, source.durationMs - length * 1000L)
        if (first) it.copy(sourceAStartMs = offset, sourceASeconds = length) else it.copy(startMs = offset, sourceBSeconds = length)
    }
    fun outputDuration(seconds: Int) = change {
        val length = seconds.coerceIn(3, 30)
        it.copy(duration = length, trial = it.trial && length > 5)
    }
    fun crop(subject: Boolean, crop: NormalizedCrop) = change { if (subject) it.copy(subjectCrop = crop) else it.copy(motionCrop = crop) }
    fun removeReference(index: Int) = change {
        if (index < 0) it.copy(face = null, angles = emptyList(), legacyOnlyOptions = it.legacyCleanup,
            missingLegacyFace = false, missingLegacyAngles = 0)
        else it.copy(angles = it.angles.filterIndexed { n, _ -> n != index })
    }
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
    fun select(uri: Uri, target: String) = work("Bestand openen") {
        runCatching { getApplication<Application>().contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) }
        val source = media.inspect(uri)
        if (mutable.value.paired && target in setOf("subject", "motion")) {
            if (source.isVideo) RigMediaLimits.requireMotionLength(source.durationMs, REFERENCE_PAIR)
            mutable.update { current ->
                val first = target == "subject"
                val other = if (first) current.motion else current.subject
                val otherLength = if (first) current.sourceBSeconds else current.sourceASeconds
                // Both clips keep their own cuts; replacing one input never shortens the other silently.
                val remaining = 30 - if (other?.isVideo == true) otherLength else 0
                check(!source.isVideo || remaining >= 3) { "Verkort eerst het andere fragment tot maximaal 27 seconden." }
                val length = source.initialPairSeconds(remaining)
                if (first) current.copy(subject = source, subjectRevision = current.subjectRevision + 1, subjectCrop = NormalizedCrop.FULL,
                    frameMs = 0, sourceAStartMs = 0, sourceASeconds = length, quote = null)
                else current.copy(motion = source, motionCrop = NormalizedCrop.FULL, startMs = 0, sourceBSeconds = length, quote = null)
            }
            fullPrepared = null
            restoredFullRequest = null
            persistDraft()
            return@work
        }
        if (target == "motion") {
            check(source.isVideo) { "Kies een bewegingsvideo." }
            RigMediaLimits.requireMotionLength(source.durationMs, mutable.value.quality)
        }
        if (target in setOf("face", "angle")) check(!source.isVideo) { "Kies een foto. Een beeld uit je referentievideo voeg je toe met ‘Gebruik dit beeld’." }
        mutable.update { current -> when (target) {
            "subject" -> current.copy(subject = source, subjectRevision = current.subjectRevision + 1, subjectCrop = NormalizedCrop.FULL, frameMs = 0, quote = null)
            "motion" -> current.copy(motion = source, motionCrop = NormalizedCrop.FULL, startMs = 0, duration = min((source.durationMs / 1000).toInt(), maxClipSeconds(current.quality)).coerceAtLeast(if(current.quality == "human-recast") 6 else 3), quote = null, refiningJobId = current.refiningJobId.takeIf { current.motion?.uri == uri })
            "face" -> current.copy(face = source, missingLegacyFace = false, quote = null)
            else -> { check(current.face != null) { "Voeg eerst een close-up toe." }; check(current.angles.size < 3); current.copy(angles = current.angles + source, missingLegacyAngles = (current.missingLegacyAngles - 1).coerceAtLeast(0), quote = null) }
        } }
        fullPrepared = null; restoredFullRequest = null; persistDraft()
    }
    fun generateStartPhoto(prompt: String, edit: Boolean) = work("Startfoto maken") {
        val state = mutable.value
        val session = repository.requireSession()
        check(state.step == 1 && state.session?.userId == session.userId)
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
        change { it.copy(subject = preview, subjectRevision = it.subjectRevision + 1, subjectCrop = NormalizedCrop.FULL, frameMs = 0, startPhotoPreview = null) }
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

    fun referenceFrame(face: Boolean) = work("Referentiebeeld bewaren") {
        val s = mutable.value; val source = s.subject ?: error("Kies eerst je eigen video.")
        check(source.isVideo)
        val asset = media.prepareFrame(source, s.frameMs, s.subjectCrop)
        val ref = media.inspect(Uri.fromFile(asset.file))
        mutable.update { if (face) it.copy(face = ref, missingLegacyFace = false, quote = null) else { check(it.face != null && it.angles.size < 3) { "Voeg eerst een close-up toe. Maximaal drie hoeken." }; it.copy(angles = it.angles + ref, missingLegacyAngles = (it.missingLegacyAngles - 1).coerceAtLeast(0), quote = null) } }
        fullPrepared = null
        restoredFullRequest = null
        persistDraft()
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
            poll?.cancel()
            fullPrepared = null; restoredFullRequest = null; draftRestored = false
            mutable.update { RigScreenState(busy = it.busy, stage = it.stage, progress = it.progress) }
        }
        val discoverBilling = activeUser != session.userId || mutable.value.session?.funding != config.funding
        activeUser = session.userId
        mutable.update { it.copy(session = session.copy(funding = config.funding), config = config,
            providerBalance = it.providerBalance?.takeIf { config.funding == "owner-provider" && it.isFresh() }) }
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
        val state = mutable.value
        if (state.session?.userId != session.userId || state.config != config) return
        val resolved = when {
            !state.paired && !state.legacyOnlyOptions && state.face == null && state.angles.isEmpty() &&
                restoredFullRequest == null && state.refiningJobId == null && state.job == null && state.quote == null &&
                config.enabled && REFERENCE_PAIR in config.qualities -> state.withQuality(REFERENCE_PAIR)
            state.paired && REFERENCE_PAIR !in config.qualities && restoredFullRequest == null && state.refiningJobId == null && state.job == null -> {
                val hasFiles = state.subject != null || state.motion != null
                // With a new draft, keep the generic placement choice visible until
                // the customer explicitly picks a mode their account supports.
                val promptEdit = PROMPT_EDIT.takeIf { !hasFiles || it in config.qualities }
                val fallback = state.withQuality(promptEdit).copy(legacyPairSelection = hasFiles,
                    duration = if (state.motion?.isVideo == true) state.sourceBSeconds else state.duration,
                    trial = false)
                val step = when {
                    !hasFiles -> state.step
                    fallback.needsLegacyPhoto || fallback.needsLegacyVideo -> 1
                    state.step >= 2 -> 2
                    else -> state.step
                }
                fallback.copy(step = step)
            }
            state.quality == null && !state.legacyPairSelection && config.videoEditQuality != null -> state.withQuality(config.videoEditQuality)
            else -> state
        }
        val needsFragment = restoredFullRequest == null && resolved.fragmentIssue != null
        val next = if (resolved.step == 3 && (!resolved.placementAvailable || needsFragment)) resolved.copy(step = 2) else resolved
        if (next != state) {
            mutable.value = next.copy(quote = null)
            persistDraft()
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
    fun prepareQuote() = work("Je gekozen beelden voorbereiden") {
        val s = mutable.value
        check(s.session != null) { "Meld je aan om je prijs te bekijken." }
        val session = repository.requireSession()
        if (s.session.userId != session.userId) throw RigSessionReplacedException()
        check(s.config?.enabled == true) { "Video maken is tijdelijk niet beschikbaar." }
        check(!s.legacyCleanup) { "Dit fragment gebruikt een verwerking die nog niet in Android beschikbaar is. Open het op de website." }
        val quality = s.quality
        check(quality != null && quality in s.config.qualities) { "Deze verwerking is nog niet beschikbaar voor je account." }
        check(!s.needsLegacyPhoto && !s.needsLegacyVideo) { "Controleer de twee bestanden voor je verdergaat." }
        check(s.prompt.isNotBlank()) { "Beschrijf eerst wat je wilt zien." }
        restoredFullRequest?.let { request ->
            if (request.quality == "human-recast") checkReference(session, imageId = request.imageId, cachedUri = s.subject?.uri?.toString())
            mutable.update { it.copy(stage = "Je volledige video berekenen") }
            val quote = repository.quote(request.copy(prompt = s.prompt), session)
            val reference = quote.referencePhoto?.let {
                (if (it.sourceIndex == 0) s.subject else s.motion)?.takeUnless { source -> source.isVideo }
            }
            val digest = reference?.let { withContext(Dispatchers.IO) { sha256(File(requireNotNull(it.uri.path))) } }
            readyQuote(quote, false, session, reference, digest)
            return@work
        }
        check(!s.missingLegacyFace && s.missingLegacyAngles == 0 &&
            (!s.legacyOnlyOptions || s.face != null || s.angles.isNotEmpty())) { "Je extra referenties ontbreken. Kies ze opnieuw of verwijder ze voordat je verdergaat." }
        check(s.angles.isEmpty() || s.face != null) { "Voeg eerst een close-up toe." }
        if (quality == REFERENCE_PAIR) {
            val selected = listOfNotNull(s.subject, s.motion)
            check(selected.size == 2) { "Kies beide bestanden." }
            selected.filter { it.isVideo }.forEach { RigMediaLimits.requireMotionLength(it.durationMs, REFERENCE_PAIR) }
            val imageSlot = selected.indices.singleOrNull { !selected[it].isVideo }
            var preparedPhoto: PreparedAsset? = null
            val refs = selected.mapIndexed { index, source ->
                val crop = if (index == 0) s.subjectCrop else s.motionCrop
                if (source.isVideo) {
                    val start = if (index == 0) s.sourceAStartMs else s.startMs
                    val seconds = if (index == 0) s.sourceASeconds else s.sourceBSeconds
                    val clip = media.prepareMotion(source, start, seconds, crop, referencePair = true) { progress -> mutable.update { it.copy(progress = progress) } }
                    RigSourceRef(repository.upload("video", clip.file, clip.durationSeconds, clip.hasAudio, session, referencePair = true), "video")
                } else {
                    val photo = media.prepareImage(source, crop)
                    if (index == imageSlot) preparedPhoto = photo
                    RigSourceRef(repository.upload("image", photo.file, session = session), "image")
                }
            }
            val trial = s.trial && s.duration > 5
            mutable.update { it.copy(stage = "Je prijs berekenen", progress = null) }
            val quote = repository.quote(RigQuoteRequest.pair(refs, s.prompt, if (trial) 5 else s.duration), session)
            if (trial) repository.saveDraft(JSONObject().put("trialQuoteId", quote.id)
                .put("quality", REFERENCE_PAIR).put("fullDurationSeconds", s.duration), session)
            readyQuote(quote, trial, session, preparedPhoto?.let { media.inspect(Uri.fromFile(it.file)) }, preparedPhoto?.revision)
            return@work
        }
        val subject = s.subject ?: error("Kies je foto of een beeld uit je eigen video.")
        val motion = s.motion ?: error("Kies de bewegingsvideo.")
        if(s.quality == "human-recast") check(s.duration in 6..15 && s.startMs + s.duration * 1000L <= motion.durationMs && s.keepSound) { "Kies voor deze bewerking een fragment van 6 tot 15 seconden met het originele geluid." }
        val primary = if (subject.isVideo) media.prepareFrame(subject, s.frameMs, s.subjectCrop) else media.prepareImage(subject, s.subjectCrop)
        if (quality == "human-recast") {
            // If only the sealed JPEG survived, re-encoding it unedited changes bytes without changing the reference.
            val unedited = subject.uri.toString().takeIf { !subject.isVideo && s.subjectCrop == NormalizedCrop.FULL }
            checkReference(session, primary.revision, cachedUri = unedited)
        }
        val face = s.face?.takeIf { s.quality == "pro" }?.let { media.prepareImage(it) }
        val angles = s.angles.takeIf { s.quality == "pro" }.orEmpty().map { media.prepareImage(it) }
        val minVideoSide = when (quality) {
            PROMPT_EDIT -> 700
            "edit-standard", "human-recast" -> 720
            else -> 0
        }
        val minimumFps = if (quality == PROMPT_EDIT) 23.9 else 19.9
        val full = media.prepareMotion(motion, s.startMs, s.duration, s.motionCrop, s.keepSound,
            minSide = minVideoSide, maxDurationSeconds = maxClipSeconds(s.quality), minimumFps = minimumFps, referencePair = s.legacyPairSelection) { progress -> mutable.update { it.copy(progress = progress) } }
        fullPrepared = PreparedMediaRefs(primary, full, face, angles)
        val trialSeconds = if (s.quality == "human-recast") 6 else 5
        val trial = s.trial && s.duration > trialSeconds
        val clip = if (trial) media.prepareMotion(motion, s.startMs, trialSeconds, s.motionCrop, s.keepSound,
            minSide = minVideoSide, maxDurationSeconds = maxClipSeconds(s.quality), minimumFps = minimumFps, referencePair = s.legacyPairSelection) { progress -> mutable.update { it.copy(progress = progress) } } else full
        mutable.update { it.copy(stage = "Je gekozen fragment veilig uploaden", progress = null) }
        val imageId = repository.upload("image", primary.file, session = session)
        val faceId = face?.let { repository.upload("face", it.file, session = session) }
        val angleIds = angles.map { repository.upload("angle", it.file, session = session) }
        val videoId = repository.upload("video", clip.file, clip.durationSeconds, s.keepSound, session)
        val request = RigQuoteRequest(imageId, videoId, quality, s.prompt, s.keepSound, false, faceId, angleIds)
        mutable.update { it.copy(stage = "Je prijs berekenen") }
        val quote = repository.quote(request, session)
        if (trial) {
            mutable.update { it.copy(stage = "Je volledige fragment bewaren") }
            val fullId = repository.upload("video", full.file, full.durationSeconds, s.keepSound, session)
            repository.saveDraft(request.fullDraft(quote.id, fullId, s.duration, s.startMs), session)
        }
        val quotedReference = if (quality == "human-recast") media.inspect(Uri.fromFile(primary.file)) else null
        readyQuote(quote, trial, session, quotedReference, primary.revision.takeIf { quotedReference != null })
    }
    private suspend fun readyQuote(quote: RigQuote, trial: Boolean, session: NativeAuthSession, quotedReference: NativeMediaSource?, digest: String?) {
        val device = if(quote.funding in setOf("credits", "owner-provider")) security.status(quote.funding == "owner-provider", session) else JSONObject().put("configured", true)
        repository.api.checkSession(session)
        mutable.update { it.copy(quote = quote, quotedReference = quotedReference, quotedReferenceDigest = digest, fullAvailable = trial, needsRegistration = quote.funding == "credits" && !device.optBoolean("configured")) }
    }
    private fun checkReference(session: NativeAuthSession, digest: String? = null, imageId: String? = null, cachedUri: String? = null) {
        val jobId = mutable.value.refiningJobId ?: return
        check(!repository.recastRecovery.rejects(session.userId, jobId, digest, imageId, cachedUri)) { "Deze referentiefoto is al afgewezen. Pas de uitsnede aan of kies een ander beeld." }
    }

    suspend fun register(activity: Activity) {
        if (mutable.value.busy) return
        mutable.update { it.copy(busy = true, stage = "Je apparaat instellen") }
        try { security.register(activity); mutable.update { it.copy(needsRegistration = false) } } catch (e: CancellationException) { throw e } catch (e: Exception) { showError(e) }
        finally { mutable.update { it.copy(busy = false) } }
    }
    suspend fun confirm(activity: Activity) {
        if (mutable.value.busy) return
        val q = mutable.value.quote ?: return
        mutable.update { it.copy(busy = true, stage = "Bevestig op je apparaat", error = null) }
        try {
            val verification = if(q.funding in setOf("credits", "owner-provider")) security.verify(activity, q) else null
            val state = mutable.value
            if (q.referencePhoto != null && state.quotedReference != null) {
                val session = repository.requireSession()
                check(state.session?.userId == session.userId && state.quote == q) { "Je account is gewijzigd. Open je opdracht opnieuw." }
                val reference = state.quotedReference.uri
                val digest = requireNotNull(state.quotedReferenceDigest)
                repository.api.checkSession(session)
                if (!state.paired) checkReference(session, digest, q.referencePhoto.assetId)
                val selection = draftSnapshot(state)
                    .put("referenceSlot", q.referencePhoto.sourceIndex)
                    .put("referenceFromUpload", restoredFullRequest == null)
                fullPrepared?.takeIf { Uri.fromFile(it.primary.file) == reference }?.let {
                    selection.put("preparedMotion", Uri.fromFile(it.motion.file).toString())
                }
                repository.recastRecovery.remember(session.userId, q.id, q.referencePhoto.assetId, selection, reference.toString(), digest)
            }
            mutable.update { it.copy(stage = "Naar RIG sturen") }
            accept(repository.submit(q, verification))
        } catch (e: CancellationException) { throw e } catch (e: Exception) { showError(e) }
        finally { mutable.update { it.copy(busy = false) } }
    }
    private fun accept(job: RigJob) {
        mutable.update { it.copy(job = job, step = 4, error = null, quote = null, quotedReference = null, canRefineReference = false, rejectedReference = null,
            showHistory = false, result = null, fullAvailable = false, draftLookupFailed = false) }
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
                    checkDraftAvailability(current.id)
                }
                if (current.state == "failed") loadRejectedReference(current)
                refreshVideoBalance()
            } catch (e: CancellationException) { throw e } catch (e: Exception) { showError(e) }
        }
    }
    fun open(job: RigJob) = accept(job)
    private suspend fun loadRejectedReference(job: RigJob) {
        val session = repository.requireSession()
        val record = repository.recastRecovery.rejectedJob(session.userId, job) ?: return
        val file = Uri.parse(record.getString("jpeg"))
        val reference = withContext(Dispatchers.IO) {
            val cached = file.path?.let(::File)
            try {
                if (file.scheme != "file" || cached?.isFile != true || sha256(cached) != record.getString("sha256")) null
                else media.inspect(file)
            } catch (e: CancellationException) { throw e } catch (_: Exception) { null }
        }
        currentCoroutineContext().ensureActive()
        repository.api.checkSession(session)
        mutable.update { if (it.job?.id == job.id && it.session?.userId == session.userId)
            it.copy(canRefineReference = true, rejectedReference = reference,
                rejectedReferenceIsUpload = record.getJSONObject("selection").optBoolean("referenceFromUpload")) else it }
    }

    fun refineReference() = work("Je selectie terughalen") {
        val state = mutable.value
        val job = state.job ?: return@work
        val session = repository.requireSession()
        val record = repository.recastRecovery.rejectedJob(session.userId, job)
            ?: error("Je bewaarde selectie is verlopen. Kies je bestanden opnieuw.")
        restoreDraft(recovery = record.getJSONObject("selection"), expectedJob = job.id, fallback = state.rejectedReference)
        if (mutable.value.job == null && mutable.value.session?.userId == session.userId) persistDraft()
    }
    fun retryDraftLookup() = work("Je volledige selectie controleren") {
        val state = mutable.value
        if (state.draftLookupFailed && state.result != null) state.job?.let { checkDraftAvailability(it.id) }
    }

    private suspend fun checkDraftAvailability(jobId: String) {
        val available = try {
            repository.draft(jobId).getBoolean("available")
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (e is RigApiException && e.status == 401) throw e
            null
        }
        currentCoroutineContext().ensureActive()
        mutable.update {
            if (it.job?.id == jobId) it.copy(fullAvailable = available == true, draftLookupFailed = available == null) else it
        }
    }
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
                job == null -> "Je vorige videoaanvraag is geannuleerd. Je kunt de prijs opnieuw bekijken."
                else -> null
            })
        }
        if (job != null && !mutable.value.showHistory) accept(job)
    }
    fun checkStatus() { val job = mutable.value.job; if (job != null) observeJob(job, checkNow = true) else resume() }
    fun continueFull() = work("Je volledige fragment terughalen") {
        val session = repository.requireSession()
        if (mutable.value.session?.userId != session.userId) throw RigSessionReplacedException()
        val job = mutable.value.job ?: error("Open eerst je proefje.")
        val draft = repository.draft(job.id, session)
        check(draft.optBoolean("available")) { "De privébewaring van dit fragment is verlopen. Je proefvideo blijft beschikbaar." }
        val request = RigQuoteRequest.fromJson(draft.getJSONObject("request"))
        check(!draft.optBoolean("cleanup")) { "Dit fragment gebruikt een verwerking die nog niet in Android beschikbaar is. Open het op de website." }
        val assets = draft.getJSONObject("assets")
        val pairAssets = if (request.quality == REFERENCE_PAIR) assets.getJSONArray("sources") else null
        if (pairAssets != null) require(pairAssets.length() == 2)
        val refs = if (pairAssets != null) request.sources else listOf(RigSourceRef(request.imageId, "image"), RigSourceRef(request.videoId, "video"))
        val videoPath = (pairAssets?.getJSONObject(1) ?: assets.getJSONObject("video")).getString("path")
        val match = Regex("^/api/(?:native/)?video-drafts/([a-f0-9-]{36})/assets/([a-f0-9-]{36})$").matchEntire(videoPath) ?: error("Dit bewaarde fragment kon niet worden gecontroleerd.")
        check(match.groupValues[2] == refs[1].id)
        val draftId = match.groupValues[1]
        val sources = refs.mapIndexed { index, ref ->
            if (pairAssets != null) {
                val saved = pairAssets.getJSONObject(index)
                require(saved.getString("id") == ref.id && saved.getString("kind") == ref.kind)
            }
            media.inspect(Uri.fromFile(repository.downloadDraftAsset(draftId, ref.id, ref.kind, session))).also {
                require(it.isVideo == (ref.kind == "video"))
            }
        }
        val (subject, motion) = sources
        val face = request.faceId?.let { media.inspect(Uri.fromFile(repository.downloadDraftAsset(draftId, it, "face", session))) }
        val angles = request.angleIds.map { media.inspect(Uri.fromFile(repository.downloadDraftAsset(draftId, it, "angle", session))) }
        currentCoroutineContext().ensureActive()
        repository.api.checkSession(session)
        restoredFullRequest = request
        mutable.update {
            val supported = it.config?.let { config -> config.enabled && request.quality in config.qualities } == true
            it.copy(subject = subject, motion = motion, face = face, angles = angles, duration = draft.getInt("selectedSeconds"), startMs = 0, frameMs = 0,
                legacyOnlyOptions = face != null || angles.isNotEmpty(), legacyCleanup = false,
                missingLegacyFace = false, missingLegacyAngles = 0,
                sourceAStartMs = 0, sourceASeconds = (subject.durationMs / 1000).toInt().coerceIn(3, 30),
                sourceBSeconds = (motion.durationMs / 1000).toInt().coerceIn(3, 30), subjectCrop = NormalizedCrop.FULL, motionCrop = NormalizedCrop.FULL, prompt = request.prompt, quality = request.quality, keepSound = request.keepSound, trial = false, quote = null, step = if (supported) 3 else 2, result = null, job = null, fullAvailable = false, refiningJobId = null)
        }
        persistDraft()
    }
    suspend fun purchase(activity: Activity, id: String) { try { billing.purchase(activity, id); refreshAccount() } catch (e: CancellationException) { throw e } catch (e: Exception) { showError(e) } }
    fun logout() = work("Afmelden") {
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
            fullPrepared = null
            restoredFullRequest = null
            mutable.value = RigScreenState()
            user?.let { repository.store.write("draft-$it", null); repository.recastRecovery.clear(it) }
            repository.store.write("draft-anonymous", null)
            repository.store.write("draft-login", null)
        }
    }
    fun newVideo() = change {
        poll?.cancel()
        it.forNewVideo()
    }
    private fun work(stage: String, block: suspend () -> Unit) {
        if (running?.isActive == true || mutable.value.busy) return
        running = viewModelScope.launch {
            mutable.update { it.copy(busy = true, stage = stage, progress = null, error = null, priceShortfall = null) }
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
        JSONObject().put("expiresAt", System.currentTimeMillis() + 86400000)
            .put("subject", s.subject?.uri?.toString()).put("motion", s.motion?.uri?.toString())
            .put("legacyPairSelection", s.legacyPairSelection)
            .put("legacyOnlyOptions", s.legacyOnlyOptions).put("cleanup", s.legacyCleanup)
            .put("missingLegacyFace", s.missingLegacyFace).put("missingLegacyAngles", s.missingLegacyAngles)
            .put("sourceAStartMs", s.sourceAStartMs).put("sourceASeconds", s.sourceASeconds).put("sourceBSeconds", s.sourceBSeconds)
            .put("frameMs", s.frameMs).put("startMs", s.startMs).put("duration", s.duration).put("step", s.step.coerceIn(0,3))
            .put("subjectCrop", cropJson(s.subjectCrop)).put("motionCrop", cropJson(s.motionCrop))
            .put("prompt", s.prompt).put("quality", s.quality ?: JSONObject.NULL).put("keepSound", s.keepSound).put("trial", s.trial)
            .put("refiningJobId", s.refiningJobId)
            .apply { if (s.session != null && s.session.userId == activeUser) put("fullRequest", restoredFullRequest?.toJson()) }
            .put("face", s.face?.uri?.toString()).put("angles", JSONArray(s.angles.map { it.uri.toString() }))
    private suspend fun restoreDraft(anonymousKey: String? = null, recovery: JSONObject? = null, expectedJob: String? = null,
        fallback: NativeMediaSource? = null) {
        val user = mutable.value.session?.userId
        val key = if(anonymousKey == "draft-anonymous" && user == null) anonymousKey else user?.let { "draft-$it" } ?: return
        val d = recovery ?: repository.store.read(key) ?: return
        if (recovery == null && d.optLong("expiresAt") <= System.currentTimeMillis()) { repository.store.write(key, null); return }
        suspend fun source(key: String): NativeMediaSource? = d.optString(key).takeIf { it.isNotBlank() && it != "null" }?.let { runCatching { media.inspect(Uri.parse(it)) }.getOrNull() }
        // Older single-reference records always used the first slot.
        val referenceSlot = recovery?.optInt("referenceSlot", 0)
        val original = source("subject")
        val subject = original ?: fallback.takeIf { referenceSlot == 0 }
        val originalMotion = source("motion")
        val motion = originalMotion ?: if (referenceSlot == 1) fallback
            else if (recovery != null) source("preparedMotion") else null
        val face = source("face")
        val angles = d.optJSONArray("angles")?.let { a -> (0 until min(3, a.length())).mapNotNull { n -> runCatching { media.inspect(Uri.parse(a.getString(n))) }.getOrNull() } } ?: emptyList()
        val fullRequest = if (user == null) null else d.optJSONObject("fullRequest")?.let(RigQuoteRequest::fromJson)
        val hasSelection = fullRequest != null || (subject != null && motion != null)
        val existingQuality = if (d.has("quality") && d.isNull("quality")) null else d.optString("quality", PROMPT_EDIT)
        // Two-source planning must not discard legacy references or cleanup.
        // Native cleanup remains explicitly unavailable rather than being omitted.
        val cleanup = d.optBoolean("cleanup") || d.optString("workflowVersion") == "rig-workflow-v2"
        val savedFace = (!d.isNull("face") && d.optString("face").isNotBlank()) ||
            (!d.isNull("faceId") && d.optString("faceId").isNotBlank())
        val missingFace = d.optBoolean("missingLegacyFace") || savedFace && face == null
        val savedAngles = maxOf(d.optJSONArray("angles")?.length() ?: 0, d.optJSONArray("angleIds")?.length() ?: 0)
        val missingAngles = (d.optInt("missingLegacyAngles").coerceIn(0, 3) +
            (savedAngles - angles.size).coerceAtLeast(0)).coerceAtMost(3)
        val legacyOptions = d.optBoolean("legacyOnlyOptions") || cleanup ||
            savedFace || savedAngles > 0 || missingFace || missingAngles > 0
        val keepPreviousModel = legacyOptions || fullRequest != null || recovery != null ||
            d.optString("refiningJobId").takeIf { !d.isNull("refiningJobId") }?.matches(RIG_ID) == true
        val available = mutable.value.config?.takeIf { it.enabled }?.qualities.orEmpty()
        val migrateToPair = !keepPreviousModel && existingQuality != REFERENCE_PAIR && REFERENCE_PAIR in available
        val quality = when {
            keepPreviousModel -> fullRequest?.quality ?: existingQuality
            migrateToPair -> REFERENCE_PAIR
            existingQuality != REFERENCE_PAIR && PROMPT_EDIT in available -> PROMPT_EDIT
            else -> existingQuality
        }
        val wasPair = d.optBoolean("legacyPairSelection")
        val subjectCrop = if (original == null) NormalizedCrop.FULL else cropFrom(d.optJSONArray("subjectCrop"))
        val frameMs = selectedFrame(subject, d.optLong("frameMs"))
        // Prompt Edit used exactly this frame, even when the first file was a video.
        val still = if (migrateToPair && !wasPair && subject?.isVideo == true)
            media.inspect(Uri.fromFile(media.prepareFrame(subject, frameMs, subjectCrop).file)) else null
        val startMs = if (originalMotion == null) 0L else d.optLong("startMs")
        val duration = d.optInt("duration", 5)
        val restoredMotion = motion?.takeUnless { migrateToPair && it.isVideo && it.durationMs < 3_000L }
        var bSeconds = d.optInt("sourceBSeconds", 5)
        var bStart = startMs
        if (migrateToPair && !wasPair && restoredMotion?.isVideo == true) {
            bStart = startMs.coerceIn(0L, restoredMotion.durationMs - 3_000L)
            val remainingSeconds = (restoredMotion.durationMs - bStart) / 1000
            bSeconds = duration.coerceIn(3, minOf(30L, remainingSeconds).toInt())
        }
        currentCoroutineContext().ensureActive()
        if (mutable.value.session?.userId != user || repository.store.session()?.userId != user) return
        if (expectedJob != null && mutable.value.job?.id != expectedJob) return
        restoredFullRequest = fullRequest
        mutable.update {
            val savedStep = d.optInt("step", 1)
            val step = when {
                migrateToPair && (subject == null || restoredMotion == null) -> 1
                migrateToPair && !wasPair && (bStart != startMs || bSeconds != duration) -> minOf(2, savedStep)
                hasSelection -> savedStep
                else -> 0
            }
            val restored = it.copy(step = step, subject = still ?: subject, motion = restoredMotion,
                legacyOnlyOptions = legacyOptions, legacyCleanup = cleanup,
                missingLegacyFace = missingFace, missingLegacyAngles = missingAngles,
                face = face, angles = angles, frameMs = if (still == null) frameMs else 0,
                legacyPairSelection = wasPair && !migrateToPair, sourceAStartMs = d.optLong("sourceAStartMs"), sourceASeconds = d.optInt("sourceASeconds", 5), sourceBSeconds = bSeconds,
                startMs = bStart, duration = if (migrateToPair) duration.coerceIn(3, 30) else duration,
                subjectCrop = if (still == null) subjectCrop else NormalizedCrop.FULL,
                motionCrop = if (originalMotion == null) NormalizedCrop.FULL else cropFrom(d.optJSONArray("motionCrop")),
                prompt = d.optString("prompt"), quality = quality, keepSound = d.optBoolean("keepSound",true), trial = d.optBoolean("trial"),
                refiningJobId = expectedJob ?: d.optString("refiningJobId").takeIf { user != null && RIG_ID.matches(it) })
            if (recovery == null) restored else restored.copy(step = 1, subjectRevision = it.subjectRevision + 1,
                job = null, result = null, quote = null, canRefineReference = false, rejectedReference = null,
                fullAvailable = false, draftLookupFailed = false, startPhotoPreview = null)
        }
        if (migrateToPair) persistDraft()
    }
    private fun cropJson(c: NormalizedCrop) = JSONArray(listOf(c.left,c.top,c.right,c.bottom))
    private fun cropFrom(a: JSONArray?) = runCatching { if(a==null) NormalizedCrop.FULL else NormalizedCrop(a.getDouble(0).toFloat(),a.getDouble(1).toFloat(),a.getDouble(2).toFloat(),a.getDouble(3).toFloat()) }.getOrDefault(NormalizedCrop.FULL)
    override fun onCleared() { testerCredits.clear(); billing.close(); super.onCleared() }
}
