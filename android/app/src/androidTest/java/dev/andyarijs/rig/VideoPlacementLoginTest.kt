package dev.andyarijs.rig

import android.net.Uri
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.ext.junit.runners.AndroidJUnit4
import dev.andyarijs.rig.data.PHOTO_PRO
import dev.andyarijs.rig.data.PHOTO_STANDARD
import dev.andyarijs.rig.data.RigLoginManager
import dev.andyarijs.rig.data.VIDEO_SWAP
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CopyOnWriteArrayList

/** Files chosen before signing in survive the login and lead to the fixed product the customer picks. */
@RunWith(AndroidJUnit4::class)
class VideoPlacementLoginTest : DutchRigUiTest() {
    @get:Rule val compose = createComposeRule()

    @Test fun anonymousSelectionQuotesInTheVideoAfterLogin() {
        withSignedInSelection(listOf(PHOTO_STANDARD, PHOTO_PRO, VIDEO_SWAP)) { fixture, uploads, quotes ->
            compose.onNodeWithTag("rig-mode-video").assertIsEnabled().performClick()
            compose.onNodeWithTag("rig-mode-video").assertIsSelected()
            compose.onNodeWithTag("rig-quality").assertDoesNotExist()
            compose.onNodeWithText("Verder").performClick()
            compose.onNodeWithText("Kost: 2 video's").assertIsDisplayed()
            quote(fixture)
            // The swap also uploads the face close-up and sends it as faceId.
            assertEquals(listOf("image", "video:8", "image"), uploads)
            val request = quotes.single()
            assertEquals(VIDEO_SWAP, request.getString("quality"))
            assertEquals("upload-image", request.getString("imageId"))
            assertEquals("upload-video", request.getString("videoId"))
            assertEquals("upload-image-2", request.getString("faceId"))
            assertEquals("", request.getString("prompt"))
            assertEquals("fal-temporary-links-v1", request.getString("transferPolicy"))
        }
    }

    @Test fun lastThreeSecondsReachTheSwapQuote() {
        withSignedInSelection(listOf(PHOTO_STANDARD, VIDEO_SWAP)) { fixture, uploads, quotes ->
            compose.onNodeWithTag("rig-mode-video").performClick()
            fixture.onMain { fixture.model.fragmentStart(requireNotNull(fixture.model.state.value.motion).durationMs) }
            compose.onNodeWithText("Verder").assertIsEnabled().performClick()
            quote(fixture)
            assertEquals(listOf("image", "video:3", "image"), uploads)
            assertEquals(VIDEO_SWAP, quotes.single().getString("quality"))
        }
    }

    @Test fun anonymousSelectionQuotesProOnThePhotoAfterLogin() {
        withSignedInSelection(listOf(PHOTO_STANDARD, PHOTO_PRO, VIDEO_SWAP)) { fixture, _, quotes ->
            compose.onNodeWithTag("rig-mode-photo").assertIsSelected()
            fixture.onMain { fixture.model.tier(TIER_PRO) }
            compose.onNodeWithText("Pro · kost 2 video's").performScrollTo().assertIsDisplayed()
            compose.onNodeWithText("Verder").performClick()
            quote(fixture)
            val request = quotes.single()
            assertEquals(PHOTO_PRO, request.getString("quality"))
            assertFalse(request.has("transferPolicy"))
            assertEquals(false, request.getBoolean("steadyCamera"))
        }
    }

    @Test fun accountWithoutInTheVideoKeepsThePhotoChoiceAndUploadsNothing() {
        withSignedInSelection(listOf(PHOTO_STANDARD, PHOTO_PRO)) { fixture, uploads, quotes ->
            compose.onNodeWithTag("rig-mode-video").assertIsNotEnabled()
            fixture.onMain { fixture.model.mode(MODE_VIDEO) }
            assertEquals(MODE_PHOTO, fixture.model.state.value.mode)
            compose.onNodeWithText("Verder").assertIsEnabled()
            assertEquals(emptyList<String>(), uploads)
            assertEquals(emptyList<JSONObject>(), quotes)
        }
    }

    @Test fun swapRefusesABlurredFaceBeforeUploadingOrPaying() {
        val blurred: suspend (dev.andyarijs.rig.media.NativeMediaSource, dev.andyarijs.rig.media.NormalizedCrop) -> dev.andyarijs.rig.media.SwapFaceResult =
            { _, _ -> dev.andyarijs.rig.media.SwapFaceResult.Blurry(20.0) }
        withSignedInSelection(listOf(PHOTO_STANDARD, PHOTO_PRO, VIDEO_SWAP), blurred) { fixture, uploads, quotes ->
            compose.onNodeWithTag("rig-mode-video").assertIsEnabled().performClick()
            compose.onNodeWithText("Verder").performClick()
            compose.onNodeWithText("Klaar om te maken").assertIsDisplayed()
            compose.onNodeWithTag("rig-consent").performScrollTo().performClick()
            compose.onNodeWithText("Maak mijn video").assertIsEnabled().performClick()
            val refused = fixture.awaitState { !it.busy && it.error != null }
            assertEquals(SWAP_FACE_MESSAGE, refused.error)
            assertNull(refused.quote)
            assertEquals(emptyList<String>(), uploads)
            assertEquals(emptyList<JSONObject>(), quotes)
        }
    }

    private fun quote(fixture: NativeViewModelFixture) {
        compose.onNodeWithText("Klaar om te maken").assertIsDisplayed()
        compose.onNodeWithText("Maak mijn video").assertIsNotEnabled()
        compose.onNodeWithTag("rig-consent").performScrollTo().performClick()
        compose.onNodeWithText("Maak mijn video").assertIsEnabled().performClick()
        val priced = fixture.awaitState { !it.busy && (it.quote != null || it.error != null) }
        assertNull(priced.error)
        compose.onNodeWithText("Start mijn video").assertIsDisplayed()
    }

    private fun withSignedInSelection(
        qualities: List<String>,
        faceCheck: suspend (dev.andyarijs.rig.media.NativeMediaSource, dev.andyarijs.rig.media.NormalizedCrop) -> dev.andyarijs.rig.media.SwapFaceResult =
            { _, crop -> dev.andyarijs.rig.media.SwapFaceResult.Usable(crop, 500.0) },
        checkSelection: (NativeViewModelFixture, List<String>, List<JSONObject>) -> Unit,
    ) {
        val quotes = CopyOnWriteArrayList<JSONObject>()
        val media = FixedFlowMedia()
        NativeViewModelFixture(funding = "sponsored", qualities = qualities, signedIn = false, swapFaceCheck = faceCheck) { request ->
            when (request.url.encodedPath) {
                "/api/native/auth/exchange" -> 200 to JSONObject().put("accessToken", "rig_native_" + "a".repeat(43))
                    .put("tokenType", "Bearer").put("userId", "u-12345678-1234-4123-8123-123456789abc")
                    .put("expiresAt", System.currentTimeMillis() + 86_400_000).put("currency", "EUR").put("mode", "live")
                "/api/native/assets" -> 200 to media.asset(request)
                "/api/native/generation-quotes" -> {
                    val payload = requestJson(request)
                    quotes.add(payload)
                    val quality = payload.getString("quality")
                    200 to fixedQuote(quality, if (quality == PHOTO_STANDARD) 250 else 500,
                        media.uploads.single { it.startsWith("video:") }.substringAfter(':').toInt(), funding = "sponsored")
                }
                else -> error("Unexpected request ${request.method} ${request.url.encodedPath}")
            }
        }.use { fixture ->
            compose.setContent {
                RigApp(fixture.model, onLogin = { fixture.model.beginLogin() },
                    onConfirm = { fail("No generation may start") }, onRegister = { fail("No registration may start") },
                    onPurchase = { fail("No purchase may start") })
            }
            compose.onNodeWithText("Zet je foto in beweging").assertIsDisplayed()
            fixture.onMain { fixture.model.select(Uri.fromFile(media.photo), "subject") }
            fixture.awaitState { it.subject != null && !it.busy }
            fixture.onMain { fixture.model.select(Uri.fromFile(media.video), "motion") }
            fixture.awaitState { it.motion != null && !it.busy }
            compose.onNodeWithTag("rig-primary").performClick() // Aanmelden
            val state = requireNotNull(fixture.store.read("login")).getString("state")
            val callback = Uri.parse("${RigLoginManager.CALLBACK}?code=${"c".repeat(43)}&state=$state")
            runBlocking(Dispatchers.Main) { fixture.model.completeLogin(callback) }
            assertEquals(fixture.user, fixture.model.state.value.session?.userId)
            val restored = fixture.awaitState { it.subject != null && it.motion != null && it.config != null && !it.busy }
            assertEquals("foto.jpg", restored.subject?.displayName)
            assertEquals("native-media-fixture.mp4", restored.motion?.displayName)
            compose.onNodeWithText("Verder").assertIsEnabled().performClick()
            compose.onNodeWithText("Wat moet er gebeuren?").assertIsDisplayed()
            checkSelection(fixture, media.uploads, quotes)
        }
        media.close()
    }
}
