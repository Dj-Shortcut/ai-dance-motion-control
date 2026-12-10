package dev.andyarijs.rig.media

import android.graphics.Bitmap
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.face.FaceDetection
import com.google.mlkit.vision.face.FaceDetectorOptions
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * "In de video" (Kling O3 edit) returns the unchanged input video, and fal still
 * bills it, when the identity photo has no usable face. Check on the device, for
 * free, before anything is uploaded or paid: one detected face that is sharp
 * enough. The same face becomes a close-up sent next to the full photo.
 *
 * Calibration (10 Dec 2026, face scaled to at most 96 px wide, 4-neighbour
 * Laplacian variance): the motion-blurred photo that came back unchanged scored
 * 20; three sharp test photos scored 478 to 779; the same photos blurred with
 * sigma 2 still scored 52 to 87. Only faces below 40 are refused.
 */
internal const val SWAP_FACE_MIN_SHARPNESS = 40.0
private const val SHARPNESS_WIDTH = 96

internal sealed interface SwapFaceResult {
    /** [closeUp] is in source-normalized coordinates, ready for prepareImage. */
    data class Usable(val closeUp: NormalizedCrop, val sharpness: Double) : SwapFaceResult
    data object NoFace : SwapFaceResult
    data class Blurry(val sharpness: Double) : SwapFaceResult
}

internal class SwapFaceGate(private val media: RigMediaPreparer) {
    suspend fun check(source: NativeMediaSource, crop: NormalizedCrop): SwapFaceResult = withContext(Dispatchers.IO) {
        ensureActive()
        val bitmap = media.faceCheckBitmap(source, crop)
        try {
            val options = FaceDetectorOptions.Builder()
                .setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_ACCURATE)
                .setMinFaceSize(0.04f)
                .build()
            val faces = FaceDetection.getClient(options).use { detector ->
                Tasks.await(detector.process(InputImage.fromBitmap(bitmap, 0)))
            }
            ensureActive()
            val face = faces.maxByOrNull { it.boundingBox.width() * it.boundingBox.height() }
                ?: return@withContext SwapFaceResult.NoFace
            val box = face.boundingBox
            val left = box.left.coerceIn(0, bitmap.width - 1)
            val top = box.top.coerceIn(0, bitmap.height - 1)
            val right = box.right.coerceIn(left + 1, bitmap.width)
            val bottom = box.bottom.coerceIn(top + 1, bitmap.height)
            val sharpness = faceSharpness(bitmap, left, top, right - left, bottom - top)
            if (sharpness < SWAP_FACE_MIN_SHARPNESS) return@withContext SwapFaceResult.Blurry(sharpness)
            val local = swapCloseUp(bitmap.width, bitmap.height, left, top, right, bottom, source.width, source.height, crop)
            SwapFaceResult.Usable(local, sharpness)
        } finally { bitmap.recycle() }
    }
}

private fun faceSharpness(bitmap: Bitmap, x: Int, y: Int, w: Int, h: Int): Double {
    val face = Bitmap.createBitmap(bitmap, x, y, w, h)
    val scaled = if (w > SHARPNESS_WIDTH) {
        Bitmap.createScaledBitmap(face, SHARPNESS_WIDTH, max(1, (h * SHARPNESS_WIDTH.toFloat() / w).roundToInt()), true)
    } else face
    try {
        val pixels = IntArray(scaled.width * scaled.height)
        scaled.getPixels(pixels, 0, scaled.width, 0, 0, scaled.width, scaled.height)
        val gray = IntArray(pixels.size) { i ->
            val p = pixels[i]
            (((p shr 16) and 255) * 299 + ((p shr 8) and 255) * 587 + (p and 255) * 114) / 1000
        }
        return laplacianVariance(gray, scaled.width, scaled.height)
    } finally {
        if (scaled !== face) scaled.recycle()
        face.recycle()
    }
}

/** Variance of the 4-neighbour Laplacian; low values mean a blurred face. */
internal fun laplacianVariance(gray: IntArray, width: Int, height: Int): Double {
    if (width < 3 || height < 3) return 0.0
    var sum = 0.0
    var squares = 0.0
    var n = 0
    for (y in 1 until height - 1) for (x in 1 until width - 1) {
        val i = y * width + x
        val v = (gray[i - width] + gray[i + width] + gray[i - 1] + gray[i + 1] - 4 * gray[i]).toDouble()
        sum += v; squares += v * v; n++
    }
    val mean = sum / n
    return squares / n - mean * mean
}

/**
 * A square head-and-hair close-up around the face, at least the server's
 * 340 px photo minimum on the source, mapped from the checked bitmap (which
 * shows [crop] of the source) back to source-normalized coordinates.
 */
internal fun swapCloseUp(
    bitmapWidth: Int, bitmapHeight: Int, left: Int, top: Int, right: Int, bottom: Int,
    sourceWidth: Int, sourceHeight: Int, crop: NormalizedCrop,
): NormalizedCrop {
    val cropWidthPx = crop.width * sourceWidth
    val cropHeightPx = crop.height * sourceHeight
    val toSource = cropWidthPx / bitmapWidth
    val faceSide = max(right - left, bottom - top) * toSource
    val maxSide = min(cropWidthPx, cropHeightPx)
    val side = max(faceSide * 2.2f, RigMediaLimits.MIN_SIDE.toFloat()).coerceAtMost(maxSide)
    val centerX = crop.left * sourceWidth + (left + right) / 2f * toSource
    val centerY = crop.top * sourceHeight + (top + bottom) / 2f * (cropHeightPx / bitmapHeight)
    val minX = crop.left * sourceWidth
    val minY = crop.top * sourceHeight
    val x = (centerX - side / 2).coerceIn(minX, minX + cropWidthPx - side)
    val y = (centerY - side * 0.45f).coerceIn(minY, minY + cropHeightPx - side)
    return NormalizedCrop(
        (x / sourceWidth).coerceIn(0f, 1f), (y / sourceHeight).coerceIn(0f, 1f),
        ((x + side) / sourceWidth).coerceAtMost(1f), ((y + side) / sourceHeight).coerceAtMost(1f),
    )
}
