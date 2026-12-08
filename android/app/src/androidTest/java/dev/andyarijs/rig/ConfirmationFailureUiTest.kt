package dev.andyarijs.rig

import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import android.net.Uri
import dev.andyarijs.rig.data.VIDEO_SWAP
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.atomic.AtomicInteger

/** Runs the real native screens, quote parser and confirmation failure route.
 * Every HTTP request is intercepted in-process. The synthetic challenge fails
 * before CredentialManager is opened; no real account, credential or provider
 * can be used. This is not proof of the physical Redmi crash's cause. */
@RunWith(AndroidJUnit4::class)
class ConfirmationFailureUiTest : DutchRigUiTest() {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    @Test fun failedOwnerChallengeKeepsTheAppPriceAndSelectionAndNeverSubmitsVideo() = checkOwnerChallenge(false)

    @Test fun englishVerificationErrorIsVisibleOnTheOpenPriceDialog() = checkOwnerChallenge(true)

    private fun checkOwnerChallenge(english: Boolean) {
        val makeButton = if (english) "Make my video" else "Maak mijn video"
        val quoteTitle = if (english) "In the video" else "In de video"
        val confirm = if (english) "Start my video" else "Start mijn video"
        val estimate = if (english) "Fal estimate" else "Fal-raming"
        val amount = if (english) "1.80" else "1,80"
        val reason = if (english) "Device confirmation is temporarily unavailable." else ERROR
        val challengeRequests = AtomicInteger()
        val generationRequests = AtomicInteger()
        val unexpected = ConcurrentLinkedQueue<String>()
        val quotes = ConcurrentLinkedQueue<JSONObject>()
        val media = FixedFlowMedia()
        NativeViewModelFixture(funding = "owner-provider") { request ->
            when (request.url.encodedPath) {
                "/api/native/provider-balance" -> {
                    val now = System.currentTimeMillis()
                    200 to JSONObject().put("availableUsdMicros", 12_340_000).put("currency", "USD")
                        .put("fetchedAt", now).put("expiresAt", now + 30_000)
                }
                "/api/native/assets" -> 201 to media.asset(request)
                "/api/native/generation-quotes" -> {
                    quotes.add(requestJson(request))
                    200 to fixedQuote(VIDEO_SWAP, 0, 8, funding = "owner-provider")
                        .put("providerEstimateUsdMicros", 1_800_000).put("expiresAt", System.currentTimeMillis() + 60_000)
                }
                "/api/native/owner/security" -> 200 to JSONObject().put("configured", true)
                "/api/native/owner/security/verification/options" -> {
                    challengeRequests.incrementAndGet()
                    503 to JSONObject().put("error", ERROR)
                }
                "/api/native/generations" -> {
                    generationRequests.incrementAndGet()
                    503 to JSONObject().put("error", "A test may never generate a video.")
                }
                else -> {
                    unexpected.add("${request.method} ${request.url.encodedPath}")
                    503 to JSONObject().put("error", "Unexpected in-process test request.")
                }
            }
        }.use { fixture ->
            val model = fixture.model
            val activity = compose.activity
            compose.setContent {
                val scope = rememberCoroutineScope()
                RigApp(model, onLogin = {}, onConfirm = { scope.launch { model.confirm(activity) } },
                    onRegister = {}, onPurchase = {})
            }
            if (english) {
                compose.onNodeWithText("Taal").performClick()
                compose.onNodeWithText("English").performClick()
            }
            fixture.onMain { model.select(Uri.fromFile(media.photo), "subject") }
            fixture.awaitState { it.subject != null && !it.busy }
            fixture.onMain { model.select(Uri.fromFile(media.video), "motion") }
            fixture.awaitState { it.motion != null && !it.busy }
            fixture.onMain { model.mode(MODE_VIDEO); model.step(RigFlowStep.CONFIRM) }
            fixture.awaitState { it.step == RigFlowStep.CONFIRM }
            // Exercise the real determinate-to-indeterminate footer transition,
            // then the transition back to the confirmation step.
            setRenderProgress(model, 100, busy = true)
            compose.waitForIdle()
            setRenderProgress(model, null, busy = true)
            compose.waitForIdle()
            setRenderProgress(model, null, busy = false)
            compose.waitForIdle()
            compose.onNodeWithTag("rig-consent").performScrollTo().performClick()
            compose.onNodeWithText(makeButton).assertIsEnabled().performClick()
            fixture.awaitState { it.quote != null && !it.busy }
            // Both the confirm summary and the open price dialog name the product.
            compose.onAllNodesWithText(quoteTitle).onFirst().assertIsDisplayed()
            compose.onNode(hasText(amount, substring = true) and hasText(estimate, substring = true)).assertIsDisplayed()
            screenshot(if (english) "english-owner-price" else "confirmation-price-before-challenge")
            compose.onNodeWithText(confirm).assertIsEnabled().performClick()
            fixture.awaitState { it.error == ERROR && !it.busy }

            assertEquals(1, challengeRequests.get())
            assertEquals(0, generationRequests.get())
            assertTrue("All HTTP must stay within the explicit fixture routes: $unexpected", unexpected.isEmpty())
            assertEquals(VIDEO_SWAP, quotes.single().getString("quality"))
            assertEquals("", quotes.single().getString("prompt"))
            assertNull(fixture.store.pending(fixture.user))
            assertFalse(model.state.value.pendingSubmission)
            assertNotNull(model.state.value.session)
            assertEquals("quote-video-swap", model.state.value.quote?.id)
            assertEquals(VIDEO_SWAP, model.state.value.quality)
            assertFalse(activity.isFinishing)
            assertFalse(activity.isDestroyed)
            compose.onNode(hasText(amount, substring = true) and hasText(estimate, substring = true)).assertIsDisplayed()
            compose.onNodeWithTag("rig-quote-error").assertIsDisplayed()
            compose.onNodeWithText(reason).assertIsDisplayed()
            if (english) {
                compose.onNodeWithText(ERROR).assertDoesNotExist()
                screenshot("english-device-confirmation-error")
            }
            compose.onNodeWithText(if (english) "Close" else "Sluiten").performClick()
            compose.onNodeWithText(reason).assertIsDisplayed()
            compose.onNodeWithText(makeButton).assertIsEnabled()
            if (!english) screenshot("confirmation-challenge-error-keeps-app-open")
        }
        media.close()
    }

    /** Test-only render setup, not a production setter or a simulated price.
     * The price and failure above still use the actual repository and parser. */
    @Suppress("UNCHECKED_CAST")
    private fun setRenderProgress(model: RigViewModel, progress: Int?, busy: Boolean) {
        compose.runOnIdle {
            val field = RigViewModel::class.java.getDeclaredField("mutable").apply { isAccessible = true }
            val state = field.get(model) as MutableStateFlow<RigScreenState>
            state.value = state.value.copy(progress = progress, busy = busy, stage = "Je gekozen beelden voorbereiden")
        }
    }

    private fun screenshot(name: String) {
        compose.waitForIdle()
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        instrumentation.waitForIdleSync()
        android.os.SystemClock.sleep(500)
        val bitmap = instrumentation.uiAutomation.takeScreenshot() ?: error("The native screenshot is unavailable")
        try {
            File(instrumentation.targetContext.cacheDir, "$name.png").outputStream().use {
                bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)
            }
        } finally { bitmap.recycle() }
    }

    companion object {
        private const val ERROR = "Apparaatbevestiging is tijdelijk niet beschikbaar."
    }
}
