package dev.andyarijs.rig.media

import android.graphics.Bitmap
import android.net.Uri
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipe
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.Lifecycle
import androidx.media3.common.Player
import androidx.media3.ui.PlayerView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import dev.andyarijs.rig.DutchRigUiTest
import dev.andyarijs.rig.MainActivity
import dev.andyarijs.rig.RigViewModel
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/** Runs the actual Activity, native Compose screens, media decoding and crop gestures.
 * It deliberately stops before login/quotes; no fake login or paid generation. */
@RunWith(AndroidJUnit4::class)
class RigNativeUiTest : DutchRigUiTest() {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    @Test fun selectingEnglishPersistsAcrossActivityRecreation() {
        compose.onNodeWithText("Taal").performClick()
        compose.onNodeWithText("English").performClick()
        compose.onNodeWithText("Make a video").assertIsDisplayed()

        compose.activityRule.scenario.recreate()
        compose.onNodeWithText("Language").assertIsDisplayed()
        compose.onNodeWithText("Make a video").assertIsDisplayed()
    }

    @Test fun pausedPreviewSeeksPreciselyAndReleasesWhenStopped() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val video = File(instrumentation.targetContext.cacheDir, "preview-lifecycle.mp4")
        instrumentation.context.assets.open("native-media-fixture.mp4").use { input -> video.outputStream().use { input.copyTo(it) } }
        lateinit var model: RigViewModel
        try {
            compose.runOnUiThread { model = ViewModelProvider(compose.activity)[RigViewModel::class.java] }
            compose.waitUntil { !model.state.value.busy }
            compose.runOnUiThread { model.step(1); model.select(Uri.fromFile(video), "motion") }
            compose.waitUntil(30_000) { model.state.value.motion != null && !model.state.value.busy }
            fun readyAt(position: Long): Player {
                var found: Player? = null
                compose.waitUntil(30_000) {
                    compose.runOnUiThread {
                        found = playerViews().singleOrNull()?.player?.takeIf {
                            it.playbackState == Player.STATE_READY && it.currentPosition == position
                        }
                    }
                    found != null
                }
                return requireNotNull(found)
            }
            readyAt(0)
            compose.runOnUiThread { model.timing(500, 5) }
            val first = readyAt(500)
            compose.runOnUiThread { model.timing(1500, 5) }
            readyAt(1500)
            compose.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
            instrumentation.runOnMainSync { assertEquals(Player.STATE_IDLE, first.playbackState) }
            compose.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
            assertNotSame(first, readyAt(1500))
        } finally { video.delete() }
    }

    @Test fun leavingWhileOwnVideoPlaysSelectsTheDisplayedMoment() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val clip = File(instrumentation.targetContext.cacheDir, "playing-subject.mp4")
        instrumentation.context.assets.open("native-media-fixture.mp4").use { input ->
            clip.outputStream().use { input.copyTo(it) }
        }
        try {
            lateinit var model: RigViewModel
            compose.runOnUiThread { model = ViewModelProvider(compose.activity)[RigViewModel::class.java] }
            compose.waitUntil { !model.state.value.busy }
            compose.runOnUiThread { model.quality("pro"); model.step(1); model.select(Uri.fromFile(clip), "subject") }
            compose.waitUntil(30_000) { model.state.value.subject != null && !model.state.value.busy }
            lateinit var player: Player
            compose.waitUntil(30_000) {
                var ready = false
                compose.runOnUiThread {
                    playerViews().singleOrNull()?.player?.takeIf { it.playbackState == Player.STATE_READY }?.let {
                        player = it
                        ready = true
                    }
                }
                ready
            }
            compose.runOnUiThread { player.volume = 0f; player.play() }
            var observed = 0L
            compose.waitUntil(15_000) {
                compose.runOnUiThread { observed = player.currentPosition }
                observed >= 1_200
            }
            // Leaving while playing used to export frame zero even after seeing the later frame.
            compose.runOnUiThread { model.step(2) }
            compose.waitUntil(10_000) { model.state.value.frameMs >= observed }
            val selected = model.state.value.frameMs
            compose.runOnUiThread { model.playbackFrame(Uri.parse("file:///previous-subject.mp4"), 0) }
            assertEquals(selected, model.state.value.frameMs)
        } finally { clip.delete() }
    }

    @Test fun nativePhoneFlowRetainsFullSelectionAndPromptWithDraggableCrop() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val source = File(context.cacheDir, "ui-phone-video.mp4")
        InstrumentationRegistry.getInstrumentation().context.assets.open("native-media-fixture.mp4").use { input -> source.outputStream().use { input.copyTo(it) } }
        lateinit var model: RigViewModel
        compose.runOnUiThread { model = ViewModelProvider(compose.activity)[RigViewModel::class.java] }
        try {
            compose.onNodeWithText("Maak een video").assertIsDisplayed()
            screenshot("native-01-start")
            compose.onNodeWithText("Maak een video").performClick()
            compose.onNodeWithText("Kies je bestanden.").assertIsDisplayed()
            // Resume a legacy motion draft that explicitly extracts a frame.
            compose.runOnUiThread { model.quality("pro") }
            compose.onNodeWithText("Kies je beeld.").assertIsDisplayed()
            compose.runOnUiThread { model.select(Uri.fromFile(source), "subject") }
            compose.waitUntil(30_000) { model.state.value.subject != null && !model.state.value.busy }
            compose.runOnUiThread { model.frame(4000); model.select(Uri.fromFile(source), "motion") }
            compose.waitUntil(30_000) { model.state.value.motion != null && !model.state.value.busy }
            assertNull(model.state.value.error)
            assertTrue(model.state.value.subject!!.durationMs > 8000)
            assertEquals(4000, model.state.value.frameMs)
            waitForNativePlayers()
            screenshot("native-02-selected-media")
            compose.onNodeWithText("Meer opties  +").performScrollTo().performClick()
            compose.onNodeWithText("Jouw beeld uitsnijden").performClick()
            compose.waitUntil(30_000) { compose.onAllNodesWithTag("rig-crop-canvas").fetchSemanticsNodes().isNotEmpty() }
            compose.onNodeWithTag("rig-crop-canvas").performTouchInput {
                swipe(Offset(4f, 4f), Offset(width * .15f, height * .15f), 500)
            }
            screenshot("native-03-crop")
            compose.onNodeWithText("Gebruik uitsnede").performClick()
            compose.waitUntil { model.state.value.subjectCrop.left > 0f && model.state.value.subjectCrop.top > 0f }
            compose.onNodeWithText("Verder").performClick()
            compose.onNodeWithText("Waar gebeurt het?").assertIsDisplayed()
            compose.waitUntil(15_000) { compose.onAllNodesWithText("Beeld laden…").fetchSemanticsNodes().isEmpty() }
            compose.onNodeWithText("In de video").performScrollTo().assertIsDisplayed().performClick()
            compose.onNodeWithText("In de video").assertIsSelected()
            screenshot("native-04-placement")
            compose.onNodeWithText("Verder").performClick()
            compose.onNodeWithText("Maak het van jou.").assertIsDisplayed()
            compose.onNode(hasSetTextAction()).performTextReplacement("Neem de dansbewegingen over, met dezelfde camera-afstand.")
            compose.onNodeWithText("Aanmelden en prijs bekijken").assertIsEnabled()
            assertTrue(model.state.value.prompt.startsWith("Neem de dansbewegingen"))
            assertEquals(source.name, model.state.value.motion!!.displayName)
            assertEquals(4000, model.state.value.frameMs)
            screenshot("native-05-prompt")
            // A native activity recreation must not discard an in-memory draft.
            compose.activityRule.scenario.recreate()
            compose.waitForIdle()
            assertEquals(3, model.state.value.step)
            assertTrue(model.state.value.prompt.startsWith("Neem de dansbewegingen"))
            compose.onNodeWithText("Maak het van jou.").performScrollTo().assertIsDisplayed()
            compose.onNodeWithText("Aanmelden en prijs bekijken").assertIsEnabled()
        } finally { source.delete() }
    }

    private fun screenshot(name: String) {
        compose.waitForIdle()
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        compose.waitUntil(10_000) { instrumentation.uiAutomation.rootInActiveWindow?.packageName?.toString() == "dev.andyarijs.rig" }
        assertEquals("A system overlay must not hide the native app during visual QA.", "dev.andyarijs.rig", instrumentation.uiAutomation.rootInActiveWindow?.packageName?.toString())
        val bitmap = instrumentation.uiAutomation.takeScreenshot() ?: return
        val file = File(instrumentation.targetContext.cacheDir, "$name.png")
        try { file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) } }
        finally { bitmap.recycle() }
    }

    private fun waitForNativePlayers() {
        compose.waitUntil(30_000) {
            var ready = false
            compose.runOnUiThread {
                val players = playerViews()
                ready = players.size >= 2 && players.all { it.player?.playbackState == Player.STATE_READY }
            }
            ready
        }
    }

    private fun playerViews(): List<PlayerView> {
        val players = mutableListOf<PlayerView>()
        fun visit(view: android.view.View) {
            if (view is PlayerView) players += view
            if (view is android.view.ViewGroup) for (i in 0 until view.childCount) visit(view.getChildAt(i))
        }
        visit(compose.activity.window.decorView)
        return players
    }
}
