package dev.andyarijs.rig.media

import com.google.mlkit.vision.pose.PoseLandmark
import org.junit.Assert.*
import org.junit.Test

class PortraitCropTest {
    private val face = listOf(
        DanceLandmark(PoseLandmark.LEFT_EYE, .57f, .33f, .98f),
        DanceLandmark(PoseLandmark.RIGHT_EYE, .50f, .33f, .98f),
        DanceLandmark(PoseLandmark.NOSE, .53f, .35f, .92f),
        DanceLandmark(PoseLandmark.LEFT_SHOULDER, .70f, .42f, .96f),
        DanceLandmark(PoseLandmark.RIGHT_SHOULDER, .37f, .42f, .98f)
    )

    @Test fun selectionOnTallFrameKeepsFaceAndShouldersAndMeetsUploadLimits() {
        val crop = requireNotNull(suggestPortraitCrop(575, 1280, face))
        assertTrue(crop.top > 0f && crop.bottom < 1f)
        assertTrue(face.all { it.x in crop.left..crop.right && it.y in crop.top..crop.bottom })
        val (width, height) = RigMediaLimits.imageDimensions(575, 1280, crop)
        assertTrue(width >= 340 && height >= 340)
        assertEquals(width.toDouble(), height.toDouble(), 2.0)
    }

    @Test fun portraitAtFrameEdgeStaysInsideTheOriginal() {
        val nearEdge = face.map { it.copy(x = it.x - .36f) }
        val crop = requireNotNull(suggestPortraitCrop(920, 600, nearEdge))
        assertEquals(0f, crop.left, .001f)
        assertTrue(nearEdge.all { it.x in crop.left..crop.right && it.y in crop.top..crop.bottom })
    }

    @Test fun unusableOrUncertainLandmarksDoNotProposeAnArbitraryCrop() {
        assertNull(suggestPortraitCrop(575, 1280, emptyList()))
        assertNull(suggestPortraitCrop(575, 1280, face.map { it.copy(confidence = .3f) }))
        assertNull(suggestPortraitCrop(200, 1280, face))
        assertNull(suggestPortraitCrop(575, 1280, face.map {
            if (it.type == PoseLandmark.NOSE) it.copy(y = .95f) else it
        }))
    }
}
