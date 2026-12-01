package dev.andyarijs.rig

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.atomic.AtomicInteger

@RunWith(AndroidJUnit4::class)
class OwnerPlayLicenseUiTest : DutchRigUiTest() {
    @get:Rule val compose = createComposeRule()
    private val accountId = "a".repeat(64)

    private fun config(mode: String, enabled: Boolean) = JSONObject()
        .put("mode", mode).put("enabled", enabled).put("recoveryReady", true).put("currency", "EUR").put("accountId", accountId)
        .put("products", JSONArray().put(JSONObject().put("productId", "rig_credit_5").put("creditsCents", 500).put("priceCents", 749)))

    private fun show(fixture: NativeViewModelFixture) {
        compose.setContent { RigApp(fixture.model, {}, {}, {}, { error("A purchase sheet must not open") }) }
        compose.onNodeWithText("Account").performClick()
        compose.onNodeWithTag("rig-account-fal-balance").assertIsDisplayed()
    }

    @Test fun ownerDoesNotSeeTheTestActionWithLiveSalesEnabled() {
        NativeViewModelFixture(funding = "owner-provider", playConfig = config("live", true)) {
            404 to JSONObject()
        }.use { fixture ->
            show(fixture)
            compose.onNodeWithTag("rig-account-play-test").assertDoesNotExist()
        }
    }

    @Test fun restartedOwnerRecoversASettledTestAfterSalesPauseWithoutOfferingAnotherPurchase() {
        val checks = AtomicInteger()
        val status = JSONObject().put("accountId", accountId).put("productId", "rig_credit_5").put("creditsCents", 500)
            .put("state", "credited").put("consumed", true).put("recoveryPending", false)
        NativeViewModelFixture(funding = "owner-provider", playConfig = config("test", false)) { request ->
            if (request.method == "GET" && request.url.encodedPath == "/api/native/payments/google-play/status") {
                checks.incrementAndGet()
                200 to JSONObject().put("intent", status)
            } else 404 to JSONObject()
        }.use { fixture ->
            compose.waitUntil(10_000) { checks.get() > 0 }
            fixture.recreate()
            compose.waitUntil(10_000) { fixture.model.billing.state.value.message.contains("test is afgerond") }
            show(fixture)
            compose.onNodeWithTag("rig-account-play-test").performClick()
            compose.onNodeWithText("€ 5,00 testtegoed is bijgeschreven. Je test is afgerond.").assertIsDisplayed()
            assertEquals(emptyList<Any>(), fixture.model.billing.state.value.packages)
            assertNull(fixture.store.read("play-test-${fixture.user}"))
        }
    }
}
