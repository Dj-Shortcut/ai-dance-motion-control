package dev.andyarijs.rig

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextReplacement
import androidx.test.ext.junit.runners.AndroidJUnit4
import okio.Buffer
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CopyOnWriteArrayList

/** Real native controls, ViewModel and HTTP adapter. All requests are
 * intercepted in process: no customer wallet or provider is contacted. */
@RunWith(AndroidJUnit4::class)
class TesterCreditUiTest : DutchRigUiTest() {
    @get:Rule val compose = createComposeRule()
    private val code = "RIG-" + "AB12".repeat(8)

    @Test fun accountCodeRequiresExplicitActivationAndShowsARealReceiptWithTheRefreshedBalance() {
        val posted = CopyOnWriteArrayList<JSONObject>()
        NativeViewModelFixture { request ->
            check(request.method == "POST" && request.url.encodedPath == "/api/native/tester-credit-codes/redeem")
            posted += JSONObject(Buffer().also { request.body!!.writeTo(it) }.readUtf8())
            200 to JSONObject().put("recorded", true).put("state", "redeemed").put("amountCents", 500)
                .put("currency", "EUR").put("replayed", false).put("automaticReload", false)
        }.use { fixture ->
            compose.setContent { RigApp(fixture.model, onLogin = { fail("No login") }, onConfirm = { fail("No generation") },
                onRegister = { fail("No passkey") }, onPurchase = { fail("No purchase") }) }
            compose.onNodeWithText("Account", substring = false).performClick()
            compose.onNodeWithTag("rig-account-test-code").assertIsDisplayed().performClick()
            compose.onNodeWithTag("rig-test-code-input").assertIsDisplayed().performTextReplacement(code.lowercase())
            assertTrue(posted.isEmpty())
            compose.onNodeWithTag("rig-test-code-confirm").performClick()
            compose.waitUntil(10_000) { fixture.model.testerCredits.state.value?.balanceConfirmed == true }
            compose.onNodeWithText("Je testtegoed is verwerkt. Je actuele saldo staat bovenaan.").assertIsDisplayed()
            assertEquals(1, posted.size); assertEquals(code, posted.single().getString("code"))
            assertEquals(setOf("code"), posted.single().keys().asSequence().toSet())
            assertEquals("", fixture.model.testerCredits.state.value!!.code)
            assertEquals(500L, fixture.model.state.value.session!!.balanceCents)
            compose.onNodeWithTag("rig-test-code-confirm").performClick()
            assertNull(fixture.model.testerCredits.state.value)
            assertEquals(1, posted.size); assertNull(fixture.store.pending(fixture.user))
        }
    }

    @Test fun closingAnUnusedCodeClearsItWithoutRequestingCredit() {
        NativeViewModelFixture { error("Opening and closing must not contact a credit endpoint") }.use { fixture ->
            compose.setContent { RigApp(fixture.model, onLogin = {}, onConfirm = {}, onRegister = {}, onPurchase = {}) }
            compose.onNodeWithText("Account", substring = false).performClick()
            compose.onNodeWithTag("rig-account-test-code").performClick()
            compose.onNodeWithTag("rig-test-code-input").performTextReplacement(code)
            compose.onNodeWithText("Annuleren", substring = false).performClick()
            assertNull(fixture.model.testerCredits.state.value)
            compose.onNodeWithText("Account", substring = false).performClick()
            compose.onNodeWithTag("rig-account-test-code").performClick()
            assertEquals("", fixture.model.testerCredits.state.value!!.code)
        }
    }
}
