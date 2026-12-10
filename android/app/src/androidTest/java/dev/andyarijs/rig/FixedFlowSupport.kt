package dev.andyarijs.rig

import android.graphics.Bitmap
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.test.platform.app.InstrumentationRegistry
import okhttp3.Request
import okio.Buffer
import org.json.JSONObject
import java.io.Closeable
import java.io.File
import java.nio.file.Files
import java.util.concurrent.CopyOnWriteArrayList

/** Synthetic local media for the fixed flow. Nothing leaves the in-process HTTP fixture. */
internal class FixedFlowMedia(photoWidth: Int = 720, photoHeight: Int = 1280) : Closeable {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val directory = Files.createTempDirectory(instrumentation.targetContext.cacheDir.toPath(), "fixed-flow").toFile()
    val uploads = CopyOnWriteArrayList<String>()
    val photo: File = File(directory, "foto.jpg").also { file ->
        val bitmap = Bitmap.createBitmap(photoWidth, photoHeight, Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(0xFF3366AA.toInt())
        try { file.outputStream().use { check(bitmap.compress(Bitmap.CompressFormat.JPEG, 90, it)) } } finally { bitmap.recycle() }
    }
    /** 720×1280, 30 fps, just under nine seconds. */
    val video: File get() = copy("native-media-fixture.mp4")
    /** 320×480, 15 fps, 23 seconds: long enough for every maximum, too small for a swap. */
    val longSmallVideo: File get() = copy("motion-23s.mp4")

    private fun copy(asset: String): File = File(directory, asset).also { file ->
        if (!file.isFile) instrumentation.context.assets.open(asset).use { input -> file.outputStream().use { input.copyTo(it) } }
    }

    fun asset(request: Request): JSONObject {
        val kind = requireNotNull(request.header("X-Rig-Asset-Kind"))
        val earlier = uploads.count { it.substringBefore(':') == kind }
        uploads.add(kind + (request.header("X-Rig-Duration-Seconds")?.let { ":$it" } ?: ""))
        val id = if (earlier == 0) "upload-$kind" else "upload-$kind-${earlier + 1}"
        return JSONObject().put("id", id).put("kind", kind).put("status", "ready")
    }

    override fun close() { directory.deleteRecursively() }
}

internal fun requestJson(request: Request): JSONObject =
    JSONObject(Buffer().also { requireNotNull(request.body).writeTo(it) }.readUtf8())

/** A server quote for one fixed product, in the shape /generation-quotes returns. */
internal fun fixedQuote(quality: String, priceCents: Long, seconds: Int, funding: String = "credits"): JSONObject =
    JSONObject().put("id", "quote-$quality").put("approvalToken", "a".repeat(43)).put("idempotencyKey", "intent-$quality")
        .put("quality", quality).put("durationSeconds", seconds).put("funding", funding).apply {
            if (funding != "owner-provider") put("priceCents", priceCents).put("currency", "EUR")
            else put("providerCurrency", "USD").put("providerEstimateUsdMicros", 1_000_000)
            if (quality == "video-swap") put("transferPolicy", "fal-temporary-links-v1")
        }

/** Stores a PNG of the screen in the app cache, for the language check script to pull. */
internal fun ComposeContentTestRule.saveScreen(name: String) {
    waitForIdle()
    val device = InstrumentationRegistry.getInstrumentation()
    device.waitForIdleSync()
    // Compose idles before Android has finished animating its separate dialog windows.
    android.os.SystemClock.sleep(500)
    val image = requireNotNull(device.uiAutomation.takeScreenshot())
    try {
        File(device.targetContext.cacheDir, "$name.png").outputStream().use {
            check(image.compress(Bitmap.CompressFormat.PNG, 100, it))
        }
    } finally { image.recycle() }
}
