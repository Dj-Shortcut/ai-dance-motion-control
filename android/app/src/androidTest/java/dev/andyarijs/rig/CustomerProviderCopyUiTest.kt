package dev.andyarijs.rig

import android.graphics.Bitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.hasText
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import dev.andyarijs.rig.data.RigQuoteRequest
import dev.andyarijs.rig.data.TEMPORARY_TRANSFER
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/** Real customer quote/consent UI with synthetic, intercepted HTTP only. No
 * payment, provider generation or device confirmation can run in this test. */
@RunWith(AndroidJUnit4::class)
class CustomerProviderCopyUiTest : DutchRigUiTest() {
    @get:Rule val compose = createComposeRule()
    @Test fun dutchCustomerSeesOnlyRigPriceAndTruthfulFileSharingConsent() = checkLanguage("nl")
    @Test fun englishCustomerSeesOnlyRigPriceAndTruthfulFileSharingConsent() = checkLanguage("en")
    @Test fun frenchCustomerSeesOnlyRigPriceAndTruthfulFileSharingConsent() = checkLanguage("fr")

    private fun checkLanguage(language: String) {
        val selection = RigQuoteRequest("image-fixture", "video-fixture", quality = "edit-standard", prompt = "Keep the original movement.")
        NativeViewModelFixture(qualities = listOf("pro", "edit-standard"), setupStore = { store ->
            val user = requireNotNull(store.session()).userId
            store.write("draft-$user", JSONObject().put("step", 3).put("duration", 6).put("quality", "edit-standard")
                .put("prompt", selection.prompt).put("keepSound", true).put("expiresAt", System.currentTimeMillis() + 60000)
                .put("fullRequest", selection.toJson()))
        }) { request ->
            when (request.url.encodedPath) {
                "/api/native/generation-quotes" -> 200 to JSONObject().put("id", "quote-fixture")
                    .put("idempotencyKey", "intent-fixture").put("approvalToken", "a".repeat(43))
                    .put("funding", "credits").put("currency", "EUR").put("priceCents", 125)
                    .put("durationSeconds", 6).put("billedSeconds", 6).put("quality", "edit-standard")
                    .put("transferPolicy", TEMPORARY_TRANSFER).put("expiresAt", System.currentTimeMillis() + 60000)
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
                fixture.onMain { fixture.model.step(0) }
                compose.onNodeWithText("The price is fixed before you confirm.").performScrollTo().assertIsDisplayed()
                assertEquals(0, compose.onAllNodes(hasText("Fal", substring = true, ignoreCase = true)).fetchSemanticsNodes().size)
                compose.waitForIdle()
                val instrumentation = InstrumentationRegistry.getInstrumentation()
                val image = requireNotNull(instrumentation.uiAutomation.takeScreenshot())
                try {
                    File(instrumentation.targetContext.cacheDir, "customer-home-english.png").outputStream().use {
                        image.compress(Bitmap.CompressFormat.PNG, 100, it)
                    }
                } finally { image.recycle() }
                fixture.onMain { fixture.model.step(3) }
            }
            val price = when(language) { "en" -> "See the price"; "fr" -> "Voir le prix"; else -> "Bekijk de prijs" }
            val confirm = when(language) { "en" -> "Confirm and generate"; "fr" -> "Confirmer et générer"; else -> "Bevestig en genereer" }
            compose.onNodeWithText(price).performClick()
            fixture.awaitState { it.quote != null && !it.busy }
            compose.onNodeWithText(confirm).assertIsNotEnabled()
            compose.onNodeWithText(when(language) { "en" -> "I agree to temporary links for my photos, video clip and result for 24 hours. Anyone with a link can open the file it points to."; "fr" -> "J’accepte les liens temporaires pour mes photos, mon extrait vidéo et le résultat pendant 24 heures. Toute personne détenant un lien peut ouvrir le fichier concerné."; else -> "Akkoord met tijdelijke links voor mijn foto’s, videofragment en resultaat (24 uur). Iedereen met zo’n link kan het bestand openen." }).assertIsDisplayed()
            assertEquals(0, compose.onAllNodes(hasText("Fal", substring = true, ignoreCase = true)).fetchSemanticsNodes().size)
            assertEquals(0, compose.onAllNodes(hasText("USD", substring = true)).fetchSemanticsNodes().size)
            compose.onNode(isToggleable()).performClick()
            compose.onNodeWithText(confirm).assertIsEnabled()
            assertEquals(125L, fixture.model.state.value.quote?.priceCents)
        }
    }
}
