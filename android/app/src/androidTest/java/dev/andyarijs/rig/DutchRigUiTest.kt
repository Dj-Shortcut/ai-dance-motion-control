package dev.andyarijs.rig

import android.content.Context
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Rule
import org.junit.rules.ExternalResource

/** Makes Dutch UI assertions independent of the device language and previous app sessions. */
abstract class DutchRigUiTest {
    // Lower than the Compose rule's default (-1), so the Activity sees Dutch on first composition.
    @get:Rule(order = -2)
    val appLanguage: ExternalResource = object : ExternalResource() {
        private val preferences by lazy {
            InstrumentationRegistry.getInstrumentation().targetContext
                .getSharedPreferences("rig-language", Context.MODE_PRIVATE)
        }
        private var previous: String? = null

        override fun before() {
            previous = preferences.getString("language", null)
            check(preferences.edit().putString("language", "nl").commit())
        }

        override fun after() {
            check(preferences.edit().putString("language", previous).commit())
        }
    }
}
