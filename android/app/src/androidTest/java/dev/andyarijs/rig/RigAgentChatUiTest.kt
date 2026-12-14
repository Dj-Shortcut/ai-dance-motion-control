package dev.andyarijs.rig

import android.app.Activity
import android.app.Instrumentation
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.provider.Browser
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CopyOnWriteArrayList

/** Intercepts browser launches before they leave the device. Only synthetic media and local HTTP fixtures. */
@RunWith(AndroidJUnit4::class)
class RigAgentChatUiTest : DutchRigUiTest() {
    @get:Rule val compose = createComposeRule()

    private fun show(fixture: NativeViewModelFixture) = compose.setContent {
        RigApp(fixture.model, onLogin = { fail("Unexpected login") }, onConfirm = { fail("Unexpected generation") },
            onRegister = { fail("Unexpected registration") }, onPurchase = { fail("Unexpected purchase") })
    }

    private fun intercept(unavailable: Boolean = false, test: (List<Intent>) -> Unit) {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val captured = CopyOnWriteArrayList<Intent>()
        val monitor = object : Instrumentation.ActivityMonitor() {
            override fun onStartActivity(intent: Intent): Instrumentation.ActivityResult? {
                if (intent.action != Intent.ACTION_VIEW) return null
                captured.add(Intent(intent))
                if (unavailable) throw ActivityNotFoundException()
                return Instrumentation.ActivityResult(Activity.RESULT_CANCELED, null)
            }
        }
        instrumentation.addMonitor(monitor)
        try { test(captured) } finally { instrumentation.removeMonitor(monitor) }
    }

    @Test fun signedOutHasNoAgentButton() {
        NativeViewModelFixture(signedIn = false) { error("Unexpected request") }.use {
            show(it)
            compose.onAllNodesWithText("Aanmelden").onFirst().assertIsDisplayed()
            compose.onNodeWithTag("rig-agent").assertDoesNotExist()
        }
    }

    @Test fun allChatsRequestPartialTabsWithoutSharingAnyDraftOrLoginData() = intercept { intents ->
        FixedFlowMedia().use { media ->
            NativeViewModelFixture { error("No upload, quote or generation") }.use { fixture ->
                show(fixture)
                fixture.awaitState { it.config != null && !it.busy }
                compose.onNodeWithTag("rig-agent").assertIsDisplayed()
                compose.saveScreen("agent-start")
                compose.onNodeWithTag("rig-agent").performClick()
                for (name in listOf("ChatGPT", "Claude", "Grok", "Meta AI", "Gemini", "Microsoft Copilot")) {
                    compose.onNodeWithContentDescription(name).assertIsDisplayed()
                    compose.onNodeWithText(name).assertDoesNotExist()
                }
                compose.onNodeWithText("Mijn agent").assertDoesNotExist()
                compose.saveScreen("agent-picker")
                compose.onNodeWithContentDescription("Sluiten").performClick()
                assertTrue(intents.isEmpty())
                fixture.onMain { fixture.model.select(Uri.fromFile(media.photo), "subject") }
                fixture.awaitState { it.subject != null && !it.busy }
                fixture.onMain { fixture.model.select(Uri.fromFile(media.video), "motion") }
                fixture.awaitState { it.motion != null && !it.busy }
                compose.onNodeWithText("Verder").performClick()
                val draft = fixture.awaitState { it.step == RigFlowStep.CHOOSE }
                val hosts = listOf("chatgpt.com", "claude.ai", "grok.com", "www.meta.ai", "gemini.google.com", "copilot.microsoft.com")
                for ((i, host) in hosts.withIndex()) {
                    compose.onNodeWithTag("rig-agent").performClick()
                    compose.onNodeWithTag("rig-agent-" + host).performScrollTo().performClick()
                    compose.waitForIdle()
                    assertEquals(i + 1, intents.size)
                    val request = intents[i]
                    assertEquals("https://" + host + "/", request.dataString)
                    assertTrue(CustomTabsIntent.getInitialActivityHeightPx(request) > 0)
                    assertTrue(CustomTabsIntent.getInitialActivityWidthPx(request) > 0)
                    assertEquals(CustomTabsIntent.ACTIVITY_HEIGHT_ADJUSTABLE,
                        request.getIntExtra(CustomTabsIntent.EXTRA_ACTIVITY_HEIGHT_RESIZE_BEHAVIOR, -1))
                    assertNull(request.clipData)
                    for (key in listOf(Browser.EXTRA_HEADERS, Intent.EXTRA_STREAM, Intent.EXTRA_TEXT, Intent.EXTRA_REFERRER)) {
                        assertFalse("Unexpected extra " + key, request.hasExtra(key))
                    }
                    assertEquals(0, request.flags and (Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION))
                    fixture.onMain { fixture.model.pause(); fixture.model.resume() }
                    compose.onNodeWithTag("rig-agent-" + host).assertDoesNotExist()
                    compose.onNodeWithText("Wat moet er gebeuren?").assertIsDisplayed()
                    val after = fixture.model.state.value
                    assertEquals(draft.subject?.uri, after.subject?.uri)
                    assertEquals(draft.motion?.uri, after.motion?.uri)
                    assertEquals(draft.session?.userId, after.session?.userId)
                    assertEquals(draft.step, after.step)
                    assertNull(after.quote)
                    assertNull(after.job)
                }
            }
        }
    }

    @Test fun ownerCanDismissAndChangeLanguageAndLogoutClearsTheSheet() {
        NativeViewModelFixture(funding = "owner-provider") { request ->
            check(request.url.encodedPath == "/api/native/provider-balance")
            val now = System.currentTimeMillis()
            200 to JSONObject().put("availableUsdMicros", 12_340_000).put("currency", "USD")
                .put("fetchedAt", now).put("expiresAt", now + 30_000)
        }.use { fixture ->
            show(fixture)
            compose.onNodeWithText("Taal").performClick()
            compose.onNodeWithText("English").performClick()
            compose.onNodeWithContentDescription("My agent").performClick()
            compose.onNodeWithContentDescription("Your chats and memory", substring = true).performScrollTo().assertIsDisplayed()
            compose.onNodeWithContentDescription("Close").performClick()
            compose.onNodeWithText("Language").performClick()
            compose.onNodeWithText("Français").performClick()
            compose.onNodeWithContentDescription("Mon agent").performClick()
            compose.onNodeWithContentDescription("Vos discussions", substring = true).performScrollTo().assertIsDisplayed()
            fixture.onMain { fixture.store.clearSession(); fixture.model.resume() }
            fixture.awaitState { it.session == null }
            compose.onNodeWithTag("rig-agent").assertDoesNotExist()
            compose.onNodeWithContentDescription("Claude").assertDoesNotExist()
        }
    }

    @Test fun missingBrowserLeavesTheSheetOpenWithAnExplanation() = intercept(unavailable = true) { intents ->
        NativeViewModelFixture { error("Unexpected request") }.use { fixture ->
            show(fixture)
            compose.onNodeWithTag("rig-agent").performClick()
            compose.onNodeWithTag("rig-agent-claude.ai").performClick()
            compose.onNodeWithContentDescription("De chat kon niet worden geopend.", substring = true).performScrollTo().assertIsDisplayed()
            compose.onNodeWithContentDescription("Sluiten").performScrollTo().performClick()
            assertEquals(1, intents.size)
        }
    }
}
