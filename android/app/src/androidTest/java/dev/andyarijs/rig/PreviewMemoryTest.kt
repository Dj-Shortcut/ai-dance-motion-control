package dev.andyarijs.rig

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Log
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.State
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.compose.LocalLifecycleOwner
import dev.andyarijs.rig.media.visiblePreview
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import java.io.File
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.timer

class PreviewMemoryTest {
    @get:Rule val compose = createComposeRule()

    @Test fun posterDecodeIsBoundedEvenForHighlyCompressedFiles() {
        FixedFlowMedia(2160, 3840).use { files ->
            assertTrue(files.photo.length() < 1024 * 1024)
            val original = requireNotNull(BitmapFactory.decodeFile(files.photo.path))
            val before = original.allocationByteCount
            original.recycle()
            val poster = requireNotNull(decodeFilterPoster(files.photo.path))
            try {
                assertTrue(maxOf(poster.width, poster.height) <= 768)
                assertTrue(poster.allocationByteCount <= before / 16)
                Log.i("RigPreviewTest", "poster bytes before=$before after=${poster.allocationByteCount}")
            } finally { poster.recycle() }
        }
    }

    @Test fun stoppedCompositionDropsItsPreviewAndReloadsOnReturn() {
        val owner = compose.runOnUiThread {
            object : LifecycleOwner {
                override val lifecycle = LifecycleRegistry(this)
            }.apply { lifecycle.currentState = Lifecycle.State.STARTED }
        }
        val loads = AtomicInteger()
        lateinit var preview: State<Result<Bitmap?>?>
        FixedFlowMedia().use { files ->
            compose.setContent {
                CompositionLocalProvider(LocalLifecycleOwner provides owner) {
                    val state = visiblePreview(files.photo) {
                        loads.incrementAndGet()
                        withContext(Dispatchers.IO) { decodeFilterPoster(files.photo.path) }
                    }
                    SideEffect { preview = state }
                }
            }
            compose.waitForIdle()
            repeat(2) { index ->
                compose.waitUntil(10_000) { preview.value?.getOrNull() != null }
                assertEquals(index + 1, loads.get())
                compose.runOnIdle { owner.lifecycle.currentState = Lifecycle.State.CREATED }
                compose.waitUntil(10_000) { preview.value == null }
                if (index == 0) compose.runOnIdle { owner.lifecycle.currentState = Lifecycle.State.STARTED }
            }
            compose.runOnIdle { owner.lifecycle.currentState = Lifecycle.State.DESTROYED }
        }
    }
}

// Debug-process samples for local comparisons only. Android vitals uses real devices
// and a multi-day P90. Never log the contents of /proc or any media identifiers.
internal fun sampleSwapPreviewMemory(block: () -> Unit) {
    val peakKiB = AtomicInteger()
    val status = File("/proc/self/status")
    val sampler = timer(daemon = true, period = 100) {
        val sample = runCatching {
            status.useLines { lines ->
                lines.filter { it.startsWith("RssAnon:") || it.startsWith("VmSwap:") }
                    .map { it.substringAfter(':').trim().substringBefore(' ').toInt() }
                    .toList().takeIf { it.size == 2 }?.sum()
            }
        }.getOrNull()
        if (sample != null) peakKiB.set(maxOf(peakKiB.get(), sample))
    }
    try { block() } finally {
        sampler.cancel()
        if (peakKiB.get() > 0) Log.i("RigPreviewTest", "swap preview peak KiB=${peakKiB.get()}")
    }
}
