package dev.andyarijs.rig

import android.net.Uri
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import dev.andyarijs.rig.data.RecastRecovery
import dev.andyarijs.rig.data.RigJob
import dev.andyarijs.rig.media.NormalizedCrop
import dev.andyarijs.rig.media.RigMediaPreparer
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.concurrent.ConcurrentLinkedQueue

@RunWith(AndroidJUnit4::class)
class RecastReferenceRecoveryTest {
    @Test fun historyRestoresTheFailedJobsFrameAndClipAfterRestartAndSkipsUnchangedUpload() = runBlocking {
        val device = InstrumentationRegistry.getInstrumentation()
        val source = File.createTempFile("original-reference", ".mp4", device.targetContext.cacheDir)
        val secondClip = File.createTempFile("other-clip", ".mp4", device.targetContext.cacheDir)
        val requests = ConcurrentLinkedQueue<String>()
        try {
            device.context.assets.open("native-media-fixture.mp4").use { input -> source.outputStream().use(input::copyTo) }
            source.copyTo(secondClip, overwrite = true)
            val media = RigMediaPreparer(device.targetContext)
            val sourceUri = Uri.fromFile(source)
            val image = media.prepareFrame(media.inspect(sourceUri), 1500L, NormalizedCrop.FULL)
            val submitted = Uri.fromFile(image.file)
            val failure = RigJob.fromJson(JSONObject().put("id", "failed-job").put("state", "failed")
                .put("failureCode", "provider_subject_not_detected").put("finalizationConfirmed", true))
            val draft = JSONObject().put("subject", sourceUri.toString()).put("motion", sourceUri.toString())
                .put("frameMs", 1500L).put("startMs", 1000L).put("duration", 6).put("quality", "human-recast")
                .put("subjectCrop", JSONArray(listOf(0,0,1,1))).put("prompt", "Keep the orchestra").put("keepSound", true)
            NativeViewModelFixture(qualities = listOf("pro", "human-recast"), setupStore = { store ->
                val user = requireNotNull(store.session()).userId
                RecastRecovery(store).also {
                    it.remember(user, "failed-quote", "failed-image", draft, submitted.toString(), image.revision)
                    it.record(user, "failed-quote", failure)
                }
                // A different draft is now open. Never borrow its settings for the failed job.
                store.write("draft-$user", JSONObject().put("expiresAt", System.currentTimeMillis() + 60_000)
                    .put("quality", "pro").put("prompt", "Different selection"))
            }) { request ->
                requests.add(request.method + " " + request.url.encodedPath)
                if (request.url.encodedPath.endsWith("/generations/recent")) 200 to JSONObject().put("job", failure.raw)
                else 404 to JSONObject()
            }.use { fixture ->
                fixture.recreate()
                fixture.onMain { fixture.model.history(true) }
                val oldJob = fixture.awaitState { it.history.isNotEmpty() && !it.busy }.history.single()
                fixture.onMain { fixture.model.open(oldJob) }
                val result = fixture.awaitState { it.canRefineReference }
                assertEquals(submitted, result.rejectedReference?.uri)
                assertFalse(result.rejectedReferenceIsUpload)
                fixture.onMain { fixture.model.refineReference() }
                val restored = fixture.awaitState { it.step == 1 && !it.busy }
                assertEquals("Keep the orchestra", restored.prompt)
                assertEquals(sourceUri, restored.motion?.uri); assertEquals(sourceUri, restored.subject?.uri)
                assertEquals(1500L, restored.frameMs); assertEquals(1000L, restored.startMs)
                assertEquals("human-recast", restored.quality); assertEquals(6, restored.duration)
                fixture.onMain { fixture.model.prompt("Edited prompt") }
                fixture.recreate()
                assertEquals(oldJob.id, fixture.model.state.value.refiningJobId)
                assertEquals("Edited prompt", fixture.model.state.value.prompt)
                fixture.onMain { fixture.model.prepareQuote() }
                fixture.awaitState { !it.busy && it.error?.contains("referentiefoto is al afgewezen") == true }
                assertTrue(requests.none { it.startsWith("POST ") })
                fixture.onMain { fixture.model.crop(true, NormalizedCrop(.1f, .1f, .9f, .9f)) }
                val newChoice = fixture.model.state.value
                val revised = media.prepareFrame(requireNotNull(newChoice.subject), newChoice.frameMs, newChoice.subjectCrop)
                assertNotEquals(image.revision, revised.revision)
                assertFalse(RecastRecovery(fixture.store).rejects(fixture.user, oldJob.id, revised.revision))
                fixture.onMain { fixture.model.newVideo() }
                fixture.recreate()
                assertNull(fixture.model.state.value.refiningJobId)
                assertEquals(sourceUri, fixture.model.state.value.subject?.uri)
                fixture.onMain { fixture.model.open(oldJob) }
                fixture.awaitState { it.canRefineReference }
                fixture.onMain { fixture.model.refineReference() }
                fixture.awaitState { it.step == 1 && it.refiningJobId == oldJob.id && !it.busy }
                fixture.onMain { fixture.model.select(Uri.fromFile(secondClip), "motion") }
                val different = fixture.awaitState { it.motion?.uri == Uri.fromFile(secondClip) && !it.busy }
                assertNull(different.refiningJobId)
                assertEquals(sourceUri, different.subject?.uri)
            }
        } finally { source.delete(); secondClip.delete() }
    }
}
