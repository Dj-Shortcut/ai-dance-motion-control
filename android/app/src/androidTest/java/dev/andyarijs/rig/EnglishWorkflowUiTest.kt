package dev.andyarijs.rig

import android.graphics.Bitmap
import android.net.Uri
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextEquals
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
            compose.onNodeWithText("Use a code").assertIsDisplayed().performClick()
            val input = compose.onNodeWithTag("rig-test-code-input")
            input.performTextReplacement("RIG-123")
            compose.onNodeWithText("Redeem test credit").performClick()
            compose.onNodeWithText("Paste the full RIG test code.").assertIsDisplayed()
            compose.saveScreen("english-test-code")
            assertEquals(0, redemptions.get())
            input.performTextReplacement("RIG-" + "AB12".repeat(8))
            compose.onNodeWithText("Redeem test credit").performClick()
            compose.waitUntil(10_000) { fixture.model.testerCredits.state.value?.balanceConfirmed == true }
            compose.onNodeWithText("Your credit has been added. Your current balance is shown at the top.").assertIsDisplayed()
            compose.saveScreen("english-credit-receipt")
            assertEquals(1, redemptions.get())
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
            compose.onNodeWithTag("rig-owner-balance").assertIsDisplayed()
            compose.onNodeWithText("Account").performClick()
            compose.onNodeWithTag("rig-account-play-test").performClick()
            compose.onNodeWithText("€5.00 in test credit has been added. Your test is complete.").assertIsDisplayed()
            compose.onNodeWithText("Check purchase status").assertIsDisplayed()
            compose.saveScreen("english-play-billing")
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
            compose.onNodeWithText("Another one").assertIsDisplayed()
            compose.onNodeWithText("Your video did not work").assertIsDisplayed()
            compose.saveScreen("english-failed-video")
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
            compose.saveScreen("english-history-status-unavailable")
            compose.onNodeWithText("Video · Queued").performClick()
            fixture.awaitState { it.job?.id == jobId && !it.showHistory }
            compose.onNodeWithText(unavailable).assertDoesNotExist()
            fixture.awaitState { it.job?.terminal == true }
            compose.onNodeWithText("Failed").assertIsDisplayed()
            compose.onNodeWithText("reference photo", substring = true, ignoreCase = true).assertIsDisplayed()
            compose.onNodeWithText(unavailable).assertDoesNotExist()
            compose.saveScreen("english-history-status-restored")
        }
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
            compose.onNodeWithText("Your credit has been restored.").assertIsDisplayed()
            assertEquals(jobId, fixture.model.state.value.job?.id)
            assertEquals(2, statusReads.get())
            compose.saveScreen("tester-failure-restored")
        }
    }

    @Test fun timeoutShowsTheReasonAndOnlyConfirmedCreditInEachLanguage() {
        val id = "timeout-original"
        val balance = AtomicInteger(0)
        val confirm = CountDownLatch(1)
        val failed = JSONObject().put("id", id).put("state", "failed").put("failureCode", "provider_timeout")
        NativeViewModelFixture(balanceCents = { balance.get().toLong() }) { request ->
            check(request.method == "GET" && request.url.encodedPath == "/api/native/generations/$id")
            check(confirm.await(20, TimeUnit.SECONDS))
            balance.set(500)
            200 to JSONObject(failed.toString()).put("refundConfirmed", true)
        }.use { fixture ->
            selectEnglish(fixture)
            fixture.onMain { fixture.model.open(RigJob.fromJson(failed)) }
            try {
                compose.onNodeWithText("Your video will appear here").assertDoesNotExist()
                compose.onNodeWithText("Processing stopped because it timed out.").performScrollTo().assertIsDisplayed()
                compose.onNodeWithText("RIG is checking your credit refund.").performScrollTo().assertIsDisplayed()
                compose.onNodeWithText("Your credit has been restored.").assertDoesNotExist()
                compose.onNodeWithText("Another one").assertDoesNotExist()
            } finally { confirm.countDown() }
            fixture.awaitState { it.job?.terminal == true && it.balanceVideos == 2L }
            compose.onNodeWithText("Your credit has been restored.").performScrollTo().assertIsDisplayed()
            compose.onNodeWithText("Another one").assertIsEnabled()
            compose.onNodeWithText("Language").performClick()
            compose.onNodeWithText("Français").performClick()
            compose.onNodeWithText("Le traitement a été interrompu car le délai a expiré.").performScrollTo().assertIsDisplayed()
            compose.onNodeWithText("Votre crédit a été restitué.").performScrollTo().assertIsDisplayed()
            compose.onNodeWithText("Langue").performClick()
            compose.onNodeWithText("Nederlands").performClick()
            compose.onNodeWithText("De verwerking werd afgebroken omdat de tijd verstreken was.").performScrollTo().assertIsDisplayed()
            compose.onNodeWithText("Je tegoed is teruggezet.").performScrollTo().assertIsDisplayed()
            compose.saveScreen("timeout-restored")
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
            compose.onNodeWithText("Your video is ready").assertIsDisplayed()
            compose.onNodeWithText("Save video").performScrollTo().assertIsDisplayed()
            compose.saveScreen("tester-video-restored")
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
            compose.onNodeWithText("Bring your photo to life").assertIsDisplayed()
            fixture.awaitState { it.startPhotoOffer.canCreate && !it.busy }
            compose.onNodeWithText("Create a character").performScrollTo().performClick()
            compose.onNodeWithText("OpenAI", substring = true).assertIsDisplayed()
            compose.onNodeWithTag("rig-start-photo-description").performTextReplacement("A singer on stage")
            compose.saveScreen("english-create-character")
            compose.onNodeWithText("Create photo").assertIsEnabled().performClick()
            fixture.awaitState { it.startPhotoPreview != null && !it.busy }
            compose.waitUntil(10_000) { compose.onAllNodes(hasText("Use this photo") and isEnabled())
                .fetchSemanticsNodes().isNotEmpty() }
            compose.onNodeWithText("Review your starting photo").assertIsDisplayed()
            compose.saveScreen("english-review-photo")
            compose.onNodeWithText("Use this photo").performClick()
            fixture.awaitState { it.subject != null && it.startPhotoPreview == null }
            compose.onNodeWithText("Edit my photo").performScrollTo().performClick()
            compose.onNodeWithTag("rig-start-photo-description").performTextReplacement("Brighten the photo")
            compose.onNodeWithText("Apply edits").assertIsEnabled()
            compose.saveScreen("english-edit-photo")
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
            compose.saveScreen("english-account")
            compose.onNodeWithText("Privacy and data").performClick()
            compose.onNodeWithText("Privacy policy").assertIsDisplayed()
            compose.saveScreen("english-privacy")
            compose.onNodeWithTag("rig-delete-account").performClick()
            fixture.awaitState { it.accountRequest != null && !it.accountRequest.busy }
            compose.onNodeWithText("We’ll keep any records the law requires.").assertIsDisplayed()
            compose.saveScreen("english-deletion-request")
            compose.onNodeWithText("Send deletion request").performClick()
            fixture.awaitState { it.accountRequest?.receipt != null && !it.accountRequest.busy }
            compose.onNodeWithTag("rig-request-receipt").assertIsDisplayed()
            compose.onNodeWithText("Your account has not been deleted yet.", substring = true).assertIsDisplayed()
            compose.saveScreen("english-deletion-receipt")
            compose.onNodeWithText("Close").performClick()
            compose.onNodeWithText("Account").assertIsDisplayed()
        }
    }

    /** The fixed flow in English: balance in videos, both choices, slider cost, confirmation and quote. */
    @Test fun fixedFlowIsPresentedInEnglishWithVideoCounts() {
        val quotes = AtomicInteger()
        val sent = java.util.concurrent.ConcurrentLinkedQueue<JSONObject>()
        val media = FixedFlowMedia()
        NativeViewModelFixture(balanceCents = { 1_000L }) { request ->
            when (request.url.encodedPath.removePrefix("/api/native")) {
                "/assets" -> 201 to media.asset(request)
                "/generation-quotes" -> {
                    quotes.incrementAndGet()
                    val body = okio.Buffer().also { request.body!!.writeTo(it) }.readUtf8()
                    sent.add(JSONObject(body))
                    201 to fixedQuote("photo-pro", 500, 8)
                }
                "/security" -> 200 to JSONObject().put("configured", true)
                else -> error("Unexpected request: ${request.url.encodedPath}")
            }
        }.use { fixture ->
            selectEnglish(fixture)
            compose.onNodeWithText("Bring your photo to life").assertIsDisplayed()
            compose.onNodeWithText("One photo + one video = your new video.").assertIsDisplayed()
            compose.onNodeWithText("4 videos").assertIsDisplayed()
            fixture.onMain { fixture.model.select(Uri.fromFile(media.photo), "subject") }
            fixture.awaitState { it.subject != null && !it.busy }
            fixture.onMain { fixture.model.select(Uri.fromFile(media.video), "motion") }
            fixture.awaitState { it.motion != null && !it.busy }
            compose.saveScreen("english-start")
            compose.onNodeWithText("Continue").assertIsEnabled().performClick()
            compose.onNodeWithText("Step 2 of 3").assertIsDisplayed()
            compose.onNodeWithText("What should happen?").assertIsDisplayed()
            compose.onNodeWithText("On your photo").assertIsDisplayed()
            compose.onNodeWithText("In the video").assertIsDisplayed()
            compose.onNodeWithText("Standard · costs 1 video").performScrollTo().assertIsDisplayed()
            compose.onNodeWithText("0:00 – 0:08 · 8 s").assertIsDisplayed()
            fixture.onMain { fixture.model.tier(TIER_PRO) }
            compose.onNodeWithText("Pro · costs 2 videos").assertIsDisplayed()
            compose.saveScreen("english-choose")
            compose.onNodeWithText("Continue").performClick()
            compose.onNodeWithText("Ready to make").assertIsDisplayed()
            compose.onNodeWithText("Cost: 2 videos").performScrollTo().assertIsDisplayed()
            compose.onNodeWithText("8 seconds").performScrollTo().assertIsDisplayed()
            compose.onNodeWithText("Make my video").assertIsNotEnabled()
            compose.onNodeWithTag("rig-consent").performScrollTo().performClick()
            compose.saveScreen("english-confirm")
            compose.onNodeWithText("Make my video").assertIsEnabled().performClick()
            fixture.awaitState { it.quote != null && !it.busy }
            compose.onNodeWithText("Cost: 2 videos. You have 4 videos left. If the video fails because of us, you get your video back.").assertIsDisplayed()
            compose.onNodeWithText("Start my video").assertIsEnabled()
            compose.saveScreen("english-price-consent")
            assertEquals(1, quotes.get())
            assertEquals("photo-pro", sent.single().getString("quality"))
        }
        media.close()
    }

    @Test fun finishedVideoCanBeSavedAndReportedInEnglish() {
        val recording = InstrumentationRegistry.getInstrumentation().context.assets
            .open("native-media-fixture.mp4").use { it.readBytes() }
        val id = UUID.randomUUID().toString()
        NativeViewModelFixture(download = { request ->
            if (request.url.encodedPath == "/api/native/generations/$id/video") recording else null
        }) { request ->
            when (request.url.encodedPath.removePrefix("/api/native")) {
                "/generations/recent" -> 200 to JSONObject().put("id", id).put("state", "completed")
                else -> error("Unexpected request: ${request.url.encodedPath}")
            }
        }.use { fixture ->
            selectEnglish(fixture)
            compose.onNodeWithText("My videos").performClick()
            fixture.awaitState { it.history.isNotEmpty() && !it.busy }
            compose.onNodeWithText("Video · Ready").performClick()
            fixture.awaitState { it.result != null }
            compose.onNodeWithText("Your video is ready").assertIsDisplayed()
            compose.onNodeWithText("Save video").performScrollTo().assertIsDisplayed()
            compose.onNodeWithText("Share").assertIsDisplayed()
            compose.onNodeWithText("Another one").assertIsEnabled()
            compose.saveScreen("english-finished-preview")
            compose.onNodeWithTag("rig-report-video").performScrollTo().performClick()
            compose.onNodeWithText("Choose a reason").performClick()
            compose.onNodeWithText("Violence").assertIsDisplayed()
            compose.onNodeWithText("Something else").performClick()
            compose.onNodeWithText("Send report").assertIsEnabled()
            compose.saveScreen("english-report-video")
            compose.onNodeWithText("Cancel").performClick()
            compose.onNodeWithText("Another one").performClick()
            fixture.awaitState { it.step == RigFlowStep.START && it.job == null }
            compose.onNodeWithText("Bring your photo to life").assertIsDisplayed()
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
            compose.saveScreen("english-empty-history")
            val labels = mapOf("submitting" to "Submitting", "queued" to "Queued", "processing" to "Generating",
                "needs_review" to "Under review", "unknown" to "Checking status", "canceled" to "Canceled")
            for ((wire, label) in labels) {
                fixture.onMain { fixture.model.open(RigJob.fromJson(JSONObject().put("id", "current").put("state", wire))) }
                compose.onNodeWithText(label).assertIsDisplayed()
                if (wire == "queued") compose.saveScreen("english-queued")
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
