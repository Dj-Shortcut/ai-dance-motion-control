package dev.andyarijs.rig

import android.net.Uri
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.test.ext.junit.runners.AndroidJUnit4
import dev.andyarijs.rig.data.PHOTO_PRO
import dev.andyarijs.rig.data.PHOTO_PROMPT
import dev.andyarijs.rig.data.PHOTO_STANDARD
import dev.andyarijs.rig.data.VIDEO_SWAP
import okhttp3.Request
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CopyOnWriteArrayList

/** The three-step fixed-product flow, with in-process HTTP only. No provider, payment or paid
 * generation can run: every confirmation callback fails the test. */
@RunWith(AndroidJUnit4::class)
class FixedFlowTest : DutchRigUiTest() {
    @get:Rule val compose = createComposeRule()

    private val quotes = CopyOnWriteArrayList<JSONObject>()
    private val media = FixedFlowMedia()

    private fun flow(
        balanceCents: Long = 500L,
        quoteResponse: (JSONObject) -> Pair<Int, JSONObject> = { body ->
            val quality = body.getString("quality")
            201 to fixedQuote(quality, if (quality == PHOTO_STANDARD) 250 else 500, 8)
        },
        motion: java.io.File = media.video,
        check: (NativeViewModelFixture) -> Unit,
    ) {
        NativeViewModelFixture(balanceCents = { balanceCents }) { request: Request ->
            when (request.url.encodedPath.removePrefix("/api/native")) {
                "/assets" -> 201 to media.asset(request)
                "/generation-quotes" -> requestJson(request).let { quotes.add(it); quoteResponse(it) }
                "/security" -> 200 to JSONObject().put("configured", true)
                else -> error("Unexpected request: ${request.method} ${request.url.encodedPath}")
            }
        }.use { fixture ->
            compose.setContent {
                RigApp(fixture.model, onLogin = { fail("Already signed in") }, onConfirm = { fail("No video may start") },
                    onRegister = { fail("No passkey may be registered") }, onPurchase = { fail("No purchase may start") })
            }
            fixture.awaitState { it.config != null && !it.busy }
            fixture.onMain { fixture.model.select(Uri.fromFile(media.photo), "subject") }
            fixture.awaitState { it.subject != null && !it.busy }
            fixture.onMain { fixture.model.select(Uri.fromFile(motion), "motion") }
            fixture.awaitState { it.motion != null && !it.busy }
            check(fixture)
        }
        media.close()
    }

    private fun toConfirm() {
        compose.onNodeWithText("Verder").assertIsEnabled().performClick()
        compose.onNodeWithText("Wat moet er gebeuren?").assertIsDisplayed()
        compose.onNodeWithText("Verder").assertIsEnabled().performClick()
        compose.onNodeWithText("Klaar om te maken").assertIsDisplayed()
    }

    @Test fun balanceIsShownInVideosAndOpensTheBuySheet() = flow(balanceCents = 749L) { fixture ->
        compose.onNodeWithText("Zet je foto in beweging").assertIsDisplayed()
        compose.onNodeWithTag("rig-balance").assertTextEquals("2 video's")
        compose.onNodeWithTag("rig-balance").performClick()
        assertTrue(fixture.model.state.value.showCredits)
        compose.onNodeWithTag("rig-buy-balance").assertTextEquals("Je hebt 2 video's.")
        compose.saveScreen("fixed-buy-sheet")
    }

    @Test fun startScreenShowsBothExamplesLikeTheWebsite() = flow { _ ->
        compose.onNodeWithTag("rig-start-examples").assertExists()
        compose.onNodeWithText("Zo ziet het eruit").assertExists()
        compose.onNodeWithContentDescription("Voorbeeld Op je foto: de man van de foto doet de dans na.").assertExists()
        compose.onNodeWithContentDescription("Voorbeeld In de video: de man van de foto danst in de kamer uit de video.").assertExists()
        compose.onNodeWithText("Linksboven zie je de foto en de video die we gebruikten.").assertExists()
    }

    @Test fun qualitySliderMovesBetweenOneAndTwoVideos() = flow { fixture ->
        compose.onNodeWithText("Verder").performClick()
        compose.onNodeWithText("Stap 2 van 3").assertIsDisplayed()
        compose.onNodeWithTag("rig-quality-cost").assertTextEquals("Standaard · kost 1 video")
        assertEquals(PHOTO_STANDARD, fixture.model.state.value.quality)
        compose.onNodeWithTag("rig-quality").performSemanticsAction(SemanticsActions.SetProgress) { it(1f) }
        compose.onNodeWithTag("rig-quality-cost").assertTextEquals("Pro · kost 2 video's")
        assertEquals(PHOTO_PRO, fixture.model.state.value.quality)
        compose.saveScreen("fixed-choose-pro")
        compose.onNodeWithTag("rig-quality").performSemanticsAction(SemanticsActions.SetProgress) { it(0f) }
        compose.onNodeWithTag("rig-quality-cost").assertTextEquals("Standaard · kost 1 video")
        compose.onNodeWithTag("rig-mode-video").performClick()
        compose.onNodeWithTag("rig-quality").assertDoesNotExist()
        assertEquals(VIDEO_SWAP, fixture.model.state.value.quality)
        assertEquals(2, fixture.model.state.value.costVideos)
    }

    @Test fun trimmerMaximumFollowsTheProduct() = flow(motion = media.longSmallVideo) { fixture ->
        compose.onNodeWithText("Verder").performClick()
        assertEquals(9, fixture.model.state.value.duration)
        compose.onNodeWithTag("rig-fragment-length").assertTextEquals("0:00 – 0:09 · 9 s")
        compose.saveScreen("fixed-choose-standard")
        fixture.onMain { fixture.model.tier(TIER_PRO) }
        assertEquals(10, fixture.awaitState { it.tier == TIER_PRO }.duration)
        fixture.onMain { fixture.model.fragmentEnd(20_000L) }
        assertEquals(10, fixture.model.state.value.duration)
        fixture.onMain { fixture.model.tier(TIER_STANDARD) }
        assertEquals(9, fixture.awaitState { it.tier == TIER_STANDARD }.duration)
        // 320×480 at 15 fps is too small for 'In de video'; the issue blocks the next step.
        compose.onNodeWithTag("rig-mode-video").performClick()
        assertEquals(10, fixture.model.state.value.duration)
        compose.onNodeWithTag("rig-mode-issue").assertIsDisplayed()
        assertEquals(RigSwapIssue.TooSmall, fixture.model.state.value.swapIssue)
        compose.onNodeWithText("Verder").assertIsNotEnabled()
        compose.saveScreen("fixed-swap-too-small")
        assertTrue(quotes.isEmpty())
    }

    @Test fun lowBalanceTurnsTheMainActionIntoBuying() = flow(balanceCents = 250L) { fixture ->
        compose.onNodeWithText("Verder").performClick()
        fixture.onMain { fixture.model.tier(TIER_PRO) }
        compose.onNodeWithText("Verder").performClick()
        compose.onNodeWithTag("rig-confirm-cost").assertTextEquals("Kost: 2 video's")
        assertTrue(fixture.model.state.value.balanceTooLow)
        compose.onNodeWithTag("rig-primary").assertTextEquals("Koop video's").performClick()
        assertTrue(fixture.model.state.value.showCredits)
        assertTrue(quotes.isEmpty())
        assertTrue(media.uploads.isEmpty())
    }

    @Test fun photoProQuoteSendsTheFixedQualityAndPrompt() = flow { fixture ->
        compose.onNodeWithText("Verder").performClick()
        fixture.onMain { fixture.model.tier(TIER_PRO) }
        compose.onNodeWithText("Verder").performClick()
        compose.onNodeWithText("Maak mijn video").assertIsNotEnabled()
        compose.onNodeWithTag("rig-consent").performScrollTo().performClick()
        compose.saveScreen("fixed-confirm")
        compose.onNodeWithText("Maak mijn video").assertIsEnabled().performClick()
        fixture.awaitState { it.quote != null && !it.busy }
        compose.onNodeWithTag("rig-quote-message")
            .assertTextEquals("Kost: 2 video's. Je hebt nog 2 video's. Mislukt de video door ons, dan krijg je je video terug.")
        compose.onNodeWithTag("rig-start-video").assertTextEquals("Start mijn video").assertIsEnabled()
        compose.saveScreen("fixed-quote")
        val body = quotes.single()
        assertEquals(PHOTO_PRO, body.getString("quality"))
        assertEquals(PHOTO_PROMPT, body.getString("prompt"))
        assertEquals(false, body.getBoolean("steadyCamera"))
        assertFalse(body.has("transferPolicy"))
        assertEquals(listOf("image", "video:8"), media.uploads)
    }

    @Test fun videoSwapQuoteSendsNoPromptAndTheTemporaryTransfer() = sampleSwapPreviewMemory { swapQuote() }

    private fun swapQuote() = flow { fixture ->
        compose.onNodeWithText("Verder").performClick()
        compose.onNodeWithTag("rig-mode-video").performClick()
        assertNull(fixture.model.state.value.swapIssue)
        compose.onNodeWithText("Verder").performClick()
        compose.onNodeWithTag("rig-consent").performScrollTo().performClick()
        compose.onNodeWithText("Maak mijn video").performClick()
        val quoted = fixture.awaitState { it.quote != null && !it.busy }
        assertEquals("fal-temporary-links-v1", quoted.quote?.transferPolicy)
        assertEquals("fal-temporary-links-v1", quoted.quote?.confirmationPayload()?.getString("transferConsent"))
        val body = quotes.single()
        assertEquals(VIDEO_SWAP, body.getString("quality"))
        assertEquals("", body.getString("prompt"))
        assertEquals("fal-temporary-links-v1", body.getString("transferPolicy"))
    }

    @Test fun insufficientCreditFromTheServerOpensTheBuySheet() = flow(quoteResponse = {
        402 to JSONObject().put("error", "Onvoldoende tegoed.").put("code", "insufficient_credits")
    }) { fixture ->
        toConfirm()
        compose.onNodeWithTag("rig-consent").performScrollTo().performClick()
        compose.onNodeWithText("Maak mijn video").performClick()
        val state = fixture.awaitState { it.showCredits && !it.busy }
        assertNull(state.quote)
        assertEquals(PHOTO_STANDARD, state.quality)
    }

    @Test fun providerLimitShowsTheCapacityMessage() = flow(quoteResponse = {
        409 to JSONObject().put("error", "Provider limit.").put("code", "provider_limit_exceeded")
    }) { fixture ->
        toConfirm()
        compose.onNodeWithTag("rig-consent").performScrollTo().performClick()
        compose.onNodeWithText("Maak mijn video").performClick()
        val state = fixture.awaitState { it.error != null && !it.busy }
        assertEquals(CAPACITY_MESSAGE, state.error)
        assertNull(state.quote)
        compose.onNodeWithText(CAPACITY_MESSAGE).assertIsDisplayed()
    }
}
