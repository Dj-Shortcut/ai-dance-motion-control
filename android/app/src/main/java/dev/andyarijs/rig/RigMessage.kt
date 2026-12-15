package dev.andyarijs.rig

import android.content.Context
import android.content.res.Configuration
import android.content.res.Resources
import androidx.annotation.ArrayRes
import androidx.annotation.StringRes
import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import dev.andyarijs.rig.data.RigJob
import java.text.NumberFormat
import java.util.Locale
import kotlin.math.abs

/**
 * Runtime messages also arrive from the Worker and can outlive an activity,
 * session or language change. Only translate known public messages. Never show
 * an unknown SDK exception, server response, URL or purchase identifier.
 */
private data class MessageIds(
    val messages: Map<String, Int>,
    val mediaReasons: Map<String, Int>,
    val mediaChecks: Map<String, Int>,
)

private object RigMessageCatalog {
    @Volatile private var cached: MessageIds? = null

    fun ids(context: Context): MessageIds = cached ?: synchronized(this) {
        cached ?: load(context).also { cached = it }
    }

    private fun load(context: Context): MessageIds {
        val configuration = Configuration(context.resources.configuration).apply {
            setLocale(Locale.forLanguageTag("nl"))
        }
        val dutch = context.createConfigurationContext(configuration).resources
        return MessageIds(
            dutch.messageIds(R.array.rig_message_catalog) + dutch.messageIds(R.array.rig_customer_message_catalog) +
                dutch.messageIds(R.array.rig_fixed_flow_message_catalog),
            dutch.messageIds(R.array.rig_media_error_reasons),
            dutch.messageIds(R.array.rig_media_check_labels),
        )
    }

    private fun Resources.messageIds(@ArrayRes arrayId: Int): Map<String, Int> {
        val catalog = obtainTypedArray(arrayId)
        try {
            return buildMap {
                for (i in 0 until catalog.length()) {
                    val id = catalog.getResourceId(i, 0)
                    put(getString(id), id)
                }
            }
        } finally {
            catalog.recycle()
        }
    }
}

private val videoShortfall = Regex("""Deze video kost ([0-9]{1,6}) video(?:'s)?\. Je hebt nog ([0-9]{1,12}) video(?:'s)?\.""")
private val durationRange = Regex("""Kies een fragment van 3 tot ([0-9]{1,3}) seconden\.""")
private val minDimensions = Regex("""Kies een video of uitsnede van minstens ([0-9]{1,5}) × ([0-9]{1,5}) pixels\.""")
private val playFailure = Regex("""(.+?) Koop niet opnieuw als je al hebt betaald\. \[(RIG-PLAY-(?:CONFIG|STATUS|CONNECT|PURCHASES|CONFIRM|PRODUCTS|LOCAL)(?:-STORAGE|-HTTP(?:[1-5][0-9]{2})?(?:-(?:LOGIN|UNAVAILABLE|VERIFY_PENDING|NOT_ADMITTED))?|-PLAY(?:-?[0-9]{1,2})?)?)]""")
private const val retryLater = " Probeer de status later opnieuw."
private val playActions = setOf(R.string.msg_play_config, R.string.msg_play_status, R.string.msg_play_connect,
    R.string.msg_play_purchases, R.string.msg_play_confirm, R.string.msg_play_products, R.string.msg_play_local,
    R.string.msg_play_storage, R.string.msg_play_sign_in)

internal val LocalRigOwnerMessages = staticCompositionLocalOf { false }

// Keep existing owner diagnostics, while old and new customer responses use
// the same bounded, localized public copy. Wire catalog keys stay unchanged.
private fun customerMessageId(@StringRes id: Int): Int = when (id) {
    R.string.msg_balance_readonly, R.string.msg_fal_balance_failed,
    R.string.msg_fal_balance_stale, R.string.msg_fal_balance_offline -> R.string.customer_account_unavailable
    R.string.msg_device_prepare_failed -> R.string.customer_device_prepare_failed
    R.string.msg_server_temporary_links -> R.string.customer_temporary_links_confirm
    R.string.msg_server_confirm_links -> R.string.customer_price_links_confirm
    R.string.msg_server_provider_record_failed -> R.string.customer_request_record_failed
    R.string.msg_server_provider_check -> R.string.customer_request_check
    R.string.msg_server_fal_pending -> R.string.customer_request_pending
    R.string.msg_server_not_sent -> R.string.customer_generation_not_sent
    R.string.msg_provider_input_unavailable -> R.string.customer_input_unavailable
    R.string.msg_provider_owner_billing_locked -> R.string.msg_provider_billing_locked
    R.string.msg_api_provider_video_limit -> R.string.customer_video_limit
    R.string.msg_api_current_price_limit -> R.string.customer_price_limit
    else -> id
}
private fun messageText(context: Context, @StringRes id: Int, owner: Boolean) =
    context.getString(if (owner) id else customerMessageId(id))

@Composable
internal fun rigMessage(value: String, @StringRes fallback: Int = R.string.msg_unknown): String {
    return translateRigMessage(rigResourceContext(), value, fallback, LocalRigOwnerMessages.current)
}

internal fun translateRigMessage(context: Context, value: String, @StringRes fallback: Int = R.string.msg_unknown, owner: Boolean = false): String {
    if (value.isBlank()) return ""
    if (value.length > 500) return context.getString(fallback)
    val catalog = RigMessageCatalog.ids(context)
    val ids = catalog.messages
    ids[value]?.let { return messageText(context, it, owner) }
    // A localized saved failure or a new server response can already match a
    // known public resource. Arbitrary raw server/SDK details remain private.
    ids.values.firstOrNull { value == messageText(context, it, owner) }?.let { return messageText(context, it, owner) }

    videoShortfall.matchEntire(value)?.let { match ->
        return context.getString(R.string.flow_shortfall, videosText(context, match.groupValues[1].toLong()),
            videosText(context, match.groupValues[2].toLong()))
    }
    durationRange.matchEntire(value)?.let { match ->
        return context.getString(R.string.msg_fragment_duration_range, match.groupValues[1].toInt())
    }
    minDimensions.matchEntire(value)?.let { match ->
        return context.getString(R.string.msg_fragment_dimensions, match.groupValues[1].toInt(), match.groupValues[2].toInt())
    }
    playFailure.matchEntire(value)?.let { match ->
        val action = match.groupValues[1]
        val actionId = ids[action.removeSuffix(retryLater)] ?: return context.getString(fallback)
        if (actionId !in playActions) return context.getString(fallback)
        val template = if (action.endsWith(retryLater)) R.string.msg_play_retry_advice else R.string.msg_play_advice
        return context.getString(template, context.getString(actionId), match.groupValues[2])
    }
    val reason = value.substringBefore(" Controlepunten: ").substringBefore(" Beeldtijd: ")
    val reasonId = catalog.mediaReasons[reason] ?: return context.getString(fallback)
    val details = parseMediaDetails(value.removePrefix(reason), catalog.mediaChecks.keys, reasonId == R.string.msg_asset_too_short)
        ?: return context.getString(fallback)
    var message = context.getString(reasonId)
    if (details.checks.isNotEmpty()) {
        val labels = details.checks.joinToString(", ") { context.getString(catalog.mediaChecks.getValue(it)) }
        message = context.getString(R.string.msg_media_checks, message, labels)
    }
    details.timing?.let { timing ->
        val format = NumberFormat.getNumberInstance(context.resources.configuration.locales[0]).apply {
            maximumFractionDigits = 12
        }
        message = context.getString(R.string.msg_media_timing, message, format.format(timing.sample),
            format.format(timing.header), timing.frames)
    }
    return message
}

/** "1 video" / "N video's", in the selected language. */
internal fun videosText(context: Context, count: Long): String =
    if (count == 1L) context.getString(R.string.flow_videos_one) else context.getString(R.string.flow_videos_many, count.toInt())

@Composable
internal fun rigVideos(count: Long): String = videosText(rigResourceContext(), count)

internal data class MediaTiming(val sample: Double, val header: Double, val frames: Int)
internal data class MediaDetails(val checks: List<String>, val timing: MediaTiming?)

// Mirrors the public, bounded diagnostic format in web/assets.mjs. Recognized detail
// values are formatted again with the selected language; raw server text stays private.
private val mediaDetails = Regex("""(?: Controlepunten: ([\p{L} ,]{1,260})\.)?(?: Beeldtijd: ([0-9]{1,2}(?:,[0-9]{1,12})?) s; videoheader: ([0-9]{1,2}(?:,[0-9]{1,12})?) s; ([1-9][0-9]{0,3}) beelden\.)?""")

internal fun parseMediaDetails(value: String, allowedChecks: Set<String>, allowTiming: Boolean): MediaDetails? {
    if (value.isEmpty()) return null
    val (_, labels, sample, header, frames) = mediaDetails.matchEntire(value)?.groupValues ?: return null
    val checks = if (labels.isEmpty()) emptyList() else labels.split(", ")
    if (checks.size > 12 || checks.distinct().size != checks.size || !allowedChecks.containsAll(checks)) return null
    if (sample.isEmpty()) return MediaDetails(checks, null)
    if (!allowTiming) return null
    val timing = MediaTiming(sample.replace(',', '.').toDouble(), header.replace(',', '.').toDouble(), frames.toInt())
    if (timing.frames > 1200 || timing.sample <= 0 || timing.header <= 0 ||
        maxOf(timing.sample, timing.header) > 20 || minOf(timing.sample, timing.header) >= 3 ||
        abs(timing.sample - timing.header) > 0.100001) return null
    return MediaDetails(checks, timing)
}

/** Old jobs can have just an error description. Prefer the stable reason where supplied. */
@Composable
internal fun rigFailure(job: RigJob, @StringRes fallback: Int): String =
    translateJobFailure(rigResourceContext(), job, fallback, LocalRigOwnerMessages.current)

internal fun translateJobFailure(context: Context, job: RigJob, @StringRes fallback: Int, allowOwnerDetails: Boolean = false): String {
    val ownerFunding = job.raw.optString("funding") == "owner-provider"
    val owner = ownerFunding && allowOwnerDetails
    val language = context.resources.configuration.locales[0].language
    val supplied = job.raw.optJSONObject("failureReason")?.optString(language)
    if (owner && !supplied.isNullOrBlank()) return supplied
    val reason = when (job.raw.optString("failureCode")) {
        "provider_subject_not_detected" -> R.string.msg_subject_not_detected
        "generation_capacity" -> R.string.msg_generation_capacity
        "provider_input_unavailable" -> R.string.msg_provider_input_unavailable
        "provider_billing_locked" -> if (owner) R.string.msg_provider_owner_billing_locked else R.string.msg_provider_billing_locked
        else -> if (owner) null else customerFailureIds[job.raw.optString("failureCode")]
    }
    if (reason != null) return messageText(context, reason, owner)
    val ids = RigMessageCatalog.ids(context).messages
    val ownerFinal = job.state == "failed" && ownerFunding && job.raw.opt("finalizationConfirmed") == true
    val refundFinal = job.state == "failed" && !ownerFunding && job.raw.opt("refundConfirmed") == true
    job.raw.optString("error").takeIf(String::isNotBlank)?.let { error ->
        val verified = when (ids[error]) {
            R.string.msg_server_credit_returned -> refundFinal
            R.string.msg_server_not_sent -> ownerFinal
            R.string.customer_generation_not_sent -> ownerFinal || refundFinal
            R.string.msg_server_attempt_limit -> ownerFinal || refundFinal
            else -> true
        }
        return if (verified) translateRigMessage(context, error, fallback, owner) else context.getString(fallback)
    }
    val payload = job.raw.optString("message")
    if (ids[payload] == R.string.msg_server_provider_closed) return context.getString(R.string.msg_server_provider_closed)
    // Generation sends a two-part public message for a settled preparation failure.
    // Only display the settlement sentence when the corresponding flag confirms it.
    val suffix = when {
        ownerFinal -> " Er is geen videogeneratie naar fal verstuurd."
        refundFinal -> " Je tegoed is teruggezet."
        else -> return context.getString(fallback)
    }
    if (!payload.endsWith(suffix)) return context.getString(fallback)
    val prefix = ids[payload.removeSuffix(suffix)] ?: return context.getString(fallback)
    if (prefix != R.string.msg_server_attempt_limit && prefix != R.string.msg_server_price_stale &&
        prefix != R.string.msg_server_prepare_failed && prefix != R.string.msg_server_job_start_failed) return context.getString(fallback)
    val outcome = if (ownerFunding) R.string.msg_server_not_sent else R.string.msg_server_credit_returned
    return messageText(context, prefix, owner) + " " + messageText(context, outcome, owner)
}

// Stable reason codes are the contract; provider-supplied descriptions, URLs,
// account costs and branded older failureReason payloads never render directly
// in a customer or tester result. Preserve the useful reason in all languages.
internal val customerFailureIds = mapOf(
    "provider_image_unreadable" to R.string.customer_image_unreadable,
    "provider_image_too_small" to R.string.customer_image_too_small,
    "provider_image_too_large" to R.string.customer_image_too_large,
    "provider_face_not_detected" to R.string.customer_face_not_detected,
    "provider_file_too_large" to R.string.customer_file_too_large,
    "provider_image_format" to R.string.customer_image_format,
    "provider_video_format" to R.string.customer_video_format,
    "provider_video_too_long" to R.string.customer_video_too_long,
    "provider_video_too_short" to R.string.customer_video_too_short,
    "provider_content_policy" to R.string.customer_content_policy,
    "provider_image_rejected" to R.string.customer_image_rejected,
    "provider_video_rejected" to R.string.customer_video_rejected,
    "provider_prompt_rejected" to R.string.customer_prompt_rejected,
    "provider_input_rejected" to R.string.customer_input_rejected,
    "provider_timeout" to R.string.customer_timeout,
    "provider_unavailable" to R.string.customer_unavailable,
    "provider_cancelled" to R.string.customer_cancelled,
    "provider_no_media" to R.string.customer_no_media,
    "output_duration_mismatch" to R.string.customer_duration_mismatch,
    "output_invalid" to R.string.customer_output_invalid,
    "provider_failed" to R.string.customer_failed,
    "preparation_failed" to R.string.customer_preparation_failed,
)
