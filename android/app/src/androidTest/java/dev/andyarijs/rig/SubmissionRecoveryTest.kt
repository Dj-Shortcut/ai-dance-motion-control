package dev.andyarijs.rig

import androidx.activity.ComponentActivity
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.ext.junit.runners.AndroidJUnit4
import android.net.Uri
import androidx.compose.ui.test.onNodeWithTag
import dev.andyarijs.rig.data.PHOTO_STANDARD
import kotlinx.coroutines.launch
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.atomic.AtomicInteger

@RunWith(AndroidJUnit4::class)
class SubmissionRecoveryTest : DutchRigUiTest() {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    @Test fun uncertainConfirmationRecoversExistingJobFromTheSameScreen() = checkRecovery(canceled = false)

    @Test fun canceledIntentReturnsToFreshPricingFromTheSameScreen() = checkRecovery(canceled = true)

    @Test fun englishRecoveryOpensTheQueuedVideoWithoutAnotherSubmission() = checkRecovery(canceled = false, english = true)

    @Test fun englishRecoveryOffersANewPriceWhenTheSubmissionWasCanceled() = checkRecovery(canceled = true, english = true)

    private fun checkRecovery(canceled: Boolean, english: Boolean = false) {
        val price = if (english) "Make my video" else "Maak mijn video"
        val confirm = if (english) "Start my video" else "Start mijn video"
        val checkStatus = if (english) "Check status" else "Controleer status"
        val submissions = AtomicInteger()
        val checks = AtomicInteger()
        val unavailable = JSONObject().put("error", "Tijdelijk niet beschikbaar.")
        val media = FixedFlowMedia()
        NativeViewModelFixture(funding = "sponsored") { request ->
            when (request.url.encodedPath) {
                "/api/native/assets" -> 201 to media.asset(request)
                "/api/native/generation-quotes" -> 200 to JSONObject()
                    .put("id", "quote-1").put("idempotencyKey", "intent-1").put("approvalToken", "a".repeat(43))
                    .put("priceCents", 250).put("currency", "EUR").put("durationSeconds", 8).put("quality", PHOTO_STANDARD)
                "/api/native/generations" -> {
                    submissions.incrementAndGet()
                    503 to unavailable
                }
                "/api/native/generation-intents/intent-1/reconcile" -> when {
                    checks.incrementAndGet() == 1 -> 503 to unavailable
                    canceled -> 200 to JSONObject().put("state", "canceled")
                    else -> 200 to JSONObject().put("id", "job-1").put("state", "queued")
                }
                "/api/native/generations/job-1" -> 200 to JSONObject().put("id", "job-1").put("state", "queued")
                else -> error("Unexpected request: ${request.url.encodedPath}")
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
            fixture.onMain { model.step(RigFlowStep.CONFIRM) }
            fixture.awaitState { it.step == RigFlowStep.CONFIRM }
            compose.onNodeWithTag("rig-consent").performScrollTo().performClick()
            compose.onNodeWithText(price).performClick()
            fixture.awaitState { it.quote != null && !it.busy }
            compose.onNodeWithText(confirm).performClick()
            fixture.awaitState { it.pendingSubmission && !it.busy }
            assertNull(model.state.value.quote)
            assertEquals(RigFlowStep.CONFIRM, model.state.value.step)
            compose.onNodeWithText(checkStatus).performClick()
            fixture.awaitState { checks.get() == 1 && it.pendingSubmission && !it.busy }
            compose.onNodeWithText(checkStatus).performClick()
            fixture.awaitState { !it.pendingSubmission && !it.busy }
            if (canceled) {
                assertNull(model.state.value.quote)
                assertNull(fixture.store.pending(fixture.user))
                compose.onNodeWithText(price).assertIsDisplayed()
            } else {
                assertEquals(RigFlowStep.RESULT, model.state.value.step)
                assertEquals("job-1", model.state.value.job?.id)
                if (english) compose.onNodeWithText("Queued").assertIsDisplayed()
            }
            assertEquals(2, checks.get())
            assertEquals(1, submissions.get())
        }
        media.close()
    }
}
