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

// Fixed-price products. Keep in sync with web/fixed-products.mjs and
// web/frontend/multiuser/app.js. Customers count whole videos, never euros.
internal const val PHOTO_STANDARD = "photo-standard"
internal const val PHOTO_PRO = "photo-pro"
internal const val VIDEO_SWAP = "video-swap"
internal const val FIXED_MIN_SECONDS = 3
internal const val VIDEO_UNIT_CENTS = 250L
internal const val SWAP_MIN_SIDE = 720
internal const val SWAP_MIN_FPS = 23.0
internal const val SWAP_MAX_FPS = 60.0
// Photo products receive the web's fixed motion instruction; the swap uses
// one fixed server-side instruction and must be sent without a prompt.
internal const val PHOTO_PROMPT = "Laat de persoon op mijn foto de bewegingen uit de video natuurlijk nadoen. Behoud het uiterlijk van mijn foto."

data class RigFixedProduct(val priceCents: Long, val maxSeconds: Int) {
    val videos: Int get() = (priceCents / VIDEO_UNIT_CENTS).toInt()
}

internal val FIXED_PRODUCTS = mapOf(
    PHOTO_STANDARD to RigFixedProduct(250, 9),
    PHOTO_PRO to RigFixedProduct(500, 10),
    VIDEO_SWAP to RigFixedProduct(500, 10),
)

internal fun isFixedQuality(quality: String?) = quality in FIXED_PRODUCTS
internal fun fixedProduct(quality: String): RigFixedProduct = requireNotNull(FIXED_PRODUCTS[quality]) { "Deze video is nu niet beschikbaar." }
/** Whole videos in a credit balance: floor(balanceCents / 250). */
internal fun videoCount(cents: Long): Long = if (cents > 0) cents / VIDEO_UNIT_CENTS else 0

data class RigVideoConfig(val enabled: Boolean, val funding: String, val qualities: List<String>, val raw: JSONObject) {
    fun offers(quality: String): Boolean = enabled && quality in qualities
    val photoOffered: Boolean get() = offers(PHOTO_STANDARD) || offers(PHOTO_PRO)
    /** A server with only older qualities opens no new video in the customer flow. */
    val canStartNewProject: Boolean get() = photoOffered || offers(VIDEO_SWAP)

    companion object {
        fun fromJson(value: JSONObject): RigVideoConfig = RigVideoConfig(
            value.optBoolean("enabled"), value.optString("funding", "credits"),
            value.optJSONArray("qualities").strings().filter { it in FIXED_PRODUCTS }, value,
        )
    }
}

/** The request the web sends for a fixed product (generation-ui.js). */
data class RigQuoteRequest(
    val imageId: String,
    val videoId: String,
    val quality: String,
    val keepSound: Boolean = true,
    /** Swap only: a close-up of the face in [imageId], sent as Kling's frontal identity image. */
    val faceId: String? = null,
) {
    val swap: Boolean get() = quality == VIDEO_SWAP
    val prompt: String get() = if (swap) "" else PHOTO_PROMPT

    fun toJson(): JSONObject {
        require(RIG_ID.matches(imageId) && RIG_ID.matches(videoId) && imageId != videoId)
        require(isFixedQuality(quality))
        require(faceId == null || swap && RIG_ID.matches(faceId) && faceId != imageId && faceId != videoId)
        return JSONObject().put("imageId", imageId).put("videoId", videoId)
            .put("faceId", faceId ?: JSONObject.NULL).put("angleIds", JSONArray())
            .put("quality", quality).put("keepSound", keepSound).put("prompt", prompt)
            .apply { if (swap) put("transferPolicy", TEMPORARY_TRANSFER) else put("steadyCamera", false) }
    }
}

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
    val quality: String,
    val raw: JSONObject,
) {
    val providerEstimateUsdMicros: Long? get() = if (funding == "owner-provider") raw.safeInteger("providerEstimateUsdMicros") else null
    /** Whole videos this quote costs; null for the owner's own provider account. */
    val videos: Long? get() = priceCents?.let(::videoCount)
    fun confirmationPayload(): JSONObject = JSONObject().put("quoteId", id).put("idempotencyKey", idempotencyKey)
        .apply { if (transferPolicy == TEMPORARY_TRANSFER) put("transferConsent", TEMPORARY_TRANSFER) }

    companion object {
        fun fromJson(value: JSONObject, request: RigQuoteRequest, configuredFunding: String = "credits"): RigQuote {
            val id = value.getString("id")
            val approval = value.getString("approvalToken")
            val intent = value.getString("idempotencyKey")
            val duration = value.getDouble("durationSeconds")
            val product = fixedProduct(request.quality)
            require(configuredFunding in setOf("credits", "owner-provider", "sponsored"))
            val funding = value.optString("funding", configuredFunding)
            require(funding == configuredFunding)
            require(RIG_ID.matches(id) && RIG_ID.matches(intent) && Regex("^[A-Za-z0-9_-]{43}$").matches(approval))
            require(duration.isFinite() && duration > 0 && duration <= product.maxSeconds + 0.5) { "Je video kon niet worden klaargezet. Probeer opnieuw." }
            require(!value.has("quality") || value.getString("quality") == request.quality) { "Je video kon niet worden klaargezet. Probeer opnieuw." }
            require(if (request.swap) value.optString("transferPolicy") == TEMPORARY_TRANSFER else !value.has("transferPolicy")) {
                "De bestandsoverdracht kon niet worden bevestigd. Probeer opnieuw."
            }
            // A cleanup workflow needs client processing; never treat it as a one-call request.
            require(value.optString("workflowVersion") != "rig-workflow-v2")
            val ownProvider = funding == "owner-provider"
            val cents = if (ownProvider) null else value.safeInteger("priceCents")
            require(if (ownProvider) !value.has("priceCents") && !value.has("currency") && value.optString("providerCurrency") == "USD" && value.safeInteger("providerEstimateUsdMicros") > 0 else cents != null && cents > 0 && value.getString("currency") == "EUR")
            return RigQuote(id, cents, if (ownProvider) null else "EUR", funding, approval, intent, duration,
                if (value.has("expiresAt")) value.safeInteger("expiresAt") else null,
                if (request.swap) TEMPORARY_TRANSFER else null, request.quality, value)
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

class RigApiException(val status: Int, val code: String?, message: String, val generationStarted: Boolean? = null) : Exception(message) {
    val capacityRefusedBeforeStart: Boolean get() = status == 409 && code == "generation_capacity" && generationStarted == false
}
