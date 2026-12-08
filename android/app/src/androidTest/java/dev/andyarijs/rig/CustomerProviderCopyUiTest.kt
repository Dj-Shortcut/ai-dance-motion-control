package dev.andyarijs.rig

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.hasText
import androidx.test.ext.junit.runners.AndroidJUnit4
import android.net.Uri
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onNodeWithTag
import dev.andyarijs.rig.data.PHOTO_STANDARD
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Real customer quote/consent UI with synthetic, intercepted HTTP only. No
 * payment, provider generation or device confirmation can run in this test. */
@RunWith(AndroidJUnit4::class)
class CustomerProviderCopyUiTest : DutchRigUiTest() {
    @get:Rule val compose = createComposeRule()
    @Test fun dutchCustomerSeesOnlyRigPriceAndTruthfulFileSharingConsent() = checkLanguage("nl")
    @Test fun englishCustomerSeesOnlyRigPriceAndTruthfulFileSharingConsent() = checkLanguage("en")
    @Test fun frenchCustomerSeesOnlyRigPriceAndTruthfulFileSharingConsent() = checkLanguage("fr")

    private fun checkLanguage(language: String) {
        val media = FixedFlowMedia()
        NativeViewModelFixture { request ->
            when (request.url.encodedPath) {
                "/api/native/assets" -> 201 to media.asset(request)
                "/api/native/generation-quotes" -> 200 to fixedQuote(PHOTO_STANDARD, 250, 8)
                    .put("expiresAt", System.currentTimeMillis() + 60000)
                "/api/native/security" -> 200 to JSONObject().put("configured", true)
                else -> error("Unexpected HTTP request: ${request.method} ${request.url.encodedPath}")
            }
        }.use { fixture ->
            compose.setContent { RigApp(fixture.model, {}, { error("No generation is authorized") }, {}, {}) }
            if (language != "nl") {
                compose.onNodeWithText("Taal").performClick()
                compose.onNodeWithText(if (language == "en") "English" else "Français").performClick()
            }
            if (language == "en") {
                compose.onNodeWithText("Bring your photo to life").assertIsDisplayed()
                assertEquals(0, compose.onAllNodes(hasText("Fal", substring = true, ignoreCase = true)).fetchSemanticsNodes().size)
                compose.saveScreen("customer-home-english")
            }
            fixture.onMain { fixture.model.select(Uri.fromFile(media.photo), "subject") }
            fixture.awaitState { it.subject != null && !it.busy }
            fixture.onMain { fixture.model.select(Uri.fromFile(media.video), "motion") }
            fixture.awaitState { it.motion != null && !it.busy }
            fixture.onMain { fixture.model.step(RigFlowStep.CONFIRM) }
            fixture.awaitState { it.step == RigFlowStep.CONFIRM }
            val make = when(language) { "en" -> "Make my video"; "fr" -> "Créer ma vidéo"; else -> "Maak mijn video" }
            val start = when(language) { "en" -> "Start my video"; "fr" -> "Lancer ma vidéo"; else -> "Start mijn video" }
            compose.onNodeWithText(make).assertIsNotEnabled()
            compose.onNodeWithText(when(language) {
                "en" -> "I consent to my photo and chosen clip being sent privately to the video service to make this video. The files and the result get temporary links (24 hours) that anyone with the link can open."
                "fr" -> "J’accepte que ma photo et l’extrait choisi soient envoyés en privé au service vidéo pour créer cette vidéo. Les fichiers et le résultat reçoivent des liens temporaires (24 heures) que toute personne disposant du lien peut ouvrir."
                else -> "Ik geef toestemming om mijn foto en gekozen fragment privé naar de videodienst te sturen om deze video te maken. De bestanden en het resultaat krijgen tijdelijke links (24 uur) die iedereen met de link kan openen."
            }).performScrollTo().assertIsDisplayed()
            compose.onNodeWithTag("rig-consent").performScrollTo().performClick()
            compose.onNodeWithText(make).assertIsEnabled().performClick()
            fixture.awaitState { it.quote != null && !it.busy }
            compose.onNodeWithTag("rig-quote-message").assertTextEquals(when(language) {
                "en" -> "Cost: 1 video. You have 2 videos left. If the video fails because of us, you get your video back."
                "fr" -> "Coût : 1 vidéo. Il te reste 2 vidéos. Si la vidéo échoue de notre fait, tu récupères ta vidéo."
                else -> "Kost: 1 video. Je hebt nog 2 video's. Mislukt de video door ons, dan krijg je je video terug."
            })
            assertEquals(0, compose.onAllNodes(hasText("Fal", substring = true, ignoreCase = true)).fetchSemanticsNodes().size)
            assertEquals(0, compose.onAllNodes(hasText("USD", substring = true)).fetchSemanticsNodes().size)
            compose.onNodeWithText(start).assertIsEnabled()
            assertEquals(250L, fixture.model.state.value.quote?.priceCents)
            assertEquals(PHOTO_STANDARD, fixture.model.state.value.quote?.quality)
        }
        media.close()
    }
}
