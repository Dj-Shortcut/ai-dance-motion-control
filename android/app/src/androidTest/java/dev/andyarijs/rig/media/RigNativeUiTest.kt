package dev.andyarijs.rig.media

import android.graphics.Bitmap
import android.net.Uri
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipe
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import dev.andyarijs.rig.DutchRigUiTest
import dev.andyarijs.rig.MainActivity
import dev.andyarijs.rig.RigFlowStep
import dev.andyarijs.rig.RigViewModel
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/** Runs the actual Activity, native Compose screens, media decoding and crop gestures.
 * It deliberately stops before login/quotes; no fake login or paid generation. The
 * fixed flow has no video player before the result, so there is no preview test here. */
@RunWith(AndroidJUnit4::class)
class RigNativeUiTest : DutchRigUiTest() {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    @Test fun selectingEnglishPersistsAcrossActivityRecreation() {
        compose.onNodeWithText("Taal").performClick()
        compose.onNodeWithText("English").performClick()
        compose.onNodeWithText("Bring your photo to life").assertIsDisplayed()

        compose.activityRule.scenario.recreate()
        compose.onNodeWithText("Language").assertIsDisplayed()
        compose.onNodeWithText("Bring your photo to life").assertIsDisplayed()
    }

    @Test fun nativeStartScreenKeepsBothFilesAndTheDraggedCropAcrossRecreation() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val source = File(context.cacheDir, "ui-phone-video.mp4")
        val photo = File(context.cacheDir, "ui-phone-photo.jpg")
        instrumentation.context.assets.open("native-media-fixture.mp4").use { input -> source.outputStream().use { input.copyTo(it) } }
        val bitmap = Bitmap.createBitmap(720, 1280, Bitmap.Config.ARGB_8888)
        try { bitmap.eraseColor(0xFF447755.toInt()); photo.outputStream().use { check(bitmap.compress(Bitmap.CompressFormat.JPEG, 90, it)) } }
        finally { bitmap.recycle() }
        lateinit var model: RigViewModel
        compose.runOnUiThread { model = ViewModelProvider(compose.activity)[RigViewModel::class.java] }
        try {
            compose.onNodeWithText("Zet je foto in beweging").assertIsDisplayed()
            compose.onNodeWithText("Eén foto + één video = jouw nieuwe video.").assertIsDisplayed()
            compose.onNodeWithTag("rig-pick-photo").assertIsDisplayed()
            compose.onNodeWithTag("rig-pick-video").assertIsDisplayed()
            screenshot("native-01-start")
            compose.runOnUiThread { model.select(Uri.fromFile(photo), "subject") }
            compose.waitUntil(30_000) { model.state.value.subject != null && !model.state.value.busy }
            compose.runOnUiThread { model.select(Uri.fromFile(source), "motion") }
            compose.waitUntil(30_000) { model.state.value.motion != null && !model.state.value.busy }
            assertNull(model.state.value.error)
            assertTrue(model.state.value.motion!!.durationMs > 8000)
            screenshot("native-02-selected-media")
            compose.onNodeWithText("Foto bijsnijden").performScrollTo().performClick()
            compose.waitUntil(30_000) { compose.onAllNodesWithTag("rig-crop-canvas").fetchSemanticsNodes().isNotEmpty() }
            compose.onNodeWithTag("rig-crop-canvas").performTouchInput {
                swipe(Offset(4f, 4f), Offset(width * .15f, height * .15f), 500)
            }
            screenshot("native-03-crop")
            compose.onNodeWithText("Gebruik uitsnede").performClick()
            compose.waitUntil { model.state.value.subjectCrop.left > 0f && model.state.value.subjectCrop.top > 0f }
            val crop = model.state.value.subjectCrop
            // A native activity recreation must not discard the in-memory selection.
            compose.activityRule.scenario.recreate()
            compose.waitForIdle()
            assertEquals(RigFlowStep.START, model.state.value.step)
            assertEquals(source.name, model.state.value.motion!!.displayName)
            assertEquals(photo.name, model.state.value.subject!!.displayName)
            assertEquals(crop, model.state.value.subjectCrop)
            compose.onNodeWithText("Zet je foto in beweging").assertIsDisplayed()
        } finally { source.delete(); photo.delete() }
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
}
