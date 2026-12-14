package dev.andyarijs.rig

import android.provider.Settings
import androidx.compose.material3.Text
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import dev.andyarijs.rig.data.RigSession
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONObject
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class RigIntroSessionTest {
    @get:Rule val compose = createComposeRule()

    @Test fun verifiedSessionRevealsStudioWithinFramesAndLogoutDoesNotReplayIntro() {
        val state = MutableStateFlow(RigScreenState())
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val motionAllowed = Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) > 0f
        compose.mainClock.autoAdvance = false
        compose.setContent { RigIntro(state) { Text("Studio") } }
        compose.mainClock.advanceTimeBy(80)
        if (motionAllowed) compose.onNodeWithText("Studio").assertDoesNotExist()
        else compose.onNodeWithText("Studio").assertExists()

        val verified = RigSession("fixture", 0, false, "credits", "EUR", JSONObject())
        compose.runOnIdle { state.value = RigScreenState(session = verified) }
        compose.mainClock.advanceTimeBy(80)
        compose.onNodeWithText("Studio").assertExists()
        compose.runOnIdle { state.value = RigScreenState() }
        compose.mainClock.advanceTimeBy(80)
        compose.onNodeWithText("Studio").assertExists()
    }
}
