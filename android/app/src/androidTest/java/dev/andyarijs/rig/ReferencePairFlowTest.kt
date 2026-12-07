package dev.andyarijs.rig

import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import androidx.activity.ComponentActivity
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import dev.andyarijs.rig.data.REFERENCE_PAIR
import dev.andyarijs.rig.data.TEMPORARY_TRANSFER
import kotlinx.coroutines.launch
import okhttp3.Request
import okio.Buffer
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.nio.file.Files
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger

/** Real Compose/editor/export/HTTP body on Android, with the server and provider isolated. */
@RunWith(AndroidJUnit4::class)
class ReferencePairFlowTest : DutchRigUiTest() {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    @Test fun twoPhotos() = exercise("image", "image")
    @Test fun photoThenVideo() = exercise("image", "video")
    @Test fun videoThenPhoto() = exercise("video", "image")
    @Test fun twoVideos() = exercise("video", "video")
    @Test fun rejectedPhotoInSlotARestoresTheUploadedBytesAfterRestart() = exercise("image", "video", rejected = true)
    @Test fun rejectedPhotoInSlotBRestoresTheUploadedBytesAfterRestart() = exercise("video", "image", rejected = true)

    @Test fun unsupportedPlanNeverFallsBackToPersonReplacementOrStartsGeneration() =
        rejectedPlan("reference_model_unsupported", "Geen beschikbaar model ondersteunt deze opdracht met deze bestanden en duur.")

    @Test fun previouslyRejectedPhotoGivesActionableAdviceWithoutResubmissionOrFallback() =
        rejectedPlan("reference_photo_previously_rejected", "Dit model heeft deze foto eerder afgewezen. Vraag een nieuwe prijsopgave met een andere verwerking of kies een andere foto.")

    private fun rejectedPlan(code: String, message: String) {
        val instrument = InstrumentationRegistry.getInstrumentation()
        val photo = File.createTempFile("arbitrary-object", ".jpg", instrument.targetContext.cacheDir)
        val bitmap = Bitmap.createBitmap(720, 720, Bitmap.Config.ARGB_8888)
        try {
            photo.outputStream().use { assertTrue(bitmap.compress(Bitmap.CompressFormat.JPEG, 90, it)) }
            val submittedQualities = CopyOnWriteArrayList<String>()
            val uploaded = AtomicInteger()
            NativeViewModelFixture(qualities = listOf(REFERENCE_PAIR, "human-recast"),
                assessPhoto = { _, _, _ -> error("Arbitrary sources must not be treated as human portraits") }) { request ->
                when (request.url.encodedPath) {
                    "/api/native/assets" -> 201 to JSONObject().put("status", "ready").put("kind", "image").put("id", "source-${uploaded.incrementAndGet()}")
                    "/api/native/generation-quotes" -> {
                        submittedQualities.add(request.json().getString("quality"))
                        422 to JSONObject().put("code", code).put("error", message)
                    }
                    else -> error("No alternative model or generation is authorized: ${request.url.encodedPath}")
                }
            }.use { fixture ->
                compose.setContent { RigApp(fixture.model, {}, { error("No generation is authorized") }, {}, {}) }
                fixture.onMain { fixture.model.select(Uri.fromFile(photo), "subject") }
                fixture.awaitState { it.subject != null && !it.busy }
                fixture.onMain { fixture.model.select(Uri.fromFile(photo), "motion") }
                fixture.awaitState { it.motion != null && !it.busy }
                fixture.onMain { fixture.model.prompt("Make this dog sing in an orchestra"); fixture.model.step(3) }
                compose.onNodeWithText("Bekijk de prijs").performClick()
                fixture.awaitState { !it.busy && it.error != null }
                compose.onNodeWithText(message).assertIsDisplayed()
                assertEquals(listOf(REFERENCE_PAIR), submittedQualities)
                assertEquals(REFERENCE_PAIR, fixture.model.state.value.quality)
                assertNull(fixture.model.state.value.quote)
                assertNull(fixture.store.pending(fixture.user))
            }
        } finally { bitmap.recycle(); photo.delete() }
    }

    private fun exercise(first: String, second: String, rejected: Boolean = false) {
        val instrument = InstrumentationRegistry.getInstrumentation()
        val dir = Files.createTempDirectory(instrument.targetContext.cacheDir.toPath(), "two-inputs").toFile()
        val kinds = listOf(first, second)
        val prompt = if (rejected) "Replace the person in the video with the person in the photo."
            else "Use the lighting from B and show A moving slowly to the right."
        val modelLabel = if (rejected) "MiniMax H3 Max Recast" else "Seedance 2.5"
        val jobId = "68516dc5-b68a-476a-a497-3e1e30d75e9d"
        try {
            val clip = File(dir, "fixture.mp4")
            instrument.context.assets.open("native-media-fixture.mp4").use { input -> clip.outputStream().use { input.copyTo(it) } }
            val media = kinds.mapIndexed { index, kind ->
                if (kind == "video") clip else File(dir, "image-$index.jpg").also { target ->
                    val bitmap = Bitmap.createBitmap(720, 720, Bitmap.Config.ARGB_8888)
                    try {
                        bitmap.eraseColor(if (index == 0) Color.RED else Color.BLUE)
                        target.outputStream().use { assertTrue(bitmap.compress(Bitmap.CompressFormat.JPEG, 90, it)) }
                    } finally { bitmap.recycle() }
                }
            }
            val uploaded = CopyOnWriteArrayList<String>()
            val quoteId = "5477f47b-b580-4aa8-925a-3b3f8c351a64"
            val ids = listOf("d9cb0359-4ff7-40fc-a7e4-c5ab31bd9064", "b3faef33-a7f2-4827-9415-e066caf23f0c")
            val stored = ConcurrentHashMap<String, ByteArray>()
            val quoteDurations = CopyOnWriteArrayList<Int>()
            val continuation = first == "video" && second == "image"
            val submissions = AtomicInteger()
            val draftSaved = AtomicInteger()
            NativeViewModelFixture(funding = "credits", qualities = listOf(REFERENCE_PAIR),
                credentialAssertion = { _, challenge ->
                    assertEquals("mock-public-challenge", challenge.getString("challenge"))
                    JSONObject().put("id","fixture-device-assertion")
                },
                assessPhoto = { _, _, _ -> error("An arbitrary source must not trigger person detection") },
                download = { request ->
                    val path = request.url.encodedPath
                    if (path.endsWith("/$jobId/video")) clip.readBytes() else stored[path]
                }
            ) { request ->
                when (val path = request.url.encodedPath.removePrefix("/api/native")) {
                    "/assets" -> {
                        val index = uploaded.size
                        val kind = request.header("X-Rig-Asset-Kind")
                        assertEquals(kinds[index], kind)
                        val buffer = Buffer().also { requireNotNull(request.body).writeTo(it) }
                        if (continuation || rejected) stored["/api/native/video-drafts/$quoteId/assets/${ids[index]}"] = buffer.clone().readByteArray()
                        if (kind == "video") {
                            assertEquals("video/mp4", request.body!!.contentType().toString())
                            assertEquals(if (index == 0) "4" else "5", request.header("X-Rig-Duration-Seconds"))
                            buffer.skip(4)
                            assertEquals("ftyp", buffer.readUtf8(4))
                        } else {
                            assertEquals("image/jpeg", request.body!!.contentType().toString())
                            assertEquals(0xffd8, buffer.readShort().toInt() and 0xffff)
                        }
                        uploaded.add(ids[index])
                        201 to JSONObject().put("status", "ready").put("kind", kind).put("id", uploaded[index])
                    }
                    "/generation-quotes" -> {
                        val input = request.json()
                        assertEquals(setOf("sources","quality","prompt","durationSeconds","transferPolicy"), input.keys().asSequence().toSet())
                        assertEquals(REFERENCE_PAIR, input.getString("quality"))
                        assertEquals(prompt, input.getString("prompt"))
                        assertEquals(TEMPORARY_TRANSFER, input.getString("transferPolicy"))
                        val seconds = input.getInt("durationSeconds")
                        quoteDurations.add(seconds)
                        val sources = input.getJSONArray("sources")
                        assertEquals(2, sources.length())
                        kinds.forEachIndexed { index, kind ->
                            assertEquals(kind, sources.getJSONObject(index).getString("kind"))
                            assertEquals(uploaded[index], sources.getJSONObject(index).getString("id"))
                        }
                        200 to JSONObject().put("id",quoteId).put("quality",REFERENCE_PAIR)
                            .put("durationSeconds",seconds).put("billedSeconds",seconds).put("approvalToken","a".repeat(43))
                            .put("idempotencyKey","intent-1").put("funding","credits")
                            .put("modelLabel", modelLabel).put("selectionReason", "compatible-inputs")
                            .put("priceCents", if (seconds == 5) 186 else 285).put("currency","EUR").put("transferPolicy",TEMPORARY_TRANSFER)
                    }
                    "/video-drafts" -> {
                        val draft = request.json()
                        assertEquals(quoteId, draft.getString("trialQuoteId"))
                        assertEquals(REFERENCE_PAIR, draft.getString("quality"))
                        assertEquals(9, draft.getInt("fullDurationSeconds"))
                        draftSaved.incrementAndGet()
                        201 to JSONObject().put("saved", true).put("expiresAt", System.currentTimeMillis() + 60_000)
                    }
                    "/security" -> 200 to JSONObject().put("configured",true)
                    "/security/verification/options" -> {
                        val operation = request.json()
                        assertEquals("customer-generation", operation.getString("operation"))
                        val confirmation = operation.getJSONObject("payload")
                        assertEquals(quoteId, confirmation.getString("quoteId"))
                        assertEquals(TEMPORARY_TRANSFER, confirmation.getString("transferConsent"))
                        200 to JSONObject().put("challengeId","fixture-verified").put("publicKey",JSONObject().put("challenge","mock-public-challenge"))
                    }
                    "/generations" -> {
                        val verification = request.json().getJSONObject("verification")
                        assertEquals("fixture-verified", verification.getString("challengeId"))
                        assertEquals("fixture-device-assertion", verification.getJSONObject("credential").getString("id"))
                        assertEquals(TEMPORARY_TRANSFER, request.json().getString("transferConsent"))
                        assertEquals(1, submissions.incrementAndGet())
                        202 to JSONObject().put("id", jobId).put("state", "queued")
                    }
                    "/generations/$jobId" -> 200 to if (rejected) JSONObject().put("id", jobId).put("state", "failed")
                        .put("failureCode", if (first == "image") "provider_subject_not_detected" else "provider_image_rejected").put("refundConfirmed", true)
                        else JSONObject().put("id", jobId).put("state", "completed")
                    "/generations/$jobId/draft" -> {
                        val sources = JSONArray(kinds.mapIndexed { i, k -> JSONObject().put("id",ids[i]).put("kind",k) })
                        val assets = JSONArray(kinds.mapIndexed { i, k -> JSONObject().put("id",ids[i]).put("kind",k)
                            .put("path","/api/video-drafts/$quoteId/assets/${ids[i]}") })
                        200 to JSONObject().put("available", true).put("selectedSeconds",9).put("assets",JSONObject().put("sources",assets))
                            .put("request",JSONObject().put("quality",REFERENCE_PAIR).put("prompt",prompt)
                                .put("durationSeconds",9).put("transferPolicy",TEMPORARY_TRANSFER).put("sources",sources))
                    }
                    else -> error("Unexpected request: $path")
                }
            }.use { fixture ->
                compose.setContent {
                    val scope = rememberCoroutineScope()
                    RigApp(fixture.model, {}, { scope.launch { fixture.model.confirm(compose.activity) } }, {}, {})
                }
                compose.onNodeWithText("Taal").performClick()
                compose.onNodeWithText("English").performClick()
                compose.onNodeWithText("Make a video").performClick()
                compose.onNodeWithText("Choose your files.").assertIsDisplayed()
                listOf("subject", "motion").forEachIndexed { index, target ->
                    fixture.onMain { fixture.model.select(Uri.fromFile(media[index]), target) }
                    fixture.awaitState { !it.busy && (if (index == 0) it.subject else it.motion) != null }
                }
                compose.onNodeWithText("Continue").performClick()
                compose.onNodeWithText("Choose the duration.").assertIsDisplayed()
                fixture.onMain {
                    if (first == "video") fixture.model.sourceTiming(true, 1_000, 4)
                    if (second == "video") fixture.model.sourceTiming(false, 2_000, 5)
                    fixture.model.outputDuration(9)
                }
                compose.onNodeWithText("Continue").performClick()
                compose.onNodeWithText("See the price").assertIsNotEnabled()
                compose.onNode(hasSetTextAction()).performTextReplacement(prompt)
                val window = compose.activity.window
                val ime = WindowInsetsCompat.Type.ime()
                compose.runOnIdle { WindowCompat.getInsetsController(window, window.decorView).hide(ime) }
                compose.waitUntil(5_000) { ViewCompat.getRootWindowInsets(window.decorView)?.isVisible(ime) == false }
                compose.onNodeWithText("Try a short preview first").performScrollTo()
                    .assertIsDisplayed().performClick()
                // The selection reaches the card through the view model, which can lag the click on a slow emulator.
                compose.waitUntil(5_000) {
                    runCatching { compose.onNodeWithText("Try a short preview first").assertIsSelected() }.isSuccess
                }
                compose.onNodeWithText("See the price").performClick()
                val priced = fixture.awaitState { !it.busy && (it.quote != null || it.error != null) }
                assertNull(priced.error)
                assertEquals(listOf(5), quoteDurations)
                compose.onNodeWithText("€1.86").assertIsDisplayed()
                assertEquals(1, draftSaved.get())
                assertEquals(0, submissions.get())
                compose.onNodeWithText(modelLabel).assertIsDisplayed()
                compose.onNodeWithText("This model supports your files and selected duration.").assertIsDisplayed()
                compose.onNodeWithText("Confirm and generate", ignoreCase = true).assertIsNotEnabled()
                compose.onNode(isToggleable()).performClick()
                compose.onNodeWithText("Confirm and generate", ignoreCase = true).performClick()
                if (rejected) {
                    val photoSlot = kinds.indexOf("image")
                    val result = fixture.awaitState { it.canRefineReference }
                    val photo = requireNotNull(result.rejectedReference)
                    val sent = stored.getValue("/api/native/video-drafts/$quoteId/assets/${ids[photoSlot]}")
                    assertArrayEquals(sent, File(requireNotNull(photo.uri.path)).readBytes())
                    compose.onNodeWithText("Photo the app uploaded to RIG").assertExists()
                    assertTrue(media[photoSlot].delete())
                    fixture.recreate()
                    fixture.onMain { fixture.model.open(requireNotNull(result.job)) }
                    val reopened = fixture.awaitState { it.canRefineReference }
                    assertTrue(reopened.rejectedReferenceIsUpload)
                    assertEquals(photo.uri, reopened.rejectedReference?.uri)
                    fixture.onMain { fixture.model.refineReference() }
                    val restored = fixture.awaitState { it.step == 1 && !it.busy && it.job == null }
                    val slots = listOf(restored.subject, restored.motion)
                    assertEquals(photo.uri, slots[photoSlot]?.uri)
                    assertEquals(Uri.fromFile(clip), slots[1-photoSlot]?.uri)
                    assertEquals(REFERENCE_PAIR, restored.quality)
                    assertEquals(prompt, restored.prompt)
                    assertEquals(1, submissions.get())
                    return@use
                }
                val result = fixture.awaitState { it.result != null }
                assertArrayEquals(clip.readBytes(), result.result!!.readBytes())
                compose.onNodeWithText("Your video is ready.").assertIsDisplayed()
                if (continuation) {
                    fixture.awaitState { !it.busy && it.fullAvailable && it.result != null }
                    fixture.onMain { fixture.model.continueFull() }
                    val restored = fixture.awaitState { !it.busy && (it.step == 3 || it.error != null) }
                    assertNull(restored.error)
                    assertEquals(prompt, restored.prompt)
                    assertEquals(9, restored.duration)
                    compose.onNodeWithText("See the price").performClick()
                    fixture.awaitState { !it.busy && (it.quote != null || it.error != null) }
                    compose.onNodeWithText("€2.85").assertIsDisplayed()
                    assertEquals(listOf(5, 9), quoteDurations)
                    assertEquals(2, uploaded.size)
                }
                assertEquals(1, submissions.get())
            }
        } finally { dir.deleteRecursively() }
    }

    private fun Request.json() = JSONObject(Buffer().also { requireNotNull(body).writeTo(it) }.readUtf8())
}
