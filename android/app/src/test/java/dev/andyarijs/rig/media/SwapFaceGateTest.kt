package dev.andyarijs.rig.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SwapFaceGateTest {
    private fun pattern(width: Int, height: Int, value: (Int, Int) -> Int) = IntArray(width * height) { value(it % width, it / width) }

    @Test fun sharpEdgesPassAndFlatOrSmoothFacesDoNot() {
        val checker = pattern(96, 120) { x, y -> if ((x / 4 + y / 4) % 2 == 0) 40 else 200 }
        val flat = pattern(96, 120) { _, _ -> 128 }
        val gradient = pattern(96, 120) { x, _ -> 60 + x }
        assertTrue(laplacianVariance(checker, 96, 120) > SWAP_FACE_MIN_SHARPNESS * 10)
        assertEquals(0.0, laplacianVariance(flat, 96, 120), 1e-9)
        assertTrue(laplacianVariance(gradient, 96, 120) < SWAP_FACE_MIN_SHARPNESS)
        assertEquals(0.0, laplacianVariance(IntArray(4), 2, 2), 1e-9)
    }

    @Test fun closeUpIsASquareAroundTheFaceWithinTheSelectedCrop() {
        val full = NormalizedCrop.FULL
        // 1067×1600 check bitmap of the full 1080×1620 photo; face 140 px at (540, 190).
        val crop = swapCloseUp(1067, 1600, 470, 120, 610, 260, 1080, 1620, full)
        val side = crop.width * 1080
        assertEquals(side, crop.height * 1620, 1f)
        assertTrue(side >= 340f)
        val faceCenterX = 540f * 1080 / 1067
        assertTrue(crop.left * 1080 < faceCenterX && crop.right * 1080 > faceCenterX)
        // A face at the top edge stays inside the photo.
        val top = swapCloseUp(1067, 1600, 400, 0, 500, 90, 1080, 1620, full)
        assertEquals(0f, top.top, 1e-6f)
        // Inside a selected crop, the close-up never leaves that crop.
        val half = NormalizedCrop(0.5f, 0f, 1f, 1f)
        val inside = swapCloseUp(533, 1600, 10, 100, 110, 200, 1080, 1620, half)
        assertTrue(inside.left >= 0.5f - 1e-6f)
    }
}
