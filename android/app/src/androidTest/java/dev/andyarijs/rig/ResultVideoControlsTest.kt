package dev.andyarijs.rig

import android.net.Uri
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.ui.PlayerView
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** The finished video: play and a time bar, out of the way while it plays. */
@androidx.annotation.OptIn(UnstableApi::class)
@RunWith(AndroidJUnit4::class)
class ResultVideoControlsTest : DutchRigUiTest() {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    private fun players(view: View): List<PlayerView> = when (view) {
        is PlayerView -> listOf(view)
        is ViewGroup -> (0 until view.childCount).flatMap { players(view.getChildAt(it)) }
        else -> emptyList()
    }
    private fun <T> onPlayer(read: (PlayerView) -> T): T = compose.runOnUiThread { read(players(compose.activity.window.decorView).single()) }

    @Test fun controlsFadeWhileTheVideoPlaysAndStayAwayWhenItStartsAgain() = FixedFlowMedia().use { media ->
        compose.setContent { NativeVideo(Uri.fromFile(media.video), 0, { _, _ -> }, Modifier.fillMaxWidth().height(360.dp)) }
        compose.waitUntil(15_000) { onPlayer { it.player?.playbackState == Player.STATE_READY } }
        assertTrue("A waiting video shows its play button", onPlayer { it.isControllerFullyVisible })
        compose.saveScreen("result-video-waiting")

        onPlayer { view ->
            // Starts near the end, so the short fixture reaches the end during this test.
            view.player!!.seekTo(view.player!!.duration - 1_500)
            view.findViewById<View>(androidx.media3.ui.R.id.exo_play_pause).performClick()
        }
        compose.waitUntil(10_000) { onPlayer { it.player!!.isPlaying } }
        SystemClock.sleep(4_000)
        compose.saveScreen("result-video-playing")
        assertTrue("A short video starts again by itself", onPlayer { it.player!!.isPlaying })
        assertFalse("Nothing covers the video", onPlayer { it.isControllerFullyVisible })

        onPlayer { it.performClick() }
        compose.waitUntil(5_000) { onPlayer { it.isControllerFullyVisible } }
        compose.saveScreen("result-video-tapped")
    }
}
