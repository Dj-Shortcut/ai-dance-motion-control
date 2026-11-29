package dev.andyarijs.rig.data

import org.json.JSONObject

/** Local picker selections only. The sealed JPEG already has the app's normal cache lifetime. */
internal class RecastRecovery(private val store: RigStore, private val now: () -> Long = System::currentTimeMillis) {
    fun remember(user: String, quote: String, imageId: String, selection: JSONObject, jpeg: String, digest: String) {
        require(digest.matches(Regex("[a-f0-9]{64}")))
        edit(user) { rows ->
            if (!rows.has(quote)) rows.put(quote, JSONObject().put("selection", selection)
                .put("jpeg", jpeg).put("sha256", digest).put("imageId", imageId).put("expires", now() + 86_400_000L))
        }
    }

    private fun photoRejected(row: JSONObject, job: RigJob): Boolean {
        if (job.state != "failed") return false
        val reason = job.raw.optString("failureCode")
        return reason == "provider_subject_not_detected" ||
            (reason == "provider_image_rejected" && row.getJSONObject("selection").optString("quality") == REFERENCE_PAIR)
    }

    fun record(user: String, quote: String, job: RigJob) = edit(user) { rows ->
        val row = rows.optJSONObject(quote) ?: return@edit
        if (row.has("job") && row.getString("job") != job.id) return@edit
        row.put("job", job.id)
        if (photoRejected(row, job)) {
            row.put("rejected", true)
        } else if (job.terminal) rows.remove(quote)
        Unit
    }

    fun rejectedJob(user: String, job: RigJob): JSONObject? = edit(user) { rows ->
        if (!job.terminal) return@edit null
        val row = rows.keys().asSequence().map(rows::getJSONObject).firstOrNull { it.optString("job") == job.id }
        row?.takeIf { photoRejected(it, job) }?.put("rejected", true)
    }

    fun rejects(user: String, jobId: String, digest: String? = null, imageId: String? = null, cachedUri: String? = null): Boolean = edit(user) { rows ->
        rows.keys().asSequence().map(rows::getJSONObject).any { it.optString("job") == jobId && it.optBoolean("rejected") &&
            it.getJSONObject("selection").optString("quality") != REFERENCE_PAIR &&
            (it.getString("sha256") == digest || it.getString("imageId") == imageId || it.getString("jpeg") == cachedUri) }
    }

    fun clear(user: String) = synchronized(store.transactionLock) { store.write("recast-recovery-$user", null) }

    private fun <T> edit(user: String, action: (JSONObject) -> T): T = synchronized(store.transactionLock) {
        val key = "recast-recovery-$user"
        val rows = store.read(key) ?: JSONObject()
        val before = rows.toString()
        val cutoff = now()
        rows.keys().asSequence().toList().filter { rows.getJSONObject(it).getLong("expires") <= cutoff }.forEach(rows::remove)
        val result = action(rows)
        if (rows.toString() != before) store.write(key, rows.takeIf { it.length() > 0 })
        result
    }
}
