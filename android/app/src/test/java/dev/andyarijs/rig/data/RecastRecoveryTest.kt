package dev.andyarijs.rig.data

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class RecastRecoveryTest {
    private val store = object : RigStore {
        val records = mutableMapOf<String, String>()
        override fun read(name: String) = records[name]?.let(::JSONObject)
        override fun write(name: String, value: JSONObject?) {
            if (value == null) records.remove(name) else records[name] = value.toString()
        }
    }
    private var now = 100L
    private val recovery = RecastRecovery(store) { now }
    private val digest = "a".repeat(64)
    private val ref = "file:///cache/sealed-reference.jpg"
    private fun save(quote: String = "quote") = recovery.remember("owner", quote, "image-1",
        JSONObject().put("subject", "content://original-video").put("frameMs", 1550), ref, digest)
    private fun job(id: String, state: String, failure: String = "provider_subject_not_detected") =
        RigJob.fromJson(JSONObject().put("id", id).put("state", state).put("failureCode", failure).put("finalizationConfirmed", true))

    @Test fun onlyTheObservedRejectionIsBoundAcrossRestart() {
        save()
        val failed = job("my-job", "failed")
        val queued = job("my-job", "queued")
        assertFalse(recovery.rejects("owner", "my-job", digest))
        assertNull(recovery.rejectedJob("owner", failed))
        recovery.record("owner", "quote", queued)
        recovery.record("owner", "quote", job("wrong-job", "failed"))
        assertFalse(recovery.rejects("owner", "my-job", digest))
        val reopened = RecastRecovery(store) { now }
        val data = reopened.rejectedJob("owner", failed)!!
        assertEquals(1550, data.getJSONObject("selection").getInt("frameMs"))
        assertEquals(ref, data.getString("jpeg"))
        assertTrue(reopened.rejects("owner", "my-job", digest))
        assertTrue(reopened.rejects("owner", "my-job", imageId = "image-1"))
        assertTrue(reopened.rejects("owner", "my-job", cachedUri = ref))
        assertFalse(reopened.rejects("owner", "my-job", "b".repeat(64)))
        assertFalse(reopened.rejects("other", "my-job", digest))
        assertFalse(reopened.rejects("owner", "unrelated-job", digest))
        assertNull(reopened.rejectedJob("other", failed))
        assertNull(reopened.rejectedJob("owner", job("wrong-job", "failed")))
    }

    @Test fun confirmedSubmissionReconciliationRetainsTheExactQuoteAndExpiresWithoutTouchingASibling() {
        save("old")
        val failed = job("earlier", "failed")
        recovery.record("owner", "old", failed)
        now += 50_000
        save("new")
        val newer = job("later", "failed")
        recovery.record("owner", "new", newer)
        now += 86_400_000 - 50_000
        assertNull(recovery.rejectedJob("owner", failed))
        assertNotNull(recovery.rejectedJob("owner", newer))
        assertTrue(recovery.rejects("owner", newer.id, digest))
        recovery.clear("owner")
        assertNull(recovery.rejectedJob("owner", newer))
        assertFalse(recovery.rejects("owner", newer.id, digest))
        assertNull(store.read("recast-recovery-owner"))
    }

    @Test fun mixedPairRecoversTheSingleImageWithoutProhibitingAnotherModel() {
        for (reason in listOf("provider_subject_not_detected", "provider_image_rejected", "provider_video_rejected")) {
            recovery.remember("owner", reason, "source-B", JSONObject().put("quality", REFERENCE_PAIR)
                .put("referenceSlot", 1), ref, digest)
            val failed = job(reason, "failed", reason)
            recovery.record("owner", reason, failed)
            assertEquals(reason != "provider_video_rejected", recovery.rejectedJob("owner", failed) != null)
            assertFalse(recovery.rejects("owner", failed.id, digest))
        }
    }

    @Test fun otherProviderFailuresAndCompletedJobsDoNotBlockTheImage() {
        for ((state, reason) in listOf("failed" to "provider_input_unavailable", "completed" to "")) {
            save()
            recovery.record("owner", "quote", job("my-job", state, reason))
            assertFalse(recovery.rejects("owner", "my-job", digest))
            assertNull(store.read("recast-recovery-owner"))
        }
    }
}
