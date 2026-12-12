package dev.andyarijs.rig

import android.net.Uri
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.isEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.ext.junit.runners.AndroidJUnit4
import dev.andyarijs.rig.data.VIDEO_SWAP
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.security.MessageDigest

/** Choosing a ready-made clip, with an in-process filter host. Nothing paid can start. */
@RunWith(AndroidJUnit4::class)
class FilterGalleryTest : DutchRigUiTest() {
    @get:Rule val compose = createComposeRule()

    private fun gallery(check: (NativeViewModelFixture, FixedFlowMedia) -> Unit) = FixedFlowMedia().use { media ->
        val clip = media.video.readBytes()
        val digest = MessageDigest.getInstance("SHA-256").digest(clip).joinToString("") { "%02x".format(it) }
        val list = JSONObject().put("version", 1).put("filters", JSONArray().put(JSONObject().put("id", "paard")
            .put("name", JSONObject().put("nl", "Te paard").put("en", "On horseback").put("fr", "À cheval")).put("seconds", 8).put("mode", "video")
            .put("video", "clips/paard-0123456789ab.mp4").put("poster", "posters/paard-0123456789ab.jpg").put("bytes", clip.size)
            .put("sha256", digest).put("maker", "Tima Miroshnichenko").put("source", "https://www.pexels.com/video/a-man-riding-a-horse-5087894/")))
        NativeViewModelFixture(filterHost = { path -> when {
            path == "filters.json" -> list.toString().toByteArray()
            path.startsWith("clips/") -> clip
            path.startsWith("posters/") -> media.photo.readBytes()
            else -> null
        } }) { request -> error("Unexpected request: ${request.url.encodedPath}") }.use { fixture ->
            compose.setContent {
                RigApp(fixture.model, onLogin = {}, onConfirm = { fail("No video may start") }, onRegister = {}, onPurchase = { fail("No purchase may start") })
            }
            fixture.awaitState { it.config != null && !it.busy }
            check(fixture, media)
        }
    }

    private fun chooseHorse(fixture: NativeViewModelFixture) {
        compose.waitUntil(10_000) { compose.onAllNodes(hasTestTag("rig-filter-paard")).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("rig-filter-paard").performScrollTo().performClick()
        compose.waitUntil(10_000) { compose.onAllNodes(hasTestTag("rig-filter-use")).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("Video: Tima Miroshnichenko via Pexels").assertIsDisplayed()
        compose.waitUntil(20_000) { compose.onAllNodes(hasTestTag("rig-filter-use") and isEnabled()).fetchSemanticsNodes().isNotEmpty() }
        compose.saveScreen("filter-sheet-test")
        compose.onNodeWithTag("rig-filter-use").performClick()
        fixture.awaitState { it.motion != null && !it.busy }
    }

    @Test fun aFilterBecomesTheVideoAndKeepsItsCredit() = gallery { fixture, media ->
        chooseHorse(fixture)
        val state = fixture.model.state.value
        assertEquals("paard", state.filter?.id)
        assertEquals("A horse only stays with 'In de video'", VIDEO_SWAP, state.quality)
        assertTrue(state.duration >= 3)
        compose.onNodeWithTag("rig-filter-paard").assertIsSelected()
        compose.onNodeWithText("Video: Tima Miroshnichenko via Pexels").performScrollTo().assertIsDisplayed()

        fixture.onMain { fixture.model.select(Uri.fromFile(media.photo), "subject") }
        fixture.awaitState { it.filesReady && !it.busy }
        fixture.recreate()
        assertEquals("The credit survives closing the app", "Tima Miroshnichenko", fixture.awaitState { it.motion != null }.filter?.maker)
    }

    @Test fun anOwnVideoRemovesTheCredit() = gallery { fixture, media ->
        chooseHorse(fixture)
        fixture.onMain { fixture.model.select(Uri.fromFile(media.video), "motion") }
        fixture.awaitState { it.filter == null && !it.busy }
        assertNull(fixture.model.state.value.filter)
        compose.onNodeWithTag("rig-filter-credit").assertDoesNotExist()
    }
}
