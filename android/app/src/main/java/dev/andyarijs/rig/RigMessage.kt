package dev.andyarijs.rig

import android.content.Context
import android.content.res.Configuration
import androidx.annotation.StringRes
import androidx.compose.runtime.Composable
import dev.andyarijs.rig.data.RigJob
import java.util.Locale

/**
 * Runtime messages also arrive from the Worker and can outlive an activity,
 * session or language change. Only translate known public messages. Never show
 * an unknown SDK exception, server response, URL or purchase identifier.
 */
private object RigMessageCatalog {
    @Volatile private var cached: Map<String, Int>? = null

    fun ids(context: Context): Map<String, Int> = cached ?: synchronized(this) {
        cached ?: load(context).also { cached = it }
    }

    private fun load(context: Context): Map<String, Int> {
        val configuration = Configuration(context.resources.configuration).apply {
            setLocale(Locale.forLanguageTag("nl"))
        }
        val dutch = context.createConfigurationContext(configuration).resources
        val catalog = dutch.obtainTypedArray(R.array.rig_message_catalog)
        try {
            return buildMap {
                for (i in 0 until catalog.length()) {
                    val id = catalog.getResourceId(i, 0)
                    put(dutch.getString(id), id)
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

@Composable
internal fun rigMessage(value: String, @StringRes fallback: Int = R.string.msg_unknown): String {
    val context = rigResourceContext()
    if (value.isBlank()) return ""
    val ids = RigMessageCatalog.ids(context)
    if (value.length > 500) return context.getString(fallback)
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
        val template = if (action.endsWith(retryLater)) R.string.msg_play_retry_advice else R.string.msg_play_advice
        return context.getString(template, context.getString(actionId), match.groupValues[2])
    }
    return context.getString(fallback)
}

/** Old jobs can have just an error description. Prefer the stable reason where supplied. */
@Composable
internal fun rigFailure(job: RigJob, @StringRes fallback: Int): String =
    when (job.raw.optString("failureCode")) {
        "provider_subject_not_detected" -> rigString(R.string.msg_subject_not_detected)
        "provider_input_unavailable" -> rigString(R.string.msg_provider_input_unavailable)
        "provider_billing_locked" -> rigString(if (job.raw.optString("funding") == "owner-provider")
            R.string.msg_provider_owner_billing_locked else R.string.msg_provider_billing_locked)
        else -> job.raw.optString("error").takeIf(String::isNotBlank)?.let { rigMessage(it, fallback) }
            ?: rigString(fallback)
    }
