package dev.andyarijs.rig

import android.graphics.Bitmap
import android.net.Uri
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextReplacement
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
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
import java.io.File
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
            NativeViewModelFixture(assessPhoto = { _, _, _ -> DancePhotoAssessment.FULL_BODY }) { request ->
                error("Unexpected request: ${request.url.encodedPath}")
            }.use { fixture ->
                selectEnglish(fixture)
                compose.onNodeWithText("Make a video").performClick()
                val uri = Uri.fromFile(source)
                fixture.onMain { fixture.model.select(uri, "subject") }
                fixture.awaitState { it.subject != null && !it.busy }
                fixture.onMain { fixture.model.select(uri, "motion") }
                fixture.awaitState { it.motion != null && !it.busy }
                compose.onNodeWithText("Reference video").performScrollTo().assertIsDisplayed()
                compose.onNodeWithText("More options  +").performScrollTo().performClick()
                compose.onNodeWithText("Face and angles").performScrollTo().assertIsDisplayed()
                compose.onNodeWithText("Gezicht en hoeken").assertDoesNotExist()
                compose.onNodeWithText("Crop your image").performScrollTo().performClick()
                compose.onNodeWithText("Reset").assertIsDisplayed()
                compose.onNodeWithText("Apply crop").assertIsDisplayed()
                compose.onNodeWithText("Cancel").performClick()
                compose.onNodeWithText("Continue").assertIsEnabled().performClick()
                compose.onNodeWithText("Where does it happen?").assertIsDisplayed()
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
                compose.onNodeWithText("5 seconds. The preview also uses your credit.").performScrollTo().performClick()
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
            assertEquals(0, redemptions.get())
            input.performTextReplacement("RIG-" + "AB12".repeat(8))
            compose.onNodeWithText("Redeem test credit").performClick()
            compose.waitUntil(10_000) { fixture.model.testerCredits.state.value?.balanceConfirmed == true }
            compose.onNodeWithText("Your test credit has been added. Your current balance is shown at the top.").assertIsDisplayed()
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
            compose.onNodeWithText("Account").performClick()
            compose.onNodeWithTag("rig-account-play-test").performClick()
            compose.onNodeWithText("€5.00 in test credit has been added. Your test is complete.").assertIsDisplayed()
            compose.onNodeWithText("Check purchase status").assertIsDisplayed()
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
            compose.onNodeWithText("Language").performClick()
            compose.onNodeWithText("Nederlands").performClick()
            compose.onNodeWithText(workerReason).assertIsDisplayed()
            assertEquals("job-fixture", fixture.model.state.value.job?.id)
        }
    }
}
