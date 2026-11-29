package dev.andyarijs.rig

import android.content.Context
import android.content.res.Configuration
import android.content.res.Resources
import androidx.annotation.ArrayRes
import androidx.annotation.StringRes
import androidx.compose.runtime.Composable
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
            dutch.messageIds(R.array.rig_message_catalog),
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

private val durationRange = Regex("""Kies een fragment van 3 tot ([0-9]{1,3}) seconden\.""")
private val minDimensions = Regex("""Kies een video of uitsnede van minstens ([0-9]{1,5}) × ([0-9]{1,5}) pixels\.""")
private val playFailure = Regex("""(.+?) Koop niet opnieuw als je al hebt betaald\. \[(RIG-PLAY-(?:CONFIG|STATUS|CONNECT|PURCHASES|CONFIRM|PRODUCTS|LOCAL)(?:-STORAGE|-HTTP(?:[1-5][0-9]{2})?(?:-(?:LOGIN|UNAVAILABLE|VERIFY_PENDING|NOT_ADMITTED))?|-PLAY(?:-?[0-9]{1,2})?)?)]""")
private const val retryLater = " Probeer de status later opnieuw."
private val playActions = setOf(R.string.msg_play_config, R.string.msg_play_status, R.string.msg_play_connect,
    R.string.msg_play_purchases, R.string.msg_play_confirm, R.string.msg_play_products, R.string.msg_play_local,
    R.string.msg_play_storage, R.string.msg_play_sign_in)

@Composable
internal fun rigMessage(value: String, @StringRes fallback: Int = R.string.msg_unknown): String {
    return translateRigMessage(rigResourceContext(), value, fallback)
}

internal fun translateRigMessage(context: Context, value: String, @StringRes fallback: Int = R.string.msg_unknown): String {
    if (value.isBlank()) return ""
    if (value.length > 500) return context.getString(fallback)
    val catalog = RigMessageCatalog.ids(context)
    val ids = catalog.messages
    ids[value]?.let { return context.getString(it) }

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
    translateJobFailure(rigResourceContext(), job, fallback)

internal fun translateJobFailure(context: Context, job: RigJob, @StringRes fallback: Int): String {
    val language = context.resources.configuration.locales[0].language
    val supplied = job.raw.optJSONObject("failureReason")?.optString(language)
    if (!supplied.isNullOrBlank()) return supplied
    val owner = job.raw.optString("funding") == "owner-provider"
    val reason = when (job.raw.optString("failureCode")) {
        "provider_subject_not_detected" -> R.string.msg_subject_not_detected
        "generation_capacity" -> R.string.msg_generation_capacity
        "provider_input_unavailable" -> R.string.msg_provider_input_unavailable
        "provider_billing_locked" -> if (owner) R.string.msg_provider_owner_billing_locked else R.string.msg_provider_billing_locked
        else -> null
    }
    if (reason != null) return context.getString(reason)
    val ids = RigMessageCatalog.ids(context).messages
    val ownerFinal = job.state == "failed" && owner && job.raw.opt("finalizationConfirmed") == true
    val refundFinal = job.state == "failed" && !owner && job.raw.opt("refundConfirmed") == true
    job.raw.optString("error").takeIf(String::isNotBlank)?.let { error ->
        val verified = when (ids[error]) {
            R.string.msg_server_credit_returned -> refundFinal
            R.string.msg_server_not_sent -> ownerFinal
            R.string.msg_server_attempt_limit -> ownerFinal || refundFinal
            else -> true
        }
        return if (verified) translateRigMessage(context, error, fallback) else context.getString(fallback)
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
    val outcome = if (owner) R.string.msg_server_not_sent else R.string.msg_server_credit_returned
    return context.getString(prefix) + " " + context.getString(outcome)
}
