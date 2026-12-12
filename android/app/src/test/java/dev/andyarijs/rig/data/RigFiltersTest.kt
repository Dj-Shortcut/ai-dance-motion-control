package dev.andyarijs.rig.data

import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.OkHttpClient
import okio.Buffer
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.security.MessageDigest

class RigFiltersTest {
    private val directory = Files.createTempDirectory("rig-filters").toFile()
    private val server = MockWebServer()
    private val clip = ByteArray(5000) { it.toByte() }
    private val filters get() = RigFilters(directory, OkHttpClient(), server.url("/").toString().trimEnd('/'))

    @After fun close() { server.shutdown(); directory.deleteRecursively() }

    private fun entry(id: String = "zon") = JSONObject().put("id", id)
        .put("name", JSONObject().put("nl", "Dansen in de zon").put("en", "Sunset dance")).put("seconds", 9).put("mode", "any")
        .put("video", "clips/$id-0123456789ab.mp4").put("poster", "posters/$id-0123456789ab.jpg").put("bytes", clip.size)
        .put("sha256", MessageDigest.getInstance("SHA-256").digest(clip).joinToString("") { "%02x".format(it) })
        .put("maker", "Antoni Shkraba").put("source", "https://www.pexels.com/video/woman-dancing-8047532/")
    private fun list(vararg entries: JSONObject) = JSONObject().put("version", 1).put("filters", JSONArray(entries.toList())).toString()
    private fun bytes(value: ByteArray) = MockResponse().setBody(Buffer().write(value))

    @Test fun everyFilterKeepsItsMakerAndSource() {
        val filter = requireNotNull(RigFilter.from(entry()))
        assertEquals("Antoni Shkraba", filter.maker)
        assertEquals("Dansen in de zon", filter.name("nl"))
        assertEquals("Sunset dance", filter.name("fr"))
        assertEquals(filter, RigFilter.from(filter.toJson()))
    }

    @Test fun entriesWithoutCreditOrWithForeignAddressesAreSkipped() {
        assertNull(RigFilter.from(entry().put("maker", " ")))
        assertNull(RigFilter.from(entry().put("source", "https://example.com/video/x-1/")))
        assertNull(RigFilter.from(entry().put("video", "https://example.com/a.mp4")))
        assertNull(RigFilter.from(entry().put("video", "clips/../a.mp4")))
        assertNull(RigFilter.from(entry().put("bytes", RigFilter.MAX_CLIP_BYTES + 1)))
        assertNull(RigFilter.from(entry().put("seconds", 2)))
        assertEquals(listOf("paard"), RigFilter.list(JSONObject(list(entry().put("maker", ""), entry("paard")))).map { it.id })
    }

    @Test fun theListStaysAvailableWithoutAConnection() = runBlocking {
        server.enqueue(MockResponse().setBody(list(entry())))
        assertEquals(1, filters.list().size)
        server.enqueue(MockResponse().setResponseCode(503))
        assertEquals(1, filters.list().size)
        server.enqueue(MockResponse().setBody("<html>"))
        assertEquals(1, filters.list().size)
    }

    @Test fun aClipIsDownloadedOnceAndWithoutAccountDetails() = runBlocking {
        val filter = requireNotNull(RigFilter.from(entry()))
        server.enqueue(bytes(clip))
        assertArrayEquals(clip, filters.clip(filter).readBytes())
        assertArrayEquals(clip, filters.clip(filter).readBytes())
        assertEquals(1, server.requestCount)
        assertNull(server.takeRequest().getHeader("Authorization"))
    }

    @Test fun aChangedOrOversizedClipIsNeverKept() = runBlocking {
        val filter = requireNotNull(RigFilter.from(entry()))
        for (wrong in listOf(clip.copyOf().also { it[7] = 99 }, clip + 1, clip.copyOf(100))) {
            server.enqueue(bytes(wrong))
            try { filters.clip(filter); fail("Accepted a wrong clip") } catch (_: IOException) {}
        }
        assertFalse(File(directory, "rig-filters/zon-0123456789ab.mp4").exists())
        assertTrue(File(directory, "rig-filters").list().orEmpty().isEmpty())
    }
}
