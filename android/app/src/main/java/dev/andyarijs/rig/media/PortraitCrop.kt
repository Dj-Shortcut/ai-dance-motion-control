package dev.andyarijs.rig.media

import com.google.mlkit.vision.pose.PoseLandmark
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.min

/** Propose an editable head-and-shoulders selection on the upright source. */
internal fun suggestPortraitCrop(width: Int, height: Int, landmarks: List<DanceLandmark>): NormalizedCrop? {
    val maxSide = min(width, height).toFloat()
    if (maxSide < RigMediaLimits.MIN_SIDE) return null
    val visible = landmarks.filter {
        it.confidence >= .75f && it.x in 0f..1f && it.y in 0f..1f
    }.associateBy { it.type }
    val leftEye = visible[PoseLandmark.LEFT_EYE] ?: return null
    val rightEye = visible[PoseLandmark.RIGHT_EYE] ?: return null
    val nose = visible[PoseLandmark.NOSE] ?: return null
    val eyeSpan = hypot((leftEye.x - rightEye.x) * width, (leftEye.y - rightEye.y) * height)
    if (eyeSpan < 6f) return null
    val centerX = (leftEye.x + rightEye.x) * width / 2
    val eyeY = (leftEye.y + rightEye.y) * height / 2
    if (hypot(nose.x * width - centerX, nose.y * height - eyeY) > eyeSpan * 1.6f) return null

    val leftShoulder = visible[PoseLandmark.LEFT_SHOULDER]
    val rightShoulder = visible[PoseLandmark.RIGHT_SHOULDER]
    val shoulders = if (leftShoulder != null && rightShoulder != null) {
        abs(leftShoulder.x - rightShoulder.x) * width
    } else 0f
    val side = maxOf(RigMediaLimits.MIN_SIDE.toFloat(), eyeSpan * 8f, shoulders * 1.25f)
        .coerceAtMost(maxSide)
    val x = (centerX - side / 2).coerceIn(0f, width - side)
    val y = (eyeY - side * .36f).coerceIn(0f, height - side)
    if (side > width * .98f && side > height * .98f) return null
    return NormalizedCrop(x / width, y / height, ((x + side) / width).coerceAtMost(1f),
        ((y + side) / height).coerceAtMost(1f))
}
