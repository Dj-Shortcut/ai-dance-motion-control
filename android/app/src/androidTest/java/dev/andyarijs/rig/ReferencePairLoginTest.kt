package dev.andyarijs.rig

import android.graphics.Bitmap
import android.net.Uri
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import dev.andyarijs.rig.data.PROMPT_EDIT
import dev.andyarijs.rig.data.REFERENCE_PAIR
import dev.andyarijs.rig.data.RigLoginManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

@RunWith(AndroidJUnit4::class)
class ReferencePairLoginTest {
    @Test fun compatiblePairKeepsSourcesAndPromptWhenLoginOffersPromptEdit() = checkFallback(false, listOf(PROMPT_EDIT))
    @Test fun reversedPairRequiresExplicitReselectWhenLoginOffersPromptEdit() = checkFallback(true, listOf(PROMPT_EDIT))
    @Test fun limitedInvitationDoesNotSilentlySubmitAnUnrelatedModel() = checkFallback(false, listOf("pro"))

    private fun checkFallback(reversed: Boolean, qualities: List<String>) {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val dir = instrumentation.targetContext.cacheDir
        val photo = File.createTempFile("ref", ".jpeg", dir)
        val video = File.createTempFile("ref", ".mp4", dir)
        try {
            val bitmap = Bitmap.createBitmap(480,480,Bitmap.Config.ARGB_8888)
            try { photo.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG,90,it) } } finally { bitmap.recycle() }
            instrumentation.context.assets.open("reference-exact-3s.mp4").use { input -> video.outputStream().use { input.copyTo(it) } }
            NativeViewModelFixture(qualities = qualities, signedIn = false) { req ->
                when (req.url.encodedPath) {
                    "/api/native/auth/exchange" -> 200 to JSONObject().put("accessToken","rig_native_" + "a".repeat(43))
                        .put("tokenType","Bearer").put("userId","u-12345678-1234-4123-8123-123456789abc")
                        .put("expiresAt", System.currentTimeMillis() + 86_400_000).put("currency","EUR").put("mode","live")
                    else -> error("Unexpected network traffic before the user reviews the change")
                }
            }.use { fixture ->
                val a = Uri.fromFile(if (reversed) video else photo)
                val b = Uri.fromFile(if (reversed) photo else video)
                fixture.onMain { fixture.model.step(1); fixture.model.select(a,"subject") }
                fixture.awaitState { it.subject?.uri == a && !it.busy }
                fixture.onMain { fixture.model.select(b,"motion") }
                fixture.awaitState { it.motion?.uri == b && !it.busy }
                fixture.onMain { fixture.model.step(3); fixture.model.prompt("Put A in B"); fixture.model.beginLogin() }
                assertEquals(REFERENCE_PAIR, fixture.model.state.value.quality)
                val nonce = fixture.store.read("login")!!.getString("state")
                val callback = Uri.parse("${RigLoginManager.CALLBACK}?code=${"c".repeat(43)}&state=$nonce")
                runBlocking(Dispatchers.Main) { fixture.model.completeLogin(callback) }
                val result = fixture.model.state.value
                assertEquals(fixture.user, result.session?.userId)
                assertEquals("Put A in B",result.prompt)
                assertEquals(a,result.subject?.uri)
                assertEquals(b,result.motion?.uri)
                assertEquals(reversed,result.needsLegacyPhoto)
                assertEquals(reversed,result.needsLegacyVideo)
                assertEquals(if (reversed) 1 else 2,result.step)
                assertEquals(PROMPT_EDIT.takeIf { it in qualities },result.quality)
                assertNull(result.quote)
            }
        } finally { photo.delete(); video.delete() }
    }
}
