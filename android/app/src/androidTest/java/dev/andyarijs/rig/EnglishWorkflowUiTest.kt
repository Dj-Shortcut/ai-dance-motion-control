package dev.andyarijs.rig

import android.graphics.Bitmap
import android.net.Uri
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isEnabled
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextReplacement
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import dev.andyarijs.rig.data.RigJob
import dev.andyarijs.rig.data.RigQuoteRequest
import dev.andyarijs.rig.data.TEMPORARY_TRANSFER
import dev.andyarijs.rig.media.DancePhotoAssessment
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.ByteArrayOutputStream
import java.io.File
import java.time.ZoneId
import java.util.Locale
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/** Switch the rendered app from Dutch to English. The real ViewModel receives in-process HTTP fixtures. */
@RunWith(AndroidJUnit4::class)
class EnglishWorkflowUiTest : DutchRigUiTest() {
    @get:Rule val compose = createComposeRule()

    private fun selectEnglish(fixture: NativeViewModelFixture) {
        compose.setContent {
            RigApp(fixture.model,
                onLogin = { fail("The fixture is already signed in") },
                onConfirm = { fail("A video must never be generated") },
                onRegister = { fail("No device registration") },
                onPurchase = { fail("No Play purchase") })
        }
        compose.onNodeWithText("Taal").performClick()
        compose.onNodeWithText("English").performClick()
        compose.onNodeWithText("Language").assertIsDisplayed()
    }

    @Test fun videoSelectionReferenceOptionsCropAndPlacementFollowTheSelectedLanguage() {
        val device = InstrumentationRegistry.getInstrumentation()
        val source = File.createTempFile("English-flow", ".mp4", device.targetContext.cacheDir)
        try {
            device.context.assets.open("native-media-fixture.mp4").use { input ->
                source.outputStream().use { output -> input.copyTo(output) }
            }
            NativeViewModelFixture(qualities = listOf("pro", "human-recast"), legacyConfigOnly = true, assessPhoto = { _, _, _ -> DancePhotoAssessment.FULL_BODY }) { request ->
                error("Unexpected request: ${request.url.encodedPath}")
            }.use { fixture ->
                assertEquals(listOf("pro", "human-recast"), fixture.model.state.value.config?.qualities)
                assertEquals("prompt-edit", fixture.model.state.value.quality)
                fixture.onMain { fixture.model.quality("pro") } // Restore the legacy flow with optional extra angles.
                selectEnglish(fixture)
                compose.onNodeWithText("Make a video").performClick()
                val uri = Uri.fromFile(source)
                fixture.onMain { fixture.model.select(uri, "subject") }
                fixture.awaitState { it.subject != null && !it.busy }
                fixture.onMain { fixture.model.select(uri, "motion") }
                fixture.awaitState { it.motion != null && !it.busy }
                compose.onNodeWithText("Reference video").performScrollTo().assertIsDisplayed()
                saveScreen("english-select-files")
                compose.onNodeWithText("More options  +").performScrollTo().performClick()
                compose.onNodeWithText("Face and camera angles").performScrollTo().assertIsDisplayed()
                compose.onNodeWithText("Gezicht en hoeken").assertDoesNotExist()
                saveScreen("english-more-options")
                compose.onNodeWithText("Use this frame").performScrollTo().performClick()
                fixture.awaitState { it.face != null && !it.busy }
                compose.onAllNodes(hasText("Use this frame"))[1].performScrollTo().performClick()
                fixture.awaitState { it.angles.size == 1 && !it.busy }
                compose.onNodeWithText("Angle 1").performScrollTo().assertIsDisplayed()
                saveScreen("english-reference-angles")
                compose.onNodeWithText("Crop your image").performScrollTo().performClick()
                compose.onNodeWithText("Reset").assertIsDisplayed()
                compose.waitUntil(10_000) { compose.onAllNodes(hasTestTag("rig-crop-canvas"))
                    .fetchSemanticsNodes().isNotEmpty() }
                compose.onNodeWithText("Apply crop").assertIsEnabled()
                saveScreen("english-crop")
                compose.onNodeWithText("Cancel").performClick()
                compose.onNodeWithText("Continue").assertIsEnabled().performClick()
                compose.onNodeWithText("Where should your video take place?").assertIsDisplayed()
                compose.waitUntil(10_000) { compose.onAllNodes(hasContentDescription("Selected image"), useUnmergedTree = true)
                    .fetchSemanticsNodes().size >= 2 }
                saveScreen("english-placement")
                compose.onNodeWithText("In the video").performScrollTo().performClick()
                compose.onNodeWithText("the person in your photo", substring = true).performScrollTo().assertIsDisplayed()
                saveScreen("english-recast-scene")
                compose.onNodeWithText("Continue").performClick()
                compose.onNodeWithText("More options  +").performScrollTo().performClick()
                compose.onNodeWithText("Crop your image").performScrollTo().performClick()
                compose.waitUntil(15_000) {
                    compose.onAllNodes(hasText("Frame my portrait")).fetchSemanticsNodes().isNotEmpty()
                }
                compose.onNodeWithText("Frame my portrait").assertIsDisplayed().performClick()
                // The synthetic clip contains only colour blocks. Manual crop stays usable.
                compose.waitUntil(30_000) {
                    compose.onAllNodes(hasText("Drag the corners to frame your portrait.")).fetchSemanticsNodes().isNotEmpty()
                }
                compose.onNodeWithText("Apply crop").assertIsEnabled()
                saveScreen("english-recast-portrait")
                compose.onNodeWithText("Cancel").performClick()
                compose.onNodeWithText("‹  Back").performScrollTo().performClick()
                compose.onNodeWithText("In your photo").performScrollTo().performClick()
                compose.onNodeWithText("Continue").performClick()
                compose.onNodeWithText("Make it yours.").assertIsDisplayed()
            }
        } finally { source.delete() }
    }

    @Test fun proDanceBriefFor23SecondsShowsPartialBodyAdviceAndBothChoicesInEnglish() {
        val device = InstrumentationRegistry.getInstrumentation()
        val cache = device.targetContext.cacheDir
        val photo = File.createTempFile("english-portrait", ".jpg", cache)
        val motion = File.createTempFile("english-motion", ".mp4", cache)
        try {
            val bitmap = Bitmap.createBitmap(320, 480, Bitmap.Config.ARGB_8888)
            try {
                photo.outputStream().use { check(bitmap.compress(Bitmap.CompressFormat.JPEG, 90, it)) }
            } finally { bitmap.recycle() }
            device.context.assets.open("motion-23s.mp4").use { input ->
                motion.outputStream().use { output -> input.copyTo(output) }
            }
            // Reproduce the tester's partial-body result deterministically. Media inspection,
            // fragment length, language selector, editor, navigation and pricing gate are real.
            NativeViewModelFixture(assessPhoto = { _, _, _ -> DancePhotoAssessment.PARTIAL_BODY }) { request ->
                error("Unexpected request: ${request.url.encodedPath}")
            }.use { fixture ->
                fixture.onMain { fixture.model.quality("pro") } // Resume the legacy motion flow.
                selectEnglish(fixture)
                compose.onNodeWithText("Make a video").performClick()
                fixture.onMain { fixture.model.select(Uri.fromFile(photo), "subject") }
                fixture.awaitState { it.subject != null && !it.busy }
                fixture.onMain { fixture.model.select(Uri.fromFile(motion), "motion") }
                val selected = fixture.awaitState { it.motion != null && !it.busy }
                assertEquals(23, selected.duration)
                compose.onNodeWithText("Continue").performClick()
                compose.onNodeWithText("In your photo").performClick()
                compose.onNodeWithText("Continue").performClick()

                compose.onNodeWithText("Make it yours.").assertIsDisplayed()
                compose.onNodeWithText("Dance photo check").performScrollTo().assertIsDisplayed()
                compose.onNodeWithText("The pose is hard to see. Choose an image showing one person from head to toe, with both hands in view.")
                    .performScrollTo().assertIsDisplayed()
                val placeholder = "Who is in the scene, what do they do, and what stays the same?"
                compose.onNodeWithText(placeholder).performScrollTo().assertIsDisplayed()
                saveScreen("english-pro-23s-advice")
                compose.onNodeWithText("Motion · Pro").performScrollTo().assertIsDisplayed()
                compose.onNodeWithText("Try a short preview first").performScrollTo().assertIsDisplayed()
                compose.onNodeWithText("5-second preview, charged separately.").performScrollTo().performClick()
                assertEquals(true, fixture.model.state.value.trial)
                compose.onNodeWithText("Your full clip").performScrollTo().assertIsDisplayed()
                compose.onNodeWithText("23 seconds · price shown after preparation").performScrollTo().performClick()
                assertEquals(false, fixture.model.state.value.trial)
                compose.onNodeWithText("More options  +").performScrollTo().assertIsDisplayed()
                val price = compose.onNodeWithText("See the price")
                price.assertIsDisplayed().assertIsNotEnabled()
                for (dutch in listOf("Fotocheck voor dans", "De houding is niet goed te zien",
                    "Wie zie je", "Beweging · Pro", "Eerst een proefje", "5 seconden",
                    "Je volledige fragment", "23 seconden", "Meer opties", "Bekijk de prijs")) {
                    compose.onNodeWithText(dutch, substring = true).assertDoesNotExist()
                }
                saveScreen("english-pro-23s-choices")
                compose.onNode(hasSetTextAction()).performScrollTo().performTextReplacement("Keep the original movement.")
                price.assertIsEnabled()
            }
        } finally { photo.delete(); motion.delete() }
    }

    private fun saveScreen(name: String) {
        compose.waitForIdle()
        val device = InstrumentationRegistry.getInstrumentation()
        device.waitForIdleSync()
        // Compose idles before Android has finished animating its separate dialog windows.
        // Capture after they are drawn, including popups that replace another dialog.
        android.os.SystemClock.sleep(500)
        val image = requireNotNull(device.uiAutomation.takeScreenshot())
        try {
            File(device.targetContext.cacheDir, "$name.png").outputStream().use {
                check(image.compress(Bitmap.CompressFormat.PNG, 100, it))
            }
        } finally { image.recycle() }
    }

    @Test fun testerCodeShowsEnglishValidationAndReceiptWithoutRealCredit() {
        val redemptions = AtomicInteger()
        NativeViewModelFixture { request ->
            check(request.method == "POST" && request.url.encodedPath == "/api/native/tester-credit-codes/redeem")
            redemptions.incrementAndGet()
            200 to JSONObject().put("recorded", true).put("state", "redeemed").put("amountCents", 500)
                .put("currency", "EUR").put("replayed", false).put("automaticReload", false)
        }.use { fixture ->
            selectEnglish(fixture)
            compose.onNodeWithText("Account").performClick()
            compose.onNodeWithText("Use a test code").assertIsDisplayed().performClick()
            val input = compose.onNodeWithTag("rig-test-code-input")
            input.performTextReplacement("RIG-123")
            compose.onNodeWithText("Redeem test credit").performClick()
            compose.onNodeWithText("Paste the full RIG test code.").assertIsDisplayed()
            saveScreen("english-test-code")
            assertEquals(0, redemptions.get())
            input.performTextReplacement("RIG-" + "AB12".repeat(8))
            compose.onNodeWithText("Redeem test credit").performClick()
            compose.waitUntil(10_000) { fixture.model.testerCredits.state.value?.balanceConfirmed == true }
            compose.onNodeWithText("Your test credit has been added. Your current balance is shown at the top.").assertIsDisplayed()
            saveScreen("english-credit-receipt")
            assertEquals(1, redemptions.get())
        }
    }

    @Test fun restoredDraftShowsEnglishDurationConsentAndPriceAndKeepsTheUsersOwnPrompt() {
        // This is Dutch because the user typed it. Changing UI language must preserve the prompt.
        val prompt = "Gezicht en hoeken"
        val returnQuote = CountDownLatch(1)
        val selection = RigQuoteRequest("image-fixture", "motion-fixture", quality = "human-recast", prompt = prompt)
        NativeViewModelFixture(qualities = listOf("pro", "human-recast"), setupStore = { store ->
            val user = requireNotNull(store.session()).userId
            store.write("draft-$user", JSONObject().put("step", 3).put("duration", 10).put("quality", "human-recast")
                .put("prompt", prompt).put("keepSound", true).put("expiresAt", System.currentTimeMillis() + 60_000)
                .put("fullRequest", selection.toJson()))
        }) { request ->
            when (request.url.encodedPath) {
                "/api/native/generation-quotes" -> {
                    check(returnQuote.await(20, TimeUnit.SECONDS)) { "The UI did not finish checking the price stage" }
                    200 to JSONObject().put("id", "quote-fixture")
                        .put("idempotencyKey", "intent-fixture").put("approvalToken", "a".repeat(43))
                        .put("currency", "EUR").put("priceCents", 125).put("durationSeconds", 10)
                        .put("billedSeconds", 10).put("quality", "human-recast").put("outputResolution", "1080P")
                        .put("transferPolicy", TEMPORARY_TRANSFER).put("expiresAt", System.currentTimeMillis() + 60_000)
                }
                "/api/native/security" -> 200 to JSONObject().put("configured", true)
                else -> error("Unexpected request: ${request.url.encodedPath}")
            }
        }.use { fixture ->
            selectEnglish(fixture)
            compose.onNodeWithText(prompt).assertIsDisplayed()
            compose.onNodeWithText("10 seconds", substring = true).performScrollTo().assertIsDisplayed()
            compose.onNodeWithText("See the price").assertIsEnabled().performClick()
            try {
                fixture.awaitState { it.busy && it.stage == "Je volledige video berekenen" }
                compose.onNodeWithText("Calculating the price for your full video").assertIsDisplayed()
            } finally { returnQuote.countDown() }
            fixture.awaitState { it.quote != null && !it.busy }
            compose.onNodeWithText("€1.25").assertIsDisplayed()
            compose.onNodeWithText("10.0 seconds").assertIsDisplayed()
            compose.onNodeWithText("24 hours", substring = true).performScrollTo().assertIsDisplayed()
            saveScreen("english-price-consent")
            val confirm = compose.onNodeWithText("Confirm and generate", ignoreCase = true)
            confirm.assertIsNotEnabled()
            compose.onNode(isToggleable()).performClick()
            confirm.assertIsEnabled()
            assertEquals(prompt, fixture.model.state.value.prompt)
        }
    }

    @Test fun recordedPlayReceiptAndRecoveryActionAreEnglishWithoutOpeningCheckout() {
        val account = "a".repeat(64)
        val play = JSONObject().put("enabled", false).put("recoveryReady", true).put("mode", "test")
            .put("currency", "EUR").put("accountId", account).put("products", JSONArray().put(
                JSONObject().put("productId", "rig_credit_5").put("creditsCents", 500).put("priceCents", 749)))
        NativeViewModelFixture(funding = "owner-provider", playConfig = play) { request ->
            when (request.url.encodedPath) {
                "/api/native/provider-balance" -> {
                    val now = System.currentTimeMillis()
                    200 to JSONObject().put("availableUsdMicros", 12_340_000).put("currency", "USD")
                        .put("fetchedAt", now).put("expiresAt", now + 30_000)
                }
                "/api/native/payments/google-play/status" -> 200 to JSONObject().put("intent", JSONObject()
                    .put("accountId", account).put("productId", "rig_credit_5").put("creditsCents", 500)
                    .put("state", "credited").put("consumed", true).put("recoveryPending", false))
                else -> error("Unexpected request: ${request.url.encodedPath}")
            }
        }.use { fixture ->
            selectEnglish(fixture)
            compose.waitUntil(10_000) { fixture.model.billing.state.value.message.contains("test is afgerond") }
            compose.onNodeWithText("You’ll see the estimated Fal cost before you confirm.").performScrollTo().assertIsDisplayed()
            compose.onNodeWithText("Account").performClick()
            compose.onNodeWithTag("rig-account-play-test").performClick()
            compose.onNodeWithText("€5.00 in test credit has been added. Your test is complete.").assertIsDisplayed()
            compose.onNodeWithText("Check purchase status").assertIsDisplayed()
            saveScreen("english-play-billing")
            assertEquals(0, fixture.model.billing.state.value.packages.size)
        }
    }

    @Test fun existingFailedVideoChangesLanguageWhileOpen() {
        val workerReason = "De videodienst herkende geen persoon op je referentiefoto. Kies een foto waarop de persoon duidelijk zichtbaar is."
        NativeViewModelFixture { request ->
            check(request.method == "GET" && request.url.encodedPath == "/api/native/generations/recent")
            200 to JSONObject().put("id", "job-fixture").put("state", "failed").put("finalizationConfirmed", true)
                .put("failureCode", "provider_subject_not_detected").put("error", workerReason)
        }.use { fixture ->
            selectEnglish(fixture)
            compose.onNodeWithText("My videos").performClick()
            fixture.awaitState { it.history.size == 1 && !it.busy }
            compose.onNodeWithText("Video · Failed", ignoreCase = true).performClick()
            compose.onNodeWithText("reference photo", substring = true, ignoreCase = true).assertIsDisplayed()
            compose.onNodeWithText(workerReason).assertDoesNotExist()
            compose.onNodeWithText("Make another").assertIsDisplayed()
            saveScreen("english-failed-video")
            compose.onNodeWithText("Language").performClick()
            compose.onNodeWithText("Nederlands").performClick()
            compose.onNodeWithText(workerReason).assertIsDisplayed()
            assertEquals("job-fixture", fixture.model.state.value.job?.id)
        }
    }

    @Test fun cachedQueuedVideoOpensAfterAHistoryRefreshFails() {
        val jobId = "history-queued"
        val historyReads = AtomicInteger()
        val unavailable = "Status is temporarily unavailable. RIG will automatically check your existing video request again."
        NativeViewModelFixture { request ->
            check(request.method == "GET")
            when (request.url.encodedPath) {
                "/api/native/generations/recent" -> if (historyReads.incrementAndGet() == 1)
                    200 to JSONObject().put("job", JSONObject().put("id", jobId).put("state", "queued"))
                else 503 to JSONObject().put("error", "Status is tijdelijk niet beschikbaar.")
                "/api/native/generations/$jobId" -> 200 to JSONObject().put("id", jobId).put("state", "failed")
                    .put("finalizationConfirmed", true).put("failureCode", "provider_subject_not_detected")
                else -> error("Unexpected request: ${request.url.encodedPath}")
            }
        }.use { fixture ->
            selectEnglish(fixture)
            compose.onNodeWithText("My videos").performClick()
            fixture.awaitState { it.history.singleOrNull()?.id == jobId && !it.busy }
            compose.onNodeWithText("‹  Back").performClick()
            compose.onNodeWithText("My videos").performClick()
            fixture.awaitState { it.showHistory && it.error != null && !it.busy }
            compose.onNodeWithText(unavailable).assertIsDisplayed()
            compose.onNodeWithText("Check the status of your latest video.").assertIsDisplayed()
            compose.onNodeWithText("View details").assertIsDisplayed()
            compose.onNodeWithText("Video · Queued").assertIsDisplayed()
            saveScreen("english-history-status-unavailable")
            compose.onNodeWithText("Video · Queued").performClick()
            fixture.awaitState { it.job?.id == jobId && !it.showHistory }
            compose.onNodeWithText(unavailable).assertDoesNotExist()
            fixture.awaitState { it.job?.terminal == true }
            compose.onNodeWithText("Failed").assertIsDisplayed()
            compose.onNodeWithText("reference photo", substring = true, ignoreCase = true).assertIsDisplayed()
            compose.onNodeWithText(unavailable).assertDoesNotExist()
            saveScreen("english-history-status-restored")
        }
    }

    @Test fun newDraftOnOlderRelayLetsTheTesterChooseAnOfferedRouteAndSeeItsPrice() {
        val device = InstrumentationRegistry.getInstrumentation()
        val photo = File.createTempFile("choice", ".jpg", device.targetContext.cacheDir)
        val video = File.createTempFile("choice", ".mp4", device.targetContext.cacheDir)
        try {
            photo.writeBytes(fixturePhoto())
            device.context.assets.open("native-media-fixture.mp4").use { input -> video.outputStream().use(input::copyTo) }
            val uploaded = mutableListOf<String>()
            val offered = listOf("pro", "human-recast")
            NativeViewModelFixture(qualities = offered, legacyConfigOnly = true, assessPhoto = { _, _, _ -> DancePhotoAssessment.FULL_BODY }) { request ->
                when (request.url.encodedPath) {
                    "/api/native/assets" -> {
                        val kind = requireNotNull(request.header("X-Rig-Asset-Kind"))
                        check(request.method == "POST" && requireNotNull(request.body).contentLength() > 128)
                        uploaded.add(kind)
                        201 to JSONObject().put("kind", kind).put("status", "ready").put("id", "uploaded-$kind")
                    }
                    "/api/native/generation-quotes" -> {
                        val body = JSONObject(okio.Buffer().also { requireNotNull(request.body).writeTo(it) }.readUtf8())
                        assertEquals("pro", body.getString("quality"))
                        assertEquals("uploaded-image", body.getString("imageId"))
                        assertEquals("uploaded-video", body.getString("videoId"))
                        assertEquals("Follow the movement.", body.getString("prompt"))
                        201 to JSONObject().put("id", "legacy-price").put("idempotencyKey", "intent-1")
                            .put("approvalToken", "a".repeat(43)).put("priceCents", 200).put("currency", "EUR")
                            .put("durationSeconds", 9).put("billedSeconds", 9).put("quality", "pro")
                    }
                    "/api/native/security" -> 200 to JSONObject().put("configured", true)
                    else -> error("No generation is allowed: ${request.url.encodedPath}")
                }
            }.use { fixture ->
                selectEnglish(fixture)
                compose.onNodeWithText("Make a video").performClick()
                fixture.onMain { fixture.model.select(Uri.fromFile(photo), "subject") }
                fixture.awaitState { it.subject != null && !it.busy }
                fixture.onMain { fixture.model.select(Uri.fromFile(video), "motion") }
                fixture.awaitState { it.motion != null && !it.busy }
                compose.onNodeWithText("Continue").performClick()
                compose.onNodeWithText("Continue").assertIsNotEnabled()
                compose.onNodeWithText("In your photo").assertIsEnabled().performClick()
                compose.onNodeWithText("Continue").assertIsEnabled().performClick()
                compose.onNode(hasSetTextAction()).performScrollTo().performTextReplacement("Follow the movement.")
                compose.onNodeWithText("See the price").performClick()
                compose.waitUntil(90_000) { fixture.model.state.value.run { !busy && (quote != null || error != null) } }
                assertEquals(null, fixture.model.state.value.error)
                assertEquals(listOf("image", "video"), uploaded)
                compose.onNodeWithText("€2.00").assertIsDisplayed()
                saveScreen("tester-legacy-route-quote")
            }
        } finally { photo.delete(); video.delete() }
    }

    @Test fun historyAutomaticallyRecoversTheOriginalJobAndItsRefund() {
        val jobId = "tester-original"
        val historyReads = AtomicInteger()
        val statusReads = AtomicInteger()
        val balance = AtomicInteger(300)
        NativeViewModelFixture(balanceCents = { balance.get().toLong() }) { request ->
            check(request.method == "GET")
            when (request.url.encodedPath) {
                "/api/native/generations/recent" -> if (historyReads.incrementAndGet() == 1)
                    503 to JSONObject() else 200 to JSONObject().put("id", jobId).put("state", "queued")
                "/api/native/generations/$jobId" -> if (statusReads.incrementAndGet() == 1)
                    503 to JSONObject() else {
                    balance.set(500)
                    200 to JSONObject().put("id", jobId).put("state", "failed")
                        .put("refundConfirmed", true).put("failureCode", "generation_capacity")
                }
                else -> error("Unexpected request: ${request.url.encodedPath}")
            }
        }.use { fixture ->
            selectEnglish(fixture)
            compose.onNodeWithText("My videos").performClick()
            fixture.awaitState { it.showHistory && it.error != null && !it.busy }
            compose.onNodeWithText("RIG will automatically check", substring = true).assertIsDisplayed()
            fixture.awaitState { it.history.singleOrNull()?.terminal == true && it.session?.balanceCents == 500L }
            compose.onNodeWithText("Video · Failed").performClick()
            compose.onNodeWithText("Choose a shorter clip", substring = true).assertIsDisplayed()
            compose.onNodeWithText("credit has been restored", substring = true, ignoreCase = true).assertIsDisplayed()
            assertEquals(jobId, fixture.model.state.value.job?.id)
            assertEquals(2, statusReads.get())
            saveScreen("tester-failure-restored")
        }
    }

    @Test fun interruptedStatusResumesToADecodableVideoWithoutResubmitting() {
        val id = UUID.randomUUID().toString()
        val reads = AtomicInteger()
        val recording = InstrumentationRegistry.getInstrumentation().context.assets.open("native-media-fixture.mp4").use { it.readBytes() }
        NativeViewModelFixture(download = { request ->
            if (request.method == "GET" && request.url.encodedPath == "/api/native/generations/$id/video") recording else null
        }) { request ->
            check(request.method == "GET")
            when (request.url.encodedPath) {
                "/api/native/generations/$id" -> if (reads.incrementAndGet() == 1)
                    503 to JSONObject() else 200 to JSONObject().put("id", id).put("state", "completed")
                "/api/native/generations/$id/draft" -> 200 to JSONObject().put("available", false)
                else -> error("Unexpected request: ${request.url.encodedPath}")
            }
        }.use { fixture ->
            selectEnglish(fixture)
            fixture.onMain { fixture.model.open(RigJob(id, "queued", null, JSONObject())) }
            fixture.awaitState { it.error != null && it.job?.id == id }
            fixture.onMain { fixture.model.pause() }
            fixture.onMain { fixture.model.resume() }
            val ready = fixture.awaitState { it.result != null }
            val file = requireNotNull(ready.result)
            val decoder = android.media.MediaMetadataRetriever()
            try {
                decoder.setDataSource(file.absolutePath)
                check(requireNotNull(decoder.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_DURATION)).toLong() > 0)
                requireNotNull(decoder.getFrameAtTime(0)).recycle()
            } finally { decoder.release() }
            assertEquals(id, ready.job?.id)
            assertEquals(2, reads.get())
            compose.onNodeWithText("Your video is ready.").assertIsDisplayed()
            saveScreen("tester-video-restored")
        }
    }

    private fun fixturePhoto(): ByteArray {
        val bitmap = Bitmap.createBitmap(360, 480, Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(android.graphics.Color.BLUE)
        return try {
            ByteArrayOutputStream().use { bytes ->
                check(bitmap.compress(Bitmap.CompressFormat.JPEG, 90, bytes))
                bytes.toByteArray()
            }
        } finally { bitmap.recycle() }
    }

    @Test fun generatedCharacterPhotoAndEditDialogsExplainTheirActionsInEnglish() {
        NativeViewModelFixture(startPhoto = fixturePhoto()) { request ->
            error("Unexpected request: ${request.url.encodedPath}")
        }.use { fixture ->
            selectEnglish(fixture)
            compose.onNodeWithText("Make a video").performClick()
            fixture.awaitState { it.startPhotoOffer.canCreate && !it.busy }
            compose.onNodeWithText("Create a character").performScrollTo().performClick()
            compose.onNodeWithText("OpenAI", substring = true).assertIsDisplayed()
            compose.onNodeWithTag("rig-start-photo-description").performTextReplacement("A singer on stage")
            saveScreen("english-create-character")
            compose.onNodeWithText("Create photo").assertIsEnabled().performClick()
            fixture.awaitState { it.startPhotoPreview != null && !it.busy }
            compose.waitUntil(10_000) { compose.onAllNodes(hasText("Use this photo") and isEnabled())
                .fetchSemanticsNodes().isNotEmpty() }
            compose.onNodeWithText("Review your starting photo").assertIsDisplayed()
            saveScreen("english-review-photo")
            compose.onNodeWithText("Use this photo").performClick()
            fixture.awaitState { it.subject != null && it.startPhotoPreview == null }
            compose.onNodeWithText("Edit my photo").performScrollTo().performClick()
            compose.onNodeWithTag("rig-start-photo-description").performTextReplacement("Brighten the photo")
            compose.onNodeWithText("Apply edits").assertIsEnabled()
            saveScreen("english-edit-photo")
            compose.onNodeWithTag("rig-start-photo-description").performTextReplacement("crop")
            compose.onNodeWithText("Drag the corners", substring = true).assertIsDisplayed()
            compose.onNodeWithText("Adjust crop").assertIsEnabled()
        }
    }

    @Test fun privacyDeletionAndReceiptAreEnglishAndKeepTheAccountSignedIn() {
        NativeViewModelFixture { request ->
            check(request.url.encodedPath == "/api/native/account-deletion-requests")
            if (request.method == "GET") 200 to JSONObject().put("requests", JSONArray()).put("limit", 20)
            else 201 to JSONObject().put("id", UUID.randomUUID().toString()).put("type", "account-deletion")
                .put("status", "pending").put("createdAt", System.currentTimeMillis()).put("replayed", false)
                .put("actionPerformed", false).put("acknowledgement", "Je verzoek is ontvangen.")
        }.use { fixture ->
            selectEnglish(fixture)
            compose.onNodeWithText("Account").performClick()
            compose.onNodeWithText("Privacy and data").assertIsDisplayed()
            saveScreen("english-account")
            compose.onNodeWithText("Privacy and data").performClick()
            compose.onNodeWithText("Privacy policy").assertIsDisplayed()
            saveScreen("english-privacy")
            compose.onNodeWithTag("rig-delete-account").performClick()
            fixture.awaitState { it.accountRequest != null && !it.accountRequest.busy }
            compose.onNodeWithText("We’ll keep any records the law requires.").assertIsDisplayed()
            saveScreen("english-deletion-request")
            compose.onNodeWithText("Send deletion request").performClick()
            fixture.awaitState { it.accountRequest?.receipt != null && !it.accountRequest.busy }
            compose.onNodeWithTag("rig-request-receipt").assertIsDisplayed()
            compose.onNodeWithText("Your account has not been deleted yet.", substring = true).assertIsDisplayed()
            saveScreen("english-deletion-receipt")
            compose.onNodeWithText("Close").performClick()
            compose.onNodeWithText("Account").assertIsDisplayed()
        }
    }

    @Test fun finishedPreviewCanBeReportedAndContinuedWithTheSameFullClipInEnglish() {
        val recording = InstrumentationRegistry.getInstrumentation().context.assets
            .open("native-media-fixture.mp4").use { it.readBytes() }
        val photo = fixturePhoto()
        val id = UUID.randomUUID().toString()
        val draftId = UUID.randomUUID().toString()
        val draft = RigQuoteRequest(UUID.randomUUID().toString(), UUID.randomUUID().toString(), "pro", "A singer on stage.")
        val assetPath = "/video-drafts/$draftId/assets/"
        val draftReads = AtomicInteger()
        NativeViewModelFixture(download = { request ->
            when (request.url.encodedPath.removePrefix("/api/native")) {
                "/generations/$id/video", assetPath + draft.videoId -> recording
                assetPath + draft.imageId -> photo
                else -> null
            }
        }) { request ->
            when (request.url.encodedPath.removePrefix("/api/native")) {
                "/generations/recent" -> 200 to JSONObject().put("id", id).put("state", "completed")
                "/generations/$id/draft" -> if (draftReads.incrementAndGet() == 1) 503 to JSONObject()
                    else 200 to JSONObject().put("available", true).put("selectedSeconds", 9)
                        .put("request", draft.toJson()).put("assets", JSONObject().put("video",
                            JSONObject().put("path", "/api" + assetPath + draft.videoId)))
                else -> error("Unexpected request: ${request.url.encodedPath}")
            }
        }.use { fixture ->
            selectEnglish(fixture)
            compose.onNodeWithText("My videos").performClick()
            fixture.awaitState { it.history.isNotEmpty() && !it.busy }
            compose.onNodeWithText("Video · Ready").performClick()
            fixture.awaitState { it.result != null && it.draftLookupFailed }
            compose.onNodeWithText("Your video is ready.").assertIsDisplayed()
            compose.onNodeWithText("Check for the full clip again").performScrollTo().performClick()
            fixture.awaitState { it.fullAvailable && !it.busy }
            compose.onNodeWithText("Make the full video").assertIsDisplayed()
            compose.onNodeWithText("Save").performScrollTo().assertIsDisplayed()
            saveScreen("english-finished-preview")
            compose.onNodeWithTag("rig-report-video").performScrollTo().performClick()
            compose.onNodeWithText("Choose a reason").performClick()
            compose.onNodeWithText("Violence").assertIsDisplayed()
            compose.onNodeWithText("Something else").performClick()
            compose.onNodeWithText("Send report").assertIsEnabled()
            saveScreen("english-report-video")
            compose.onNodeWithText("Cancel").performClick()
            compose.onNodeWithText("Make the full video").performClick()
            fixture.awaitState { it.step == 3 && it.subject != null && !it.busy }
            compose.onNodeWithText(draft.prompt).assertIsDisplayed()
            compose.onNodeWithText("9 seconds · price shown after preparation").performScrollTo().assertIsDisplayed()
            compose.onNodeWithText("See the price").assertIsEnabled()
            saveScreen("english-full-continuation")
        }
    }

    @Test fun emptyHistoryAndLiveJobStatesArePresentedAsEnglishStatuses() {
        val utc = ZoneId.of("UTC")
        val englishDate = requireNotNull(historyDate("2026-11-27T13:30:00Z", Locale.US, utc))
        check(englishDate.contains("Nov") && englishDate.contains("2026"))
        assertEquals(englishDate, historyDate(java.time.Instant.parse("2026-11-27T13:30:00Z").toEpochMilli(), Locale.US, utc))
        assertEquals(null, historyDate("Datum niet bekend", Locale.US, utc))
        assertEquals(null, historyDate(java.time.Instant.MAX.toString(), Locale.US, utc))
        NativeViewModelFixture { request ->
            when (request.url.encodedPath.removePrefix("/api/native")) {
                "/generations/recent" -> 200 to JSONObject().put("job", JSONObject.NULL)
                "/generations/current" -> 200 to JSONObject().put("id", "current").put("state", "unknown")
                else -> error("Unexpected request: ${request.url.encodedPath}")
            }
        }.use { fixture ->
            selectEnglish(fixture)
            compose.onNodeWithText("My videos").performClick()
            fixture.awaitState { it.showHistory && !it.busy }
            compose.onNodeWithText("You haven’t made any videos yet.").assertIsDisplayed()
            saveScreen("english-empty-history")
            val labels = mapOf("submitting" to "Submitting", "queued" to "Queued", "processing" to "Generating",
                "needs_review" to "Under review", "unknown" to "Checking status", "canceled" to "Canceled")
            for ((wire, label) in labels) {
                fixture.onMain { fixture.model.open(RigJob.fromJson(JSONObject().put("id", "current").put("state", wire))) }
                compose.onNodeWithText(label).assertIsDisplayed()
                if (wire == "queued") saveScreen("english-queued")
            }
        }
    }

    @Test fun platformResourcesAndAccessibilityFollowTheInAppLanguage() {
        compose.setContent {
            RigLanguageScope {
                androidx.compose.foundation.layout.Column {
                    RigLanguageMenu()
                    val cancel = androidx.compose.ui.res.stringResource(android.R.string.cancel)
                    val language = androidx.compose.ui.platform.LocalConfiguration.current.locales[0].language
                    androidx.compose.material3.Text("$language · $cancel")
                }
            }
        }
        compose.onNodeWithText("nl · Annuleren", ignoreCase = true).assertIsDisplayed()
        compose.onNodeWithText("Taal").performClick()
        compose.onNodeWithText("English").performClick()
        compose.onNodeWithText("en · Cancel", ignoreCase = true).assertIsDisplayed()
    }
}
