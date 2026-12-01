package dev.andyarijs.rig

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.net.Uri
import androidx.activity.ComponentActivity
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import dev.andyarijs.rig.data.PROMPT_EDIT
import dev.andyarijs.rig.data.TEMPORARY_TRANSFER
import kotlinx.coroutines.launch
import okhttp3.Request
import okio.Buffer
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.nio.file.Files
import java.util.concurrent.atomic.AtomicInteger

/** Real native preparation, quote UI, consent, HTTP requests, polling and result handling.
 * Device verification for the wallet case is represented by a fixture proof. No provider call occurs. */
@RunWith(AndroidJUnit4::class)
class PromptEditFlowTest : DutchRigUiTest() {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()
    private val intent = "Place the apple from my photo on the table in the video."
    private val jobId = "709f47bf-ec8b-419c-bb88-d862ad144fba"

    @Test fun aPhotoAndClipReachTheEditorAndReturnPlayableBytes() = exercise(refused = false)
    @Test fun aRejectedWalletJobShowsTheEnglishReasonAndVerifiedCreditReturn() = exercise(refused = true)

    @Test fun aStandardOnlyAccountMustChooseAnAvailablePlacementExplicitly() {
        NativeViewModelFixture(qualities = listOf("standard")) { request ->
            error("No video or price request expected: ${request.url.encodedPath}")
        }.use { fixture ->
            fixture.awaitState { it.config?.qualities == listOf("standard") }
            fixture.onMain { fixture.model.step(2) }
            compose.setContent {
                RigApp(fixture.model, onLogin = {}, onConfirm = { fail("No generation expected") },
                    onRegister = {}, onPurchase = { fail("No purchase expected") })
            }
            assertEquals(PROMPT_EDIT, fixture.model.state.value.quality)
            compose.onNodeWithText("Op je foto").assertIsNotSelected().assertIsEnabled()
            compose.onNodeWithText("In de video").assertIsNotSelected().assertIsNotEnabled()
            compose.onNodeWithText("Verder").assertIsNotEnabled()
            compose.onNodeWithText("Op je foto").performClick()
            fixture.awaitState { it.quality == "standard" }
            compose.onNodeWithText("Verder").assertIsEnabled()
        }
    }

    private fun exercise(refused: Boolean) {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val dir = Files.createTempDirectory(instrumentation.targetContext.cacheDir.toPath(), "prompt-edit").toFile()
        try {
            val photo = File(dir, "apple.jpg")
            val jpg = Bitmap.createBitmap(800, 800, Bitmap.Config.ARGB_8888)
            try {
                Canvas(jpg).apply {
                    drawColor(Color.WHITE)
                    drawCircle(400f, 440f, 190f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.RED })
                }
                photo.outputStream().use { assertTrue(jpg.compress(Bitmap.CompressFormat.JPEG, 93, it)) }
            } finally { jpg.recycle() }
            val video = File(dir, "table.mp4")
            instrumentation.context.assets.open("native-media-fixture.mp4").use { input ->
                video.outputStream().use { input.copyTo(it) }
            }
            val files = mutableListOf<String>()
            val submissions = AtomicInteger()
            val wallet = AtomicInteger(500)
            val reason = "The photo was rejected. No further details are available."
            val funding = if (refused) "credits" else "sponsored"
            val guard = AtomicInteger()
            NativeViewModelFixture(funding = funding, qualities = listOf("pro", PROMPT_EDIT),
                balanceCents = { wallet.get().toLong() }, assessPhoto = { _, _, _ ->
                    guard.incrementAndGet()
                    error("A generic edit does not need a pose")
                }, download = { request ->
                    if (request.url.encodedPath == "/api/native/generations/$jobId/video") video.readBytes() else null
                }) { request ->
                val path = request.url.encodedPath.removePrefix("/api/native")
                when (path) {
                    "/assets" -> {
                        val kind = requireNotNull(request.header("X-Rig-Asset-Kind"))
                        assertTrue(request.body!!.contentLength() > 128)
                        files.add(kind)
                        201 to JSONObject().put("status", "ready").put("id", "media-$kind").put("kind", kind)
                    }
                    "/generation-quotes" -> {
                        val body = request.json()
                        assertEquals(PROMPT_EDIT, body.getString("quality"))
                        assertEquals(intent, body.getString("prompt"))
                        assertEquals("media-image", body.getString("imageId"))
                        assertEquals("media-video", body.getString("videoId"))
                        assertFalse(body.has("faceId"))
                        assertFalse(body.has("angleIds"))
                        assertEquals(TEMPORARY_TRANSFER, body.getString("transferPolicy"))
                        200 to JSONObject().put("id", "quote-1").put("quality", PROMPT_EDIT)
                            .put("durationSeconds", 5).put("billedSeconds", 5).put("approvalToken", "a".repeat(43))
                            .put("idempotencyKey", "intent-1").put("funding", funding)
                            .put("priceCents", 207).put("currency", "EUR").put("transferPolicy", TEMPORARY_TRANSFER)
                    }
                    "/security" -> 200 to JSONObject().put("configured", true)
                    "/generations" -> {
                        val payload = request.json()
                        assertEquals(TEMPORARY_TRANSFER, payload.getString("transferConsent"))
                        assertEquals("quote-1", payload.getString("quoteId"))
                        if (refused) {
                            assertEquals("fixture-proof", payload.getJSONObject("verification").getString("challengeId"))
                            wallet.addAndGet(-207)
                        }
                        assertEquals(1, submissions.incrementAndGet())
                        202 to JSONObject().put("id", jobId).put("state", "queued")
                    }
                    "/generations/$jobId" -> if (refused) {
                        wallet.set(500)
                        200 to JSONObject().put("id", jobId).put("state", "failed").put("refundConfirmed", true)
                            .put("failureCode", "provider_image_rejected")
                            .put("failureReason", JSONObject().put("en", reason).put("nl", "De videodienst wees de foto af."))
                    } else 200 to JSONObject().put("id", jobId).put("state", "completed")
                    "/generations/$jobId/draft" -> 200 to JSONObject().put("available", false)
                    else -> error("Unexpected request: $path")
                }
            }.use { fixture ->
                compose.setContent {
                    val scope = rememberCoroutineScope()
                    RigApp(fixture.model, onLogin = { error("Already signed in") }, onConfirm = {
                        scope.launch {
                            if (refused) {
                                val quote = requireNotNull(fixture.model.state.value.quote)
                                val verified = JSONObject().put("challengeId", "fixture-proof")
                                fixture.model.open(fixture.model.repository.submit(quote, verified))
                            } else fixture.model.confirm(compose.activity)
                        }
                    }, onRegister = { error("Already set up") }, onPurchase = { error("No purchase") })
                }
                compose.onNodeWithText("Taal").performClick()
                compose.onNodeWithText("English").performClick()
                compose.onNodeWithText("Make a video").performClick()
                fixture.onMain { fixture.model.select(Uri.fromFile(photo), "subject") }
                fixture.awaitState { it.subject != null && !it.busy }
                fixture.onMain { fixture.model.select(Uri.fromFile(video), "motion") }
                fixture.awaitState { it.motion != null && !it.busy }
                compose.onNodeWithText("Continue").performClick()
                compose.onNodeWithText("Choose your clip.").assertIsDisplayed()
                compose.onNodeWithText("In your photo").assertDoesNotExist()
                fixture.onMain { fixture.model.timing(0, 5) }
                compose.onNodeWithText("Continue").performClick()
                compose.onNodeWithText("Dance photo check").assertDoesNotExist()
                compose.onNodeWithText("See the price").assertIsNotEnabled()
                compose.onNode(hasSetTextAction()).performTextReplacement(intent)
                compose.onNodeWithText("See the price").performClick()
                fixture.awaitState { it.quote != null && !it.busy }
                assertEquals(listOf("image", "video"), files)
                assertEquals(0, submissions.get())
                compose.onNodeWithText("€2.07").assertIsDisplayed()
                compose.onNodeWithText("Confirm and generate", ignoreCase = true).assertIsNotEnabled()
                compose.onNode(isToggleable()).performClick()
                compose.onNodeWithText("Confirm and generate", ignoreCase = true).performClick()
                if (refused) {
                    fixture.awaitState { it.job?.terminal == true && it.session?.balanceCents == 500L }
                    compose.onNodeWithText(reason).performScrollTo().assertIsDisplayed()
                    compose.onNodeWithText("Your credit has been restored.").performScrollTo().assertIsDisplayed()
                    compose.onNodeWithText("Check status").assertDoesNotExist()
                } else {
                    val result = fixture.awaitState { it.result != null }
                    assertArrayEquals(video.readBytes(), result.result!!.readBytes())
                    compose.onNodeWithText("Your video is ready.").assertIsDisplayed()
                }
                assertEquals(1, submissions.get())
                assertEquals(0, guard.get())
            }
        } finally { dir.deleteRecursively() }
    }

    private fun Request.json() = JSONObject(Buffer().also { requireNotNull(body).writeTo(it) }.readUtf8())
}
