package dev.andyarijs.rig.media

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.net.Uri
import androidx.exifinterface.media.ExifInterface
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/** Executes Android's real decoders and hardware/software MediaCodec exporters.
 * No network, provider key, quote or paid generation is involved. */
@RunWith(AndroidJUnit4::class)
class RigMediaInstrumentationTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val preparer = RigMediaPreparer(context)

    @Test fun phonePhotoAppliesExifRotationBeforeCropAndStripsMetadata(): Unit = runBlocking {
        val original = File(context.cacheDir, "orientation-test.jpg")
        val bitmap = Bitmap.createBitmap(1400, 900, Bitmap.Config.ARGB_8888)
        Canvas(bitmap).apply {
            drawColor(Color.RED)
            drawRect(700f, 0f, 1400f, 900f, android.graphics.Paint().apply { color = Color.BLUE })
        }
        original.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, 95, it) }
        bitmap.recycle()
        ExifInterface(original).apply {
            setAttribute(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_ROTATE_90.toString())
            setAttribute(ExifInterface.TAG_GPS_LATITUDE, "50/1,0/1,0/1")
            saveAttributes()
        }
        try {
            val source = preparer.inspect(Uri.fromFile(original))
            assertEquals(900, source.width)
            assertEquals(1400, source.height)
            // After the EXIF rotation the blue right half is the displayed bottom half.
            val check = preparer.photoCheckBitmap(source, 0, NormalizedCrop(0f, .5f, 1f, 1f))
            try {
                assertEquals(900, check.width)
                assertEquals(700, check.height)
                val pixel = check.getPixel(check.width / 2, check.height / 2)
                assertTrue(Color.blue(pixel) > 180 && Color.red(pixel) < 80)
            } finally { check.recycle() }
            val asset = preparer.prepareImage(source)
            try {
                assertEquals(900, asset.width)
                assertEquals(1400, asset.height)
                assertTrue(asset.file.canonicalPath.startsWith(context.cacheDir.canonicalPath + "/rig-media/"))
                assertTrue(asset.sizeBytes in 1..RigMediaLimits.MAX_ASSET_BYTES)
                val exif = ExifInterface(asset.file)
                assertNull(exif.getAttribute(ExifInterface.TAG_GPS_LATITUDE))
                assertTrue(exif.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_UNDEFINED) in setOf(ExifInterface.ORIENTATION_UNDEFINED, ExifInterface.ORIENTATION_NORMAL))
                BitmapFactory.decodeFile(asset.file.absolutePath).also { assertEquals(900, it.width); assertEquals(1400, it.height); it.recycle() }
            } finally { asset.file.delete() }
        } finally { original.delete() }
    }

    @Test fun croppedVideoReferencePreviewMatchesTheSealedJpeg(): Unit = runBlocking {
        val file = fixture()
        try {
            val source = preparer.inspect(Uri.fromFile(file))
            val crop = NormalizedCrop(.25f, .25f, .75f, .75f)
            val visible = preparer.previewBitmap(source, 5000, crop, maxSide = 640)
            val reference = preparer.prepareFrame(source, 5000, crop)
            try {
                val jpeg = BitmapFactory.decodeFile(reference.file.absolutePath)
                try {
                    assertEquals(visible.width, jpeg.width)
                    assertEquals(visible.height, jpeg.height)
                    // Corners verify framing, center verifies the selected moment.
                    for ((x, y) in listOf(12 to 12, 335 to 12, 12 to 610, 335 to 610, 180 to 320)) {
                        val seen = visible.getPixel(x, y)
                        val sent = jpeg.getPixel(x, y)
                        assertTrue(kotlin.math.abs(Color.red(seen) - Color.red(sent)) < 12)
                        assertTrue(kotlin.math.abs(Color.green(seen) - Color.green(sent)) < 12)
                        assertTrue(kotlin.math.abs(Color.blue(seen) - Color.blue(sent)) < 12)
                    }
                    val center = jpeg.getPixel(180, 320)
                    assertTrue(Color.red(center) > 180 && Color.blue(center) > 180 && Color.green(center) < 80)
                } finally { jpeg.recycle() }
            } finally { visible.recycle(); reference.file.delete() }
        } finally { file.delete() }
    }

    @Test fun selectedFrameIsJpegAndMotionIsActuallyTrimmedCroppedH264Aac(): Unit = runBlocking {
        val sourceFile = fixture()
        try {
            val source = preparer.inspect(Uri.fromFile(sourceFile))
            assertTrue(source.isVideo)
            assertEquals(720, source.width)
            assertEquals(1280, source.height)
            assertTrue(source.durationMs >= 8900)
            val check = preparer.photoCheckBitmap(source, 5000, NormalizedCrop(.25f, .25f, .75f, .75f))
            try {
                assertEquals(360, check.width)
                assertEquals(640, check.height)
                val pixel = check.getPixel(check.width / 2, check.height / 2)
                assertTrue(Color.red(pixel) > 180 && Color.green(pixel) < 80 && Color.blue(pixel) > 180)
            } finally { check.recycle() }
            val frame = preparer.prepareFrame(source, 5000)
            try {
                assertEquals("image/jpeg", frame.mimeType)
                assertNull(frame.durationSeconds)
                val photo = BitmapFactory.decodeFile(frame.file.absolutePath)
                val pixel = photo.getPixel(photo.width / 2, photo.height / 2)
                photo.recycle()
                assertTrue("Frame at five seconds must show the magenta marker",
                    Color.red(pixel) > 180 && Color.green(pixel) < 80 && Color.blue(pixel) > 180)
            }
            finally { frame.file.delete() }
            val crop = NormalizedCrop(.25f, .25f, .75f, .75f)
            val motion = preparer.prepareMotion(source, 2000, 5, crop, keepSound = true)
            try {
                assertEquals("video/mp4", motion.mimeType)
                assertEquals(5, motion.durationSeconds)
                assertEquals(360, motion.width)
                assertEquals(640, motion.height)
                assertTrue(motion.hasAudio)
                assertEquals(sha256(motion.file), motion.revision)
                assertTrue(motion.sizeBytes in 1..RigMediaLimits.MAX_ASSET_BYTES)
                val verified = preparer.inspect(Uri.fromFile(motion.file))
                assertTrue(verified.durationMs in 4800..5200)
                assertTrue(verified.hasAudio)
                assertTrue(trackMimes(motion.file).contains("video/avc"))
                assertTrue(trackMimes(motion.file).contains("audio/mp4a-latm"))
                val reader = MediaMetadataRetriever()
                try {
                    reader.setDataSource(motion.file.absolutePath)
                    val first = requireNotNull(reader.getFrameAtTime(0, MediaMetadataRetriever.OPTION_CLOSEST))
                    val pixel = first.getPixel(first.width / 2, first.height / 2)
                    first.recycle()
                    assertTrue("Export starting at two seconds must start with the yellow marker",
                        Color.red(pixel) > 180 && Color.green(pixel) > 180 && Color.blue(pixel) < 80)
                } finally { reader.release() }
                // For local Node inspectMp4 validation after an instrumented run.
                motion.file.copyTo(File(context.cacheDir, "instrumentation-normalized-with-audio.mp4"), overwrite = true)
            } finally { motion.file.delete() }
        } finally { sourceFile.delete() }
    }

    @Test fun smallUsableFaceCropFromLargePhonePhotoRetainsItsSourceDetail(): Unit = runBlocking {
        val original = File(context.cacheDir, "large-phone-photo.jpg")
        val bitmap = Bitmap.createBitmap(6000, 4000, Bitmap.Config.ARGB_8888)
        Canvas(bitmap).drawColor(Color.BLUE)
        original.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, 95, it) }
        bitmap.recycle()
        try {
            val source = preparer.inspect(Uri.fromFile(original))
            val photo = preparer.prepareImage(source, NormalizedCrop(.1f, .1f, .16f, .19f))
            try {
                assertEquals(360, photo.width)
                assertEquals(360, photo.height)
                assertTrue(photo.sizeBytes < 1024 * 1024)
            } finally { photo.file.delete() }
        } finally { original.delete() }
    }

    @Test fun exactAspectLimitSurvivesDecodeRounding(): Unit = runBlocking {
        val original = File(context.cacheDir, "boundary-aspect-photo.jpg")
        val input = Bitmap.createBitmap(2500, 1000, Bitmap.Config.ARGB_8888)
        try {
            original.outputStream().use { input.compress(Bitmap.CompressFormat.JPEG, 90, it) }
        } finally { input.recycle() }
        try {
            val asset = preparer.prepareImage(preparer.inspect(Uri.fromFile(original)))
            try {
                assertEquals(2048, asset.width)
                assertEquals(820, asset.height)
            } finally { asset.file.delete() }
        } finally { original.delete() }
    }

    @Test fun minimumDurationAndSoundRemovalMatchServerUploadContract(): Unit = runBlocking {
        val sourceFile = fixture()
        try {
            val source = preparer.inspect(Uri.fromFile(sourceFile))
            val motion = preparer.prepareMotion(source, 1000, 3, keepSound = false)
            try {
                val verified = preparer.inspect(Uri.fromFile(motion.file))
                assertTrue(verified.durationMs in 3080..3370)
                assertFalse(verified.hasAudio)
                assertFalse(trackMimes(motion.file).any { it.startsWith("audio/") })
                motion.file.copyTo(File(context.cacheDir, "instrumentation-normalized-no-audio.mp4"), overwrite = true)
            } finally { motion.file.delete() }
        } finally { sourceFile.delete() }
    }

    @Test fun pairThreeSecondsKeepsTheLastSelectedFrameAndNeverTheNextFrame(): Unit = runBlocking {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        for ((fixture, start, red) in listOf(
            Triple("reference-exact-3s.mp4", 0L, true),
            Triple("reference-boundary-6s.mp4", 0L, true),
            Triple("reference-boundary-6s.mp4", 3000L, false),
        )) {
            val sourceFile = File.createTempFile("pair-boundary", ".mp4", context.cacheDir)
            try {
                instrumentation.context.assets.open(fixture).use { input -> sourceFile.outputStream().use { input.copyTo(it) } }
                val source = preparer.inspect(Uri.fromFile(sourceFile))
                if (fixture == "reference-exact-3s.mp4") assertEquals(3000L, source.durationMs)
                RigMediaLimits.requireMotionLength(source.durationMs, "reference-pair")
                val clip = preparer.prepareMotion(source, start, 3, referencePair = true)
                val encoded = preparer.inspect(Uri.fromFile(clip.file))
                assertTrue("Missing private normalization padding: ${encoded.durationMs}", encoded.durationMs in 3080..3230)
                assertEquals(source.hasAudio, encoded.hasAudio)
                for (time in listOf(100L, 2930L, 3080L)) {
                    val frame = preparer.previewBitmap(encoded, time, maxSide = 64)
                    try {
                        val pixel = frame.getPixel(frame.width / 2, frame.height / 2)
                        val difference = android.graphics.Color.red(pixel) - android.graphics.Color.blue(pixel)
                        assertTrue("Wrong frame at ${time}ms for ${fixture}, offset ${start}ms", if (red) difference > 100 else difference < -100)
                    } finally { frame.recycle() }
                }
            } finally { sourceFile.delete() }
        }
    }

    @Test fun hugeIkMp4SourceStaysLocalAndOnlyChosenFrameAndSixSecondsArePrepared(): Unit = runBlocking {
        val path = InstrumentationRegistry.getArguments().getString("rigSourceVideoPath")
        assumeTrue("Pass -e rigSourceVideoPath pointing to a device copy of ik.mp4 to run the real large-phone-video check.", path != null)
        val original = File(path!!)
        assertTrue("The test must use the original large input.", original.isFile && original.length() > 400L * 1024 * 1024)
        val before = original.length()
        val source = preparer.inspect(Uri.fromFile(original))
        assertTrue(source.durationMs > 50_000)
        val frame = preparer.prepareFrame(source, 9000)
        try {
            assertEquals("image/jpeg", frame.mimeType)
            assertTrue(frame.sizeBytes < 2L * 1024 * 1024)
            assertTrue(frame.width <= 2048 && frame.height <= 2048)
            assertTrue("The portrait phone rotation must be applied before choosing a frame.", frame.height > frame.width)
            frame.file.copyTo(File(context.cacheDir, "instrumentation-ik-frame.jpg"), overwrite = true)
        } finally { frame.file.delete() }
        val motion = preparer.prepareMotion(source, 8000, 6)
        try {
            assertTrue(motion.sizeBytes < 8L * 1024 * 1024)
            assertNotEquals(original.canonicalPath, motion.file.canonicalPath)
            assertTrue(preparer.inspect(Uri.fromFile(motion.file)).durationMs in 5800..6200)
            assertEquals(before, original.length())
            motion.file.copyTo(File(context.cacheDir, "instrumentation-ik-six-seconds.mp4"), overwrite = true)
        } finally { motion.file.delete() }
    }

    private fun fixture(): File {
        val file = File(context.cacheDir, "source-${System.nanoTime()}.mp4")
        instrumentation.context.assets.open("native-media-fixture.mp4").use { input -> file.outputStream().use { input.copyTo(it) } }
        return file
    }

    private fun trackMimes(file: File): List<String> {
        val extractor = MediaExtractor()
        try { extractor.setDataSource(file.absolutePath); return (0 until extractor.trackCount).map { extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME) ?: "" } }
        finally { extractor.release() }
    }
}
