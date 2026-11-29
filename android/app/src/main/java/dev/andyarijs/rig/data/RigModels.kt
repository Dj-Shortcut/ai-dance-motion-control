package dev.andyarijs.rig.data

import org.json.JSONArray
import org.json.JSONObject

internal val RIG_ID = Regex("^[A-Za-z0-9_-]{1,100}$")
internal val RIG_USER = Regex("^u-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
internal val RIG_NATIVE_TOKEN = Regex("^rig_native_[A-Za-z0-9_-]{43}$")
internal const val TEMPORARY_TRANSFER = "fal-temporary-links-v1"

data class NativeAuthSession(val accessToken: String, val expiresAt: Long, val userId: String)

data class RigStartPhotoOffer(val canCreate: Boolean = false, val canEdit: Boolean = false)

data class RigSession(
    val userId: String,
    val balanceCents: Long,
    val frozen: Boolean,
    val funding: String,
    val currency: String,
    val raw: JSONObject,
) {
    companion object {
        fun fromJson(value: JSONObject): RigSession {
            val user = value.getString("userId")
            require(RIG_USER.matches(user) && value.getString("currency") == "EUR" && value.getString("mode") == "live")
            val balance = value.safeInteger("balanceCents")
            require(balance >= 0 && balance <= 9_007_199_254_740_991L)
            return RigSession(user, balance, value.optBoolean("frozen"), value.optString("funding", "credits"), "EUR", value)
        }
    }
}

internal const val PROMPT_EDIT = "prompt-edit"
internal const val REFERENCE_PAIR = "reference-pair"

data class RigSourceRef(val id: String, val kind: String) {
    init { require(RIG_ID.matches(id) && kind in setOf("image", "video")) }
    fun toJson() = JSONObject().put("id", id).put("kind", kind)
}

internal fun maxClipSeconds(quality: String?) = if (quality in setOf("pro", PROMPT_EDIT, REFERENCE_PAIR)) 30 else 15

data class RigVideoConfig(val enabled: Boolean, val funding: String, val qualities: List<String>, val raw: JSONObject) {
    val videoEditQuality: String? get() = when {
        !enabled -> null
        "human-recast" in qualities -> "human-recast"
        "edit-standard" in qualities -> "edit-standard"
        else -> null
    }

    companion object {
        fun fromJson(value: JSONObject): RigVideoConfig = RigVideoConfig(
            value.optBoolean("enabled"), value.optString("funding", "credits"),
            value.optJSONArray("qualities").strings().filter { it in setOf("standard", "pro", "edit-standard", "human-recast", PROMPT_EDIT, REFERENCE_PAIR) }, value,
        )
    }
}

data class RigQuoteRequest(
    val imageId: String,
    val videoId: String,
    val quality: String = "pro",
    val prompt: String,
    val keepSound: Boolean = true,
    val steadyCamera: Boolean = false,
    val faceId: String? = null,
    val angleIds: List<String> = emptyList(),
    val sources: List<RigSourceRef> = emptyList(),
    val durationSeconds: Int? = null,
) {
    fun toJson(): JSONObject {
        if (quality == REFERENCE_PAIR) {
            require(sources.size == 2 && sources[0].id != sources[1].id && durationSeconds != null && durationSeconds in 3..30)
            require(prompt.trim().length in 1..1900)
            return JSONObject().put("quality", REFERENCE_PAIR).put("sources", JSONArray(sources.map { it.toJson() }))
                .put("prompt", prompt.trim()).put("durationSeconds", durationSeconds).put("transferPolicy", TEMPORARY_TRANSFER)
        }
        require(RIG_ID.matches(imageId) && RIG_ID.matches(videoId))
        require(faceId == null || RIG_ID.matches(faceId))
        require(angleIds.size <= 3 && angleIds.all(RIG_ID::matches) && (angleIds.isEmpty() || faceId != null))
        require(prompt.trim().length in 1..1900)
        require(quality in setOf("standard", "pro", "edit-standard", "human-recast", PROMPT_EDIT))
        require(quality != "edit-standard" || angleIds.size <= 2)
        val edit = quality in setOf("edit-standard", "human-recast", PROMPT_EDIT)
        require(quality != PROMPT_EDIT || (faceId == null && angleIds.isEmpty()))
        require(!edit || !steadyCamera)
        require(quality != "human-recast" || (keepSound && faceId == null && angleIds.isEmpty()))
        return JSONObject().put("imageId", imageId).put("videoId", videoId)
            .apply {
                if (quality != PROMPT_EDIT) put("faceId", faceId ?: JSONObject.NULL).put("angleIds", JSONArray(angleIds))
            }
            .put("quality", quality).put("prompt", prompt.trim()).put("keepSound", keepSound)
            .apply {
                if (edit) put("transferPolicy", TEMPORARY_TRANSFER)
                if (!edit || quality == PROMPT_EDIT) put("steadyCamera", steadyCamera)
            }
    }

    fun fullDraft(quoteId: String, fullVideoId: String, selectedSeconds: Int, startMs: Long): JSONObject =
        toJson().apply {
            remove("videoId")
            put("quoteId", quoteId)
            put("fullVideoId", fullVideoId)
            put("selectedSeconds", selectedSeconds)
            put("originalStartSeconds", startMs / 1000.0)
            put("cleanup", false)
        }

    companion object {
        fun pair(sources: List<RigSourceRef>, prompt: String, seconds: Int) =
            RigQuoteRequest("", "", REFERENCE_PAIR, prompt, sources = sources, durationSeconds = seconds)

        fun fromJson(value: JSONObject): RigQuoteRequest {
            if (value.optString("quality") == REFERENCE_PAIR) {
                require(value.getString("transferPolicy") == TEMPORARY_TRANSFER)
                val sources = value.getJSONArray("sources")
                require(sources.length() == 2)
                return pair((0..1).map {
                    val source = sources.getJSONObject(it)
                    RigSourceRef(source.getString("id"), source.getString("kind"))
                }, value.getString("prompt"), value.getInt("durationSeconds")).also { it.toJson() }
            }
            return RigQuoteRequest(
                imageId = value.getString("imageId"),
                videoId = value.getString("videoId"),
                quality = value.getString("quality"),
                prompt = value.getString("prompt"),
                keepSound = value.getBoolean("keepSound"),
                steadyCamera = value.optBoolean("steadyCamera"),
                faceId = if (value.isNull("faceId")) null else value.getString("faceId"),
                angleIds = value.optJSONArray("angleIds").strings(),
            )
        }
    }
}

data class RigModelSelection(val label: String, val reason: String) {
    companion object {
        private val reasons = setOf("specialist-motion", "scene-replacement", "comparative-quality", "price-among-suitable", "compatible-inputs")
        fun fromJson(value: JSONObject): RigModelSelection {
            val label = value.opt("modelLabel") as? String
            val reason = value.opt("selectionReason") as? String
            check(label != null && Regex("[A-Za-z0-9][A-Za-z0-9 .()/_+\\-]{0,79}").matches(label) &&
                !Regex("\\bfal\\b", RegexOption.IGNORE_CASE).containsMatchIn(label) && reason in reasons) {
                "De modelkeuze kon niet worden gecontroleerd. Vraag de prijs opnieuw op."
            }
            return RigModelSelection(label, requireNotNull(reason))
        }
    }
}

data class RigReferencePhoto(val assetId: String, val sourceIndex: Int)

data class RigQuote(
    val id: String,
    val priceCents: Long?,
    val currency: String?,
    val funding: String,
    val approvalToken: String,
    val idempotencyKey: String,
    val durationSeconds: Double,
    val expiresAt: Long?,
    val transferPolicy: String?,
    val raw: JSONObject,
    val referencePhoto: RigReferencePhoto? = null,
    val modelSelection: RigModelSelection? = null,
) {
    val providerEstimateUsdMicros: Long? get() = if (funding == "owner-provider") raw.safeInteger("providerEstimateUsdMicros") else null
    fun confirmationPayload(): JSONObject = JSONObject().put("quoteId", id).put("idempotencyKey", idempotencyKey)
        .apply { if (transferPolicy == TEMPORARY_TRANSFER) put("transferConsent", TEMPORARY_TRANSFER) }

    companion object {
        fun fromJson(value: JSONObject, request: RigQuoteRequest, configuredFunding: String = "credits"): RigQuote {
            val id = value.getString("id")
            val approval = value.getString("approvalToken")
            val intent = value.getString("idempotencyKey")
            val duration = value.getDouble("durationSeconds")
            val edit = request.quality in setOf("edit-standard", "human-recast", PROMPT_EDIT, REFERENCE_PAIR)
            require(configuredFunding in setOf("credits", "owner-provider", "sponsored"))
            val funding = value.optString("funding", configuredFunding)
            require(funding == configuredFunding)
            require(RIG_ID.matches(id) && RIG_ID.matches(intent) && Regex("^[A-Za-z0-9_-]{43}$").matches(approval))
            require(duration.isFinite() && duration >= 3 && duration <= if (request.quality in setOf("edit-standard", "human-recast")) 15 else 30)
            require(request.quality != "human-recast" || duration >= 5)
            require(value.getInt("billedSeconds") == kotlin.math.ceil(duration).toInt())
            require(request.quality != REFERENCE_PAIR || duration == request.durationSeconds?.toDouble())
            require(if (request.quality in setOf(PROMPT_EDIT, REFERENCE_PAIR)) value.optString("quality") == request.quality else !value.has("quality") || value.getString("quality") == request.quality)
            require(!edit || value.optString("transferPolicy") == TEMPORARY_TRANSFER)
            require(edit || !value.has("transferPolicy"))
            require(request.quality != "human-recast" || value.optString("outputResolution") == "1080P")
            // Direct Recast is a normal generation. A cleanup workflow also
            // needs client processing; never treat that as a one-call request.
            require(value.optString("workflowVersion") != "rig-workflow-v2")
            val ownProvider = funding == "owner-provider"
            val cents = if (ownProvider) null else value.safeInteger("priceCents")
            require(if (ownProvider) !value.has("priceCents") && !value.has("currency") && value.optString("providerCurrency") == "USD" && value.safeInteger("providerEstimateUsdMicros") > 0 else cents != null && cents > 0 && value.getString("currency") == "EUR")
            // A photo-specific failure is attributable only if the request identifies one photo.
            val referencePhoto = when (request.quality) {
                "human-recast" -> RigReferencePhoto(request.imageId, 0)
                REFERENCE_PAIR -> request.sources.withIndex().singleOrNull { it.value.kind == "image" }
                    ?.let { RigReferencePhoto(it.value.id, it.index) }
                else -> null
            }
            return RigQuote(id, cents, if (ownProvider) null else "EUR", funding, approval, intent, duration,
                if (value.has("expiresAt")) value.safeInteger("expiresAt") else null,
                if (edit) TEMPORARY_TRANSFER else null, value, referencePhoto,
                if (request.quality == REFERENCE_PAIR) RigModelSelection.fromJson(value) else null)
        }
    }
}

data class RigJob(val id: String, val state: String, val videoPath: String?, val raw: JSONObject) {
    val completed: Boolean get() = state == "completed"
    val terminal: Boolean get() = completed || state == "canceled" || state == "failed" && (raw.opt("refundConfirmed") == true || raw.opt("finalizationConfirmed") == true)
    companion object {
        fun fromJson(value: JSONObject): RigJob {
            val id = value.getString("id")
            require(RIG_ID.matches(id))
            val suppliedPath = value.optString("videoPath").takeIf { it.isNotEmpty() }
            val path = suppliedPath ?: if (value.optString("state") == "completed") "/api/generations/$id/video" else null
            require(path == null || path == "/api/generations/$id/video" || path == "/api/native/generations/$id/video")
            return RigJob(id, value.getString("state"), path, value)
        }
    }
}

data class PendingGeneration(val userId: String, val quoteId: String, val idempotencyKey: String, val jobId: String? = null) {
    fun toJson() = JSONObject().put("userId", userId).put("quoteId", quoteId).put("idempotencyKey", idempotencyKey).put("jobId", jobId ?: JSONObject.NULL)
    companion object {
        fun fromJson(value: JSONObject): PendingGeneration {
            val result = PendingGeneration(value.getString("userId"), value.getString("quoteId"), value.getString("idempotencyKey"), value.optString("jobId").takeIf { it != "null" && it.isNotEmpty() })
            require(RIG_USER.matches(result.userId) && RIG_ID.matches(result.quoteId) && RIG_ID.matches(result.idempotencyKey) && (result.jobId == null || RIG_ID.matches(result.jobId)))
            return result
        }
    }
}

internal fun JSONArray?.strings(): List<String> = if (this == null) emptyList() else (0 until length()).map { getString(it) }

internal fun JSONObject.safeInteger(name: String): Long {
    val value = get(name)
    require(value is Number && value.toDouble().isFinite() && value.toDouble() == value.toLong().toDouble() && value.toDouble() in -9_007_199_254_740_991.0..9_007_199_254_740_991.0)
    return value.toLong()
}

data class RigPriceShortfall(val priceCents: Long, val durationSeconds: Int)

class RigApiException(val status: Int, val code: String?, message: String, val generationStarted: Boolean? = null,
    val shortfall: RigPriceShortfall? = null) : Exception(message) {
    val capacityRefusedBeforeStart: Boolean get() = status == 409 && code == "generation_capacity" && generationStarted == false
}
