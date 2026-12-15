package dev.andyarijs.rig

import android.app.Activity
import android.app.Instrumentation
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.provider.Browser
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.Clipboard
import androidx.compose.ui.platform.ClipEntry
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
                    compose.waitUntil(5_000) { intents.size >= i + 1 && fixture.model.chatWindow == null }
                    compose.waitForIdle()
                    assertEquals(i + 1, intents.size)
                    val request = intents[i]
                    assertTrue(CustomTabsIntent.isBackgroundInteractionEnabled(request))
                    assertEquals(InstrumentationRegistry.getInstrumentation().targetContext.resources.displayMetrics.heightPixels / 2,
                        CustomTabsIntent.getInitialActivityHeightPx(request))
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
            compose.waitUntil(5_000) { intents.isNotEmpty() }
            compose.onNodeWithTag("rig-agent-favorite").assertDoesNotExist()
            compose.onNodeWithContentDescription("De chat kon niet worden geopend.", substring = true).performScrollTo().assertIsDisplayed()
            compose.onNodeWithContentDescription("Sluiten").performScrollTo().performClick()
            assertEquals(1, intents.size)
        }
    }

    @Test fun pinChangeRemoveAndSingleTapNeverMixProvidersOrAccounts() = intercept { intents ->
        NativeViewModelFixture { error("No server access") }.use { fixture ->
            show(fixture)
            val key = "chat-favorite-" + fixture.user
            val button = compose.onNodeWithTag("rig-agent")
            val quick = compose.onNodeWithTag("rig-agent-favorite")
            fun pin(id: String, expect: String?) {
                val star = compose.onNodeWithTag("rig-agent-star-" + id)
                star.performScrollTo().assertIsEnabled().performClick()
                compose.waitUntil(5_000) { fixture.store.read(key)?.optString("id") == expect }
                compose.waitForIdle()
                if (expect == id) star.assertIsOn() else star.assertIsOff()
            }
            quick.assertDoesNotExist()
            button.performClick()
            pin("gemini", "gemini")
            pin("claude", "claude")
            compose.onNodeWithTag("rig-agent-star-gemini").assertIsOff()
            compose.saveScreen("agent-pinned")
            assertEquals(0, intents.size)
            compose.onNodeWithContentDescription("Sluiten").performClick()
            compose.saveScreen("agent-quick")
            quick.assertContentDescriptionEquals("Open Claude").performClick()
            compose.waitUntil(5_000) { intents.size == 1 && fixture.model.chatWindow == null }
            assertEquals("https://claude.ai/", intents.single().dataString)
            button.performClick()
            compose.onNodeWithTag("rig-agent-grok.com").performClick()
            compose.waitUntil(5_000) { intents.size == 2 && fixture.model.chatWindow == null }
            assertEquals("https://grok.com/", intents.last().dataString)
            quick.assertContentDescriptionEquals("Open Claude")
            button.performClick()
            pin("claude", null)
            compose.onNodeWithContentDescription("Sluiten").performClick()
            quick.assertDoesNotExist()
            assertEquals(2, intents.size)
        }
    }

    @Test fun chosenLogoIsScopedToCurrentAccountAndCanOnlyOpenKnownSites() = intercept { intents ->
        NativeViewModelFixture(setupStore = { store ->
            store.write("chat-favorite-another", JSONObject().put("id","claude"))
            store.write("chat-favorite-" + store.session()!!.userId, JSONObject().put("id","https://untrusted.invalid"))
        }) { error("No upload") }.use { fixture ->
            show(fixture)
            compose.onNodeWithTag("rig-agent").performClick()
            compose.onNodeWithTag("rig-agent-star-claude").assertIsOff()
            compose.onNodeWithContentDescription("Sluiten").performClick()
            compose.onNodeWithTag("rig-agent-favorite").assertDoesNotExist()
            assertTrue(intents.isEmpty())
        }
    }

    @Test fun openChatKeepsThePrimaryActionAndMediaReachableAndMinimizeRestoresSpace() {
        FixedFlowMedia().use { files ->
            NativeViewModelFixture { error("No upload") }.use { fixture ->
                val m = fixture.model
                fixture.onMain { m.select(Uri.fromFile(files.photo), "subject") }
                fixture.awaitState { it.subject != null && !it.busy }
                fixture.onMain { m.select(Uri.fromFile(files.video), "motion") }
                val draft = fixture.awaitState { it.motion != null && !it.busy }
                show(fixture)
                val primary = compose.onNodeWithTag("rig-primary")
                val fullBottom = primary.fetchSemanticsNode().boundsInRoot.bottom
                val panel = RigChatWindow()
                fixture.onMain { m.chatWindow = panel }
                val compactBottom = primary.assertIsDisplayed().fetchSemanticsNode().boundsInRoot.bottom
                assertTrue(compactBottom < fullBottom * .6f)
                compose.onNodeWithTag("rig-pick-video").performScrollTo().assertIsDisplayed()
                primary.performClick()
                fixture.awaitState { it.step == RigFlowStep.CHOOSE }
                primary.assertIsDisplayed().assertIsEnabled()
                compose.onNodeWithText("Wat moet er gebeuren?").assertIsDisplayed()
                assertEquals(draft.subject, m.state.value.subject)
                assertEquals(draft.motion, m.state.value.motion)
                assertNull(m.state.value.quote)
                assertNull(m.state.value.job)
                fixture.onMain { panel.onMinimized(android.os.Bundle()) }
                assertEquals(fullBottom, primary.fetchSemanticsNode().boundsInRoot.bottom, 2f)
                fixture.onMain { panel.onUnminimized(android.os.Bundle()) }
                assertEquals(compactBottom, primary.fetchSemanticsNode().boundsInRoot.bottom, 2f)
                fixture.onMain { m.closeChat(); panel.onUnminimized(android.os.Bundle()) }
                assertFalse(panel.visible)
                assertEquals(fullBottom, primary.fetchSemanticsNode().boundsInRoot.bottom, 2f)
            }
        }
    }

    @Test fun copyAndOpenOnlyUsesReviewedTextAndNeverPutsItInTheBrowserRequest() = intercept { intents ->
        val clips = mutableListOf<ClipEntry>()
        var deny = true
        val fake = object : Clipboard {
            override val nativeClipboard: android.content.ClipboardManager get() = error("No device clipboard")
            override suspend fun getClipEntry(): ClipEntry? = error("Never read the clipboard")
            override suspend fun setClipEntry(clipEntry: ClipEntry?) {
                if (deny) throw SecurityException()
                clips.add(requireNotNull(clipEntry))
            }
        }
        NativeViewModelFixture { error("No external access") }.use { fixture ->
            compose.setContent {
                CompositionLocalProvider(LocalClipboard provides fake) {
                    RigApp(fixture.model, onLogin = { fail() }, onConfirm = { fail() },
                        onRegister = { fail() }, onPurchase = { fail() })
                }
            }
            fixture.onMain { fixture.model.showError(IllegalArgumentException("Deze foto kan niet worden gelezen.")) }
            compose.onNodeWithTag("rig-agent-help").performClick()
            val preview = compose.onNodeWithTag("rig-agent-help-preview")
            preview.assertTextContains("Deze foto kan niet worden gelezen.", substring = true)
            val text = preview.fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsProperties.Text].single().text
            compose.saveScreen("agent-help")
            compose.onNodeWithTag("rig-agent-help-copy").assertIsDisplayed()
            assertTrue(clips.isEmpty() && intents.isEmpty())
            val open = compose.onNodeWithTag("rig-agent-help-chatgpt")
            open.performScrollTo().performClick()
            compose.onNodeWithText("Kopiëren is niet gelukt.", substring = true).assertExists()
            assertTrue(intents.isEmpty())
            compose.runOnIdle { deny = false }
            open.performScrollTo().performClick()
            compose.waitForIdle()
            compose.waitUntil(5_000) { intents.size == 1 && fixture.model.chatWindow == null }
            assertEquals(text, clips.single().clipData.getItemAt(0).text.toString())
            assertEquals("https://chatgpt.com/", intents.single().dataString)
            assertFalse(intents.single().hasExtra(Intent.EXTRA_TEXT))
            assertNull(intents.single().clipData)
            preview.assertDoesNotExist()
            compose.onNodeWithTag("rig-agent-favorite").assertContentDescriptionEquals("Open ChatGPT")
            assertNull(fixture.model.state.value.job)
        }
    }

    @Test fun recentChatIsOneTapWithoutSettingAnyStar() = intercept { intents ->
        NativeViewModelFixture { error("No server access") }.use { fixture ->
            show(fixture)
            val quick = compose.onNodeWithTag("rig-agent-favorite")
            for ((i, host) in listOf("claude.ai", "grok.com").withIndex()) {
                compose.onNodeWithTag("rig-agent").performClick()
                compose.onNodeWithTag("rig-agent-" + host).performClick()
                compose.waitForIdle()
                compose.waitUntil(5_000) { intents.size == i + 1 && fixture.model.chatWindow == null }
                // Wait for the independent preference write before tapping the next shortcut.
                compose.waitUntil(5_000) {
                    compose.onAllNodes(hasTestTag("rig-agent-favorite") and isEnabled()).fetchSemanticsNodes().size == 1
                }
                quick.assertContentDescriptionEquals(if (i == 0) "Open Claude" else "Open Grok")
            }
            quick.performClick()
            compose.waitForIdle()
            compose.waitUntil(5_000) { intents.size == 3 && fixture.model.chatWindow == null }
            assertEquals("https://grok.com/", intents.last().dataString)
            compose.onNodeWithTag("rig-agent").performClick()
            compose.onNodeWithTag("rig-agent-star-grok").assertIsOff()
        }
    }
}
