package dev.andyarijs.rig.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

/** A ready-made clip of one person. The customer only adds a photo. */
data class RigFilter(
    val id: String, val names: Map<String, String>, val seconds: Int,
    /** An animal or object in the clip only stays with 'In de video'. */
    val bestInVideo: Boolean,
    val video: String, val poster: String, val bytes: Long, val sha256: String,
    /** Who filmed the clip, and its page on Pexels. Always shown with the clip. */
    val maker: String, val source: String,
) {
    fun name(language: String): String = names[language] ?: names.getValue("en")

    fun toJson(): JSONObject = JSONObject().put("id", id).put("name", JSONObject(names)).put("seconds", seconds)
        .put("mode", if (bestInVideo) "video" else "any").put("video", video).put("poster", poster)
        .put("bytes", bytes).put("sha256", sha256).put("maker", maker).put("source", source)

    companion object {
        private val ID = Regex("^[a-z0-9]{1,24}$")
        private val VIDEO = Regex("^clips/[a-z0-9]{1,24}-[a-f0-9]{12}\\.mp4$")
        private val POSTER = Regex("^posters/[a-z0-9]{1,24}-[a-f0-9]{12}\\.jpg$")
        private val DIGEST = Regex("^[a-f0-9]{64}$")
        private val SOURCE = Regex("^https://www\\.pexels\\.com/video/[a-z0-9-]{1,160}/$")
        internal const val MAX_CLIP_BYTES = 16L * 1024 * 1024

        /** Null for an entry this version cannot show safely; the rest of the list stays usable. */
        fun from(json: JSONObject?): RigFilter? {
            if (json == null) return null
            val names = json.optJSONObject("name") ?: return null
            val filter = RigFilter(
                json.optString("id"), listOf("nl", "en", "fr").associateWith { names.optString(it).trim() }.filterValues { it.length in 1..40 },
                json.optInt("seconds"), json.optString("mode") == "video", json.optString("video"), json.optString("poster"),
                json.optLong("bytes"), json.optString("sha256"), json.optString("maker").trim(), json.optString("source"),
            )
            return filter.takeIf {
                ID.matches(it.id) && "en" in it.names && it.seconds in FIXED_MIN_SECONDS..30 && VIDEO.matches(it.video) &&
                    POSTER.matches(it.poster) && it.bytes in 1..MAX_CLIP_BYTES && DIGEST.matches(it.sha256) &&
                    it.maker.length in 1..60 && SOURCE.matches(it.source)
            }
        }

        fun list(json: JSONObject): List<RigFilter> {
            val entries = json.optJSONArray("filters") ?: JSONArray()
            return (0 until entries.length()).mapNotNull { from(entries.optJSONObject(it)) }.distinctBy { it.id }
        }
    }
}

/** Public, static clips on their own host. No session, photo or account detail is ever sent there. */
class RigFilters internal constructor(cacheDirectory: File, private val client: OkHttpClient = publicClient(), private val base: String = BASE) {
    private val directory = File(cacheDirectory, "rig-filters")

    companion object {
        const val BASE = "https://rig-filters.shortcut-computerguy.workers.dev"
        private const val MAX_LIST_BYTES = 256L * 1024
        private const val MAX_POSTER_BYTES = 1024L * 1024
        private fun publicClient() = OkHttpClient.Builder().connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS).callTimeout(90, TimeUnit.SECONDS)
            .followRedirects(false).followSslRedirects(false).build()
    }

    /** The newest list; without a connection the last list this phone has seen. */
    suspend fun list(): List<RigFilter> = withContext(Dispatchers.IO) {
        val saved = File(directory, "filters.json")
        try { fetch("filters.json", saved, MAX_LIST_BYTES) { RigFilter.list(JSONObject(it.readText())).isNotEmpty() } }
        catch (error: IOException) { if (!saved.isFile) throw error }
        RigFilter.list(JSONObject(saved.readText()))
    }

    suspend fun poster(filter: RigFilter): File = withContext(Dispatchers.IO) {
        File(directory, filter.poster.substringAfter('/')).also { if (!it.isFile) fetch(filter.poster, it, MAX_POSTER_BYTES) { true } }
    }

    /** The exact clip from the list: size and checksum must match before it is played or used. */
    suspend fun clip(filter: RigFilter): File = withContext(Dispatchers.IO) {
        File(directory, filter.video.substringAfter('/')).also { file ->
            if (!file.isFile) fetch(filter.video, file, filter.bytes) { it.length() == filter.bytes && digest(it) == filter.sha256 }
        }
    }

    private fun fetch(path: String, destination: File, maxBytes: Long, valid: (File) -> Boolean) {
        if (!directory.isDirectory && !directory.mkdirs() && !directory.isDirectory) throw IOException("No room for filters")
        val temp = File.createTempFile("filter-", ".part", directory)
        try {
            client.newCall(Request.Builder().url("$base/$path").build()).execute().use { response ->
                if (response.code != 200) throw IOException("Filter host answered ${response.code}")
                val body = response.body ?: throw IOException("Empty filter response")
                var total = 0L
                temp.outputStream().use { output -> body.byteStream().use { input ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        total += count
                        if (total > maxBytes) throw IOException("Filter file is too large")
                        output.write(buffer, 0, count)
                    }
                } }
            }
            val accepted = try { valid(temp) } catch (error: org.json.JSONException) { throw IOException("Unreadable filter list", error) }
            if (!accepted) throw IOException("Filter file does not match")
            if (!temp.renameTo(destination)) throw IOException("Filter file could not be saved")
        } finally { temp.delete() }
    }

    private fun digest(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) { val count = input.read(buffer); if (count < 0) break; digest.update(buffer, 0, count) }
        }
        return digest.digest().joinToString("") { "%02x".format(it.toInt() and 255) }
    }
}
