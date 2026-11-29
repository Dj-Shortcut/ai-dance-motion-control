package dev.andyarijs.rig

import android.graphics.Bitmap
import android.net.Uri
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import dev.andyarijs.rig.data.PROMPT_EDIT
import dev.andyarijs.rig.data.REFERENCE_PAIR
import dev.andyarijs.rig.data.RigLoginManager
import dev.andyarijs.rig.data.RigQuoteRequest
import dev.andyarijs.rig.media.NativeMediaKind
import dev.andyarijs.rig.media.NativeMediaSource
import dev.andyarijs.rig.media.NormalizedCrop
import dev.andyarijs.rig.media.RigMediaLimits
import dev.andyarijs.rig.media.RigMediaPreparer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

@RunWith(AndroidJUnit4::class)
class ReferencePairLoginTest {
    @Test fun compatiblePairKeepsSourcesAndPromptWhenLoginOffersPromptEdit() = checkFallback(false, listOf(PROMPT_EDIT))
    @Test fun reversedPairRequiresExplicitReselectWhenLoginOffersPromptEdit() = checkFallback(true, listOf(PROMPT_EDIT))
    @Test fun limitedInvitationDoesNotSilentlySubmitAnUnrelatedModel() = checkFallback(false, listOf("pro"))

    @Test fun restoredPromptEditKeepsChosenFrameClipAndPromptWhenOnlyPairIsAvailable() {
        val instrument = InstrumentationRegistry.getInstrumentation()
        val video = File.createTempFile("legacy-frame", ".mp4", instrument.targetContext.cacheDir)
        try {
            instrument.context.assets.open("native-media-fixture.mp4").use { input ->
                video.outputStream().use { input.copyTo(it) }
            }
            val uri = Uri.fromFile(video)
            val prompt = "Use this frame in my scene"
            NativeViewModelFixture(qualities = listOf(REFERENCE_PAIR), setupStore = { store ->
                store.write("draft-${store.session()!!.userId}", JSONObject().put("expiresAt", System.currentTimeMillis() + 60_000)
                    .put("quality", PROMPT_EDIT).put("subject", uri.toString()).put("motion", uri.toString())
                    .put("frameMs", 4_000).put("startMs", 2_000).put("duration", 5).put("step", 3).put("prompt", prompt))
            }) { error("Reopening a draft must not submit anything") }.use { fixture ->
                val state = fixture.awaitState { it.prompt == prompt }
                assertEquals(REFERENCE_PAIR, state.quality)
                assertTrue(state.placementAvailable)
                assertEquals(3, state.step)
                assertEquals(false, state.subject?.isVideo)
                val image = File(requireNotNull(state.subject?.uri?.path))
                val expected = runBlocking {
                    val media = RigMediaPreparer(instrument.targetContext)
                    media.prepareFrame(media.inspect(uri), 4_000).file
                }
                try { assertArrayEquals(expected.readBytes(), image.readBytes()) } finally { expected.delete() }
                assertEquals(uri, state.motion?.uri)
                assertEquals(2_000L, state.startMs)
                assertEquals(5, state.sourceBSeconds)
                assertEquals(5, state.duration)
                fixture.recreate()
                assertEquals(state.subject?.uri, fixture.awaitState { it.prompt == prompt }.subject?.uri)
                val draftKey = "draft-${fixture.user}"
                val changedClip = fixture.store.read(draftKey)!!.put("quality", PROMPT_EDIT).put("duration", 9)
                fixture.store.write(draftKey, changedClip)
                fixture.recreate()
                val review = fixture.awaitState { it.prompt == prompt }
                assertEquals(2, review.step)
                assertEquals(2_000L, review.startMs)
                assertEquals(((review.motion!!.durationMs - review.startMs) / 1000).toInt(), review.sourceBSeconds)
                assertEquals(9, review.duration)
                image.delete()
            }
        } finally { video.delete() }
    }

    @Test fun restoredTrialRemainsBoundToQuotedModelWhenOnlyPairIsAvailable() {
        val request = RigQuoteRequest("98c02461-3324-4c10-9a48-e5b413663e48", "8d6081e4-08fa-4376-8bea-80e55b953681", PROMPT_EDIT, "Original prompt")
        NativeViewModelFixture(qualities = listOf(REFERENCE_PAIR), setupStore = { store ->
            store.write("draft-${store.session()!!.userId}", JSONObject().put("expiresAt", System.currentTimeMillis() + 60_000)
                .put("quality", PROMPT_EDIT).put("step", 3).put("fullRequest", request.toJson()))
        }) { error("Reopening a trial must not submit anything") }.use { fixture ->
            val state = fixture.awaitState { it.quality == PROMPT_EDIT && it.step == 2 }
            assertFalse(state.placementAvailable)
            assertEquals(request, RigQuoteRequest.fromJson(fixture.store.read("draft-${fixture.user}")!!.getJSONObject("fullRequest")))
        }
    }

    @Test fun unboundLegacyPersonReplacementDraftUsesPlannerWhenBothOldAndNewRoutesAreOffered() {
        NativeViewModelFixture(qualities = listOf(REFERENCE_PAIR, PROMPT_EDIT, "human-recast"), setupStore = { store ->
            store.write("draft-${store.session()!!.userId}", JSONObject().put("expiresAt", System.currentTimeMillis() + 60_000)
                .put("quality", "human-recast").put("step", 1).put("prompt", "Put my dog throughout the orchestra video"))
        }) { error("Reopening a new draft must not submit anything") }.use { fixture ->
            assertEquals(REFERENCE_PAIR, fixture.model.state.value.quality)
            assertEquals("Put my dog throughout the orchestra video", fixture.model.state.value.prompt)
            fixture.onMain { fixture.model.newVideo() }
            assertEquals(REFERENCE_PAIR, fixture.model.state.value.quality)
        }
    }

    @Test fun legacyExtraReferencesAndCleanupStayPinnedWithoutSilentlyDroppingTheirOptions() {
        val instrument = InstrumentationRegistry.getInstrumentation()
        val photo = File.createTempFile("legacy-extra", ".jpg", instrument.targetContext.cacheDir)
        try {
            val bitmap = Bitmap.createBitmap(480, 480, Bitmap.Config.ARGB_8888)
            try { photo.outputStream().use { assertTrue(bitmap.compress(Bitmap.CompressFormat.JPEG, 90, it)) } }
            finally { bitmap.recycle() }
            val uri = Uri.fromFile(photo)
            for (variant in listOf("references", "angles-only", "cleanup", "missing-reference", "partially-missing", "bound-reference")) {
                val quality = if (variant == "cleanup") PROMPT_EDIT else "pro"
                NativeViewModelFixture(qualities = listOf(REFERENCE_PAIR, PROMPT_EDIT, "pro"), setupStore = { store ->
                    val draft = JSONObject().put("expiresAt", System.currentTimeMillis() + 60_000)
                        .put("quality", quality).put("step", 1).put("prompt", "Preserve my original choices")
                    when (variant) {
                        "references" -> draft.put("face", uri.toString()).put("angles", org.json.JSONArray().put(uri.toString()))
                        "angles-only" -> draft.put("angles", org.json.JSONArray().put(uri.toString()))
                        "cleanup" -> draft.put("workflowVersion", "rig-workflow-v2").put("cleanup", true)
                        "partially-missing" -> draft.put("face", uri.toString()).put("angles", org.json.JSONArray()
                            .put(uri.toString()).put(Uri.fromFile(File(photo.parentFile, "missing-angle.jpg")).toString()))
                        "bound-reference" -> draft.put("faceId", "owned-face").put("angleIds", org.json.JSONArray().put("owned-angle"))
                            .put("fullRequest", RigQuoteRequest("owned-image", "owned-video", "pro", "Preserve my original choices",
                                faceId = "owned-face", angleIds = listOf("owned-angle")).toJson())
                        else -> draft.put("faceId", "saved-reference-without-local-file")
                    }
                    store.write("draft-${store.session()!!.userId}", draft)
                }) { request ->
                    check(variant == "bound-reference") { "Pinned draft must not submit or migrate implicitly" }
                    when (request.url.encodedPath) {
                        "/api/native/generation-quotes" -> {
                            val body = okio.Buffer().also { request.body!!.writeTo(it) }.readUtf8().let(::JSONObject)
                            assertEquals("pro", body.getString("quality"))
                            assertEquals("owned-face", body.getString("faceId"))
                            assertEquals("owned-angle", body.getJSONArray("angleIds").getString(0))
                            200 to JSONObject().put("id", "bound-quote").put("quality", "pro").put("funding", "credits")
                                .put("durationSeconds", 5).put("billedSeconds", 5).put("approvalToken", "a".repeat(43))
                                .put("idempotencyKey", "bound-intent").put("priceCents", 100).put("currency", "EUR")
                        }
                        "/api/native/security" -> 200 to JSONObject().put("configured", true)
                        else -> error("A bound trial must not reupload, reroute or generate: ${request.url.encodedPath}")
                    }
                }.use { fixture ->
                    val state = fixture.model.state.value
                    assertEquals(quality, state.quality)
                    assertTrue(state.legacyOnlyOptions)
                    assertEquals(variant == "cleanup", state.legacyCleanup)
                    if (variant == "references") assertEquals(uri, state.face?.uri)
                    if (variant in listOf("references", "angles-only")) assertEquals(listOf(uri), state.angles.map { it.uri })
                    if (variant == "cleanup" || variant == "missing-reference" || variant == "partially-missing") {
                        fixture.onMain { fixture.model.prepareQuote() }
                        val rejected = fixture.awaitState { !it.busy && it.error != null }
                        assertTrue(rejected.error!!.contains(if (variant == "cleanup") "nog niet in Android beschikbaar" else "extra referenties ontbreken"))
                        assertNull(rejected.quote)
                    }
                    if (variant == "partially-missing") {
                        assertEquals(uri, state.face?.uri)
                        assertEquals(listOf(uri), state.angles.map { it.uri })
                        assertEquals(1, state.missingLegacyAngles)
                        fixture.onMain { fixture.model.select(uri, "angle") }
                        val repaired = fixture.awaitState { !it.busy && it.angles.size == 2 }
                        assertEquals(0, repaired.missingLegacyAngles)
                        assertEquals(quality, repaired.quality)
                    }
                    if (variant == "bound-reference") {
                        fixture.onMain { fixture.model.prepareQuote() }
                        val quoted = fixture.awaitState { !it.busy && (it.quote != null || it.error != null) }
                        assertNull(quoted.error)
                        assertNotNull(quoted.quote)
                    }
                    fixture.recreate()
                    assertEquals(quality, fixture.model.state.value.quality)
                    assertTrue(fixture.model.state.value.legacyOnlyOptions)
                    fixture.onMain { fixture.model.newVideo() }
                    val fresh = fixture.model.state.value
                    assertEquals(REFERENCE_PAIR, fresh.quality)
                    assertFalse(fresh.legacyOnlyOptions)
                    assertFalse(fresh.legacyCleanup)
                    assertFalse(fresh.missingLegacyFace)
                    assertEquals(0, fresh.missingLegacyAngles)
                    assertNull(fresh.face)
                    assertTrue(fresh.angles.isEmpty())
                }
            }
        } finally { photo.delete() }
    }

    @Test fun newVideoMakesValidCutsFromLegacySourcesAndKeepsExistingPairCuts() {
        fun clip(ms: Long) = NativeMediaSource(Uri.EMPTY, NativeMediaKind.VIDEO, "source", "video/mp4", null, 720, 720, ms)
        val legacy = RigScreenState(quality = PROMPT_EDIT, subject = clip(3_100), motion = clip(4_000),
            sourceAStartMs = 900, startMs = 1_500, sourceASeconds = 8, sourceBSeconds = 5)
        val pair = legacy.forNewVideo()
        assertEquals(REFERENCE_PAIR, pair.quality)
        assertEquals(3, pair.sourceASeconds)
        assertEquals(4, pair.sourceBSeconds)
        assertEquals(0L, pair.sourceAStartMs)
        assertEquals(0L, pair.startMs)
        for ((source, seconds) in listOf(pair.subject to pair.sourceASeconds, pair.motion to pair.sourceBSeconds)) {
            val clip = requireNotNull(source)
            val plan = RigMediaLimits.videoPlan(clip.width, clip.height, clip.durationMs, 0L, seconds,
                NormalizedCrop.FULL, referencePair = true)
            assertEquals(seconds * 1_000L, plan.exportDurationMs)
        }

        val short = clip(2_999)
        assertNull(legacy.copy(subject = short).forNewVideo().subject)
        assertNull(legacy.copy(motion = short).forNewVideo().motion)
        val edited = pair.copy(subject = clip(10_000), motion = clip(12_000),
            sourceAStartMs = 2_000, sourceASeconds = 7, startMs = 3_000, sourceBSeconds = 8)
        val again = edited.forNewVideo()
        assertEquals(edited.sourceAStartMs, again.sourceAStartMs)
        assertEquals(edited.sourceASeconds, again.sourceASeconds)
        assertEquals(edited.startMs, again.startMs)
        assertEquals(edited.sourceBSeconds, again.sourceBSeconds)
    }

    private fun checkFallback(reversed: Boolean, qualities: List<String>) {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val dir = instrumentation.targetContext.cacheDir
        val photo = File.createTempFile("ref", ".jpeg", dir)
        val video = File.createTempFile("ref", ".mp4", dir)
        try {
            val bitmap = Bitmap.createBitmap(480,480,Bitmap.Config.ARGB_8888)
            try { photo.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG,90,it) } } finally { bitmap.recycle() }
            instrumentation.context.assets.open("reference-exact-3s.mp4").use { input -> video.outputStream().use { input.copyTo(it) } }
            NativeViewModelFixture(qualities = qualities, signedIn = false) { req ->
                when (req.url.encodedPath) {
                    "/api/native/auth/exchange" -> 200 to JSONObject().put("accessToken","rig_native_" + "a".repeat(43))
                        .put("tokenType","Bearer").put("userId","u-12345678-1234-4123-8123-123456789abc")
                        .put("expiresAt", System.currentTimeMillis() + 86_400_000).put("currency","EUR").put("mode","live")
                    else -> error("Unexpected network traffic before the user reviews the change")
                }
            }.use { fixture ->
                val a = Uri.fromFile(if (reversed) video else photo)
                val b = Uri.fromFile(if (reversed) photo else video)
                fixture.onMain { fixture.model.step(1); fixture.model.select(a,"subject") }
                fixture.awaitState { it.subject?.uri == a && !it.busy }
                fixture.onMain { fixture.model.select(b,"motion") }
                fixture.awaitState { it.motion?.uri == b && !it.busy }
                fixture.onMain { fixture.model.step(3); fixture.model.prompt("Put A in B"); fixture.model.beginLogin() }
                assertEquals(REFERENCE_PAIR, fixture.model.state.value.quality)
                val nonce = fixture.store.read("login")!!.getString("state")
                val callback = Uri.parse("${RigLoginManager.CALLBACK}?code=${"c".repeat(43)}&state=$nonce")
                runBlocking(Dispatchers.Main) { fixture.model.completeLogin(callback) }
                val result = fixture.model.state.value
                assertEquals(fixture.user, result.session?.userId)
                assertEquals("Put A in B",result.prompt)
                assertEquals(a,result.subject?.uri)
                assertEquals(b,result.motion?.uri)
                assertEquals(reversed,result.needsLegacyPhoto)
                assertEquals(reversed,result.needsLegacyVideo)
                assertEquals(if (reversed) 1 else 2,result.step)
                assertEquals(PROMPT_EDIT.takeIf { it in qualities },result.quality)
                assertNull(result.quote)
            }
        } finally { photo.delete(); video.delete() }
    }
}
