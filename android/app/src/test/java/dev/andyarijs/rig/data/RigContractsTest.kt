package dev.andyarijs.rig.data

import dev.andyarijs.rig.*
import dev.andyarijs.rig.media.RigMediaLimits
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class RigContractsTest {
    private val user = "u-12345678-1234-4123-8123-123456789abc"
    private val request = RigQuoteRequest("image-1", "video-1", PHOTO_STANDARD)
    private fun quote() = JSONObject().put("id", "quote-1").put("priceCents", 250).put("currency", "EUR")
        .put("approvalToken", "a".repeat(43)).put("idempotencyKey", "intent-1").put("durationSeconds", 9).put("billedSeconds", 9).put("quality", PHOTO_STANDARD)
    private fun config(vararg qualities: String, funding: String = "credits") = RigVideoConfig(true, funding, qualities.toList(), JSONObject())
    private fun session(cents: Long, funding: String = "credits") =
        RigSession.fromJson(JSONObject().put("userId", user).put("balanceCents", cents).put("currency", "EUR").put("mode", "live").put("funding", funding))

    @Test fun fixedProductsMatchTheWebTable() {
        assertEquals(RigFixedProduct(250, 9), FIXED_PRODUCTS[PHOTO_STANDARD])
        assertEquals(RigFixedProduct(500, 10), FIXED_PRODUCTS[PHOTO_PRO])
        assertEquals(RigFixedProduct(500, 10), FIXED_PRODUCTS[VIDEO_SWAP])
        assertEquals(listOf(1, 2, 2), listOf(PHOTO_STANDARD, PHOTO_PRO, VIDEO_SWAP).map { fixedProduct(it).videos })
    }

    @Test fun balanceIsCountedInWholeVideos() {
        assertEquals(0L, videoCount(0)); assertEquals(0L, videoCount(249)); assertEquals(1L, videoCount(250))
        assertEquals(1L, videoCount(499)); assertEquals(2L, videoCount(500)); assertEquals(4L, videoCount(1000)); assertEquals(0L, videoCount(-5))
        assertEquals(2L, RigScreenState(session = session(620)).balanceVideos)
        assertNull(RigScreenState(session = session(620, "owner-provider")).balanceVideos)
    }

    @Test fun eachChoiceSendsItsFixedQuality() {
        val state = RigScreenState(config = config(PHOTO_STANDARD, PHOTO_PRO, VIDEO_SWAP))
        assertEquals(PHOTO_STANDARD, state.quality)
        assertEquals(PHOTO_PRO, state.copy(tier = TIER_PRO).quality)
        assertEquals(VIDEO_SWAP, state.copy(mode = MODE_VIDEO).quality)
        // Pro is a photo tier: 'In de video' is always the swap.
        assertEquals(VIDEO_SWAP, state.copy(mode = MODE_VIDEO, tier = TIER_PRO).quality)
    }

    @Test fun qualitySliderMovesBetweenOneAndTwoVideos() {
        val state = RigScreenState(config = config(PHOTO_STANDARD, PHOTO_PRO, VIDEO_SWAP))
        assertEquals(1, state.costVideos)
        assertEquals(2, state.withChoice(MODE_PHOTO, TIER_PRO).costVideos)
        assertEquals(1, state.withChoice(MODE_PHOTO, TIER_PRO).withChoice(MODE_PHOTO, TIER_STANDARD).costVideos)
        assertEquals(2, state.withChoice(MODE_VIDEO, TIER_STANDARD).costVideos)
    }

    @Test fun trimmerMaximumFollowsTheProduct() {
        val motionMs = 23_000L
        assertEquals(9, fragmentMax(fixedProduct(PHOTO_STANDARD).maxSeconds, motionMs, 0))
        assertEquals(10, fragmentMax(fixedProduct(PHOTO_PRO).maxSeconds, motionMs, 0))
        assertEquals(10, fragmentMax(fixedProduct(VIDEO_SWAP).maxSeconds, motionMs, 0))
        assertEquals(6, fragmentMax(10, motionMs, 17_000))
        // A fragment at the maximum follows the new product; a trimmed one is kept.
        assertEquals(10, refitFragment(motionMs, 0, 9, 9, 10))
        assertEquals(9, refitFragment(motionMs, 0, 10, 10, 9))
        assertEquals(5, refitFragment(motionMs, 0, 5, 9, 10))
        // The end edge never exceeds the product maximum nor goes below 3 s.
        assertEquals(9, trimFragmentEnd(motionMs, 0, 20_000, 9))
        assertEquals(10, trimFragmentEnd(motionMs, 0, 20_000, 10))
        assertEquals(3, trimFragmentEnd(motionMs, 0, 1_000, 10))
        // The start edge keeps the end and rounds to 0.1 s.
        assertEquals(2_000L to 7, trimFragmentStart(motionMs, 0, 9, 2_040, 9))
        assertEquals(19_800L to 3, trimFragmentStart(motionMs, 0, 9, 22_000, 9))
        assertNull(trimFragmentEnd(2_000, 0, 2_000, 9))
    }

    @Test fun lastSwapFragmentFitsTheActualExport() {
        val limit = fixedProduct(VIDEO_SWAP).maxSeconds
        assertNull(trimFragmentStart(3_119, 0, 3, 0, limit))
        assertNull(trimFragmentEnd(8_119, 5_000, 8_119, limit))
        for (total in listOf(3_120L, 8_119L, 8_120L, 8_967L, 23_000L)) {
            val (start, seconds) = requireNotNull(trimFragmentStart(total, 0, 3, total, limit))
            assertEquals(3, seconds)
            val plan = RigMediaLimits.videoPlan(720, 1280, total, start, seconds, minSide = 720, maxDurationSeconds = 15)
            assertTrue(total - start - plan.exportDurationMs in 0L..99L)
        }
        assertEquals(4_000L to 4, trimFragmentStart(8_000, 0, 8, 4_000, limit))
    }

    @Test fun lowBalanceTurnsTheMainActionIntoBuying() {
        val offer = config(PHOTO_STANDARD, PHOTO_PRO, VIDEO_SWAP)
        val state = RigScreenState(session = session(250), config = offer)
        assertFalse(state.balanceTooLow)
        assertTrue(state.copy(tier = TIER_PRO).balanceTooLow)
        assertTrue(state.copy(mode = MODE_VIDEO).balanceTooLow)
        assertTrue(state.copy(session = session(0)).balanceTooLow)
        assertFalse(state.copy(session = session(500), mode = MODE_VIDEO).balanceTooLow)
        // The owner's own fal account has no video balance to buy.
        assertFalse(RigScreenState(session = session(0, "owner-provider"), config = offer).balanceTooLow)
    }

    @Test fun onlyServerOfferedFixedProductsAreSelectable() {
        val legacy = RigVideoConfig.fromJson(JSONObject().put("enabled", true).put("qualities", org.json.JSONArray(listOf("standard", "pro", "edit-standard", "reference-pair", "prompt-edit"))))
        assertEquals(emptyList<String>(), legacy.qualities)
        assertFalse(legacy.canStartNewProject)
        val fixed = RigVideoConfig.fromJson(JSONObject().put("enabled", true).put("qualities", org.json.JSONArray(listOf("pro", PHOTO_STANDARD, PHOTO_PRO, VIDEO_SWAP))))
        assertEquals(listOf(PHOTO_STANDARD, PHOTO_PRO, VIDEO_SWAP), fixed.qualities)
        assertTrue(fixed.canStartNewProject)
        val swapOnly = RigScreenState(config = config(VIDEO_SWAP)).fitToOffer()
        assertEquals(MODE_VIDEO, swapOnly.mode)
        val proOnly = RigScreenState(config = config(PHOTO_PRO)).fitToOffer()
        assertEquals(PHOTO_PRO, proOnly.quality)
        assertFalse(RigScreenState(config = config(PHOTO_STANDARD)).copy(mode = MODE_VIDEO).enabled)
    }

    @Test fun photoRequestsMirrorTheWebPayload() {
        val json = request.toJson()
        assertEquals(PHOTO_STANDARD, json.getString("quality"))
        assertTrue(json.isNull("faceId"))
        assertEquals(0, json.getJSONArray("angleIds").length())
        assertEquals(PHOTO_PROMPT, json.getString("prompt"))
        assertFalse(json.getBoolean("steadyCamera"))
        assertTrue(json.getBoolean("keepSound"))
        assertFalse(json.has("transferPolicy"))
        assertEquals(PHOTO_PRO, RigQuoteRequest("image-1", "video-1", PHOTO_PRO).toJson().getString("quality"))
        assertThrows(Exception::class.java) { RigQuoteRequest("image-1", "video-1", "pro").toJson() }
        assertThrows(Exception::class.java) { RigQuoteRequest("same", "same", PHOTO_PRO).toJson() }
    }

    @Test fun videoSwapSendsNoPromptAndTheTemporaryTransferConsent() {
        assertEquals(JSONObject.NULL, RigQuoteRequest("image-1", "video-1", VIDEO_SWAP).toJson().get("faceId"))
        assertEquals("face-1", RigQuoteRequest("image-1", "video-1", VIDEO_SWAP, faceId = "face-1").toJson().getString("faceId"))
        assertThrows(Exception::class.java) { RigQuoteRequest("image-1", "video-1", PHOTO_PRO, faceId = "face-1").toJson() }
        assertThrows(Exception::class.java) { RigQuoteRequest("image-1", "video-1", VIDEO_SWAP, faceId = "image-1").toJson() }
        val swap = RigQuoteRequest("image-1", "video-1", VIDEO_SWAP)
        val json = swap.toJson()
        assertEquals("", json.getString("prompt"))
        assertEquals(TEMPORARY_TRANSFER, json.getString("transferPolicy"))
        assertFalse(json.has("steadyCamera"))
        val raw = quote().put("quality", VIDEO_SWAP).put("priceCents", 500).put("durationSeconds", 10).put("billedSeconds", 10)
        val result = RigQuote.fromJson(JSONObject(raw.toString()).put("transferPolicy", TEMPORARY_TRANSFER), swap)
        assertEquals(TEMPORARY_TRANSFER, result.confirmationPayload().getString("transferConsent"))
        assertEquals(2L, result.videos)
        // A quote without the policy cannot be confirmed.
        assertThrows(Exception::class.java) { RigQuote.fromJson(raw, swap) }
    }

    @Test fun quoteMustMatchTheQualityDurationAndApproval() {
        val result = RigQuote.fromJson(quote(), request)
        assertEquals(1L, result.videos)
        assertFalse(result.confirmationPayload().has("transferConsent"))
        for (bad in listOf(quote().put("quality", PHOTO_PRO), quote().put("durationSeconds", 9.6), quote().put("transferPolicy", TEMPORARY_TRANSFER),
            quote().put("approvalToken", "short"), quote().put("workflowVersion", "rig-workflow-v2"), quote().put("currency", "USD"), quote().put("priceCents", 0))) {
            assertThrows(Exception::class.java) { RigQuote.fromJson(bad, request) }
        }
        assertEquals(10.0, RigQuote.fromJson(quote().put("quality", PHOTO_PRO).put("durationSeconds", 10), RigQuoteRequest("image-1", "video-1", PHOTO_PRO)).durationSeconds, 0.0)
    }

    @Test fun tokenTransportHasNoArbitraryHostOrOwnerAdminPath() {
        assertTrue(RigApi.validPath("/session"))
        assertTrue(RigApi.validPath("/owner/security/verification/options"))
        assertTrue(RigApi.validPath("/generations/job-1/video"))
        assertFalse(RigApi.validPath("https://attacker.example/api/session"))
        assertFalse(RigApi.validPath("//attacker.example/session"))
        assertFalse(RigApi.validPath("/owner/security/registration/options"))
        assertFalse(RigApi.validPath("/owner/finance"))
        assertFalse(RigApi.validPath("/payments/checkout"))
        assertFalse(RigApi.validPath("/generations/../session"))
        assertFalse(RigApi.validPath("/generations/%2e%2e/video"))
        assertFalse(RigApi.validPath("/session?accessToken=secret"))
        assertTrue(RigApi.validPath("/video-config?referencePair=1"))
        assertFalse(RigApi.validPath("/video-drafts"))
    }

    @Test fun giftAndOwnFalFundingComeFromCapabilitiesRatherThanAClientGuess() {
        assertEquals("sponsored", RigQuote.fromJson(quote(), request, "sponsored").funding)
        val owner = quote().apply { remove("priceCents"); remove("currency") }
            .put("funding", "owner-provider").put("providerCurrency", "USD").put("providerEstimateUsdMicros", 1_800_000)
        val result = RigQuote.fromJson(owner, request, "owner-provider")
        assertNull(result.priceCents)
        assertEquals(1_800_000L, result.providerEstimateUsdMicros)
        assertThrows(Exception::class.java) { RigQuote.fromJson(owner, request, "credits") }
    }

    @Test fun onlyMatchingRelativeOwnedMediaPathIsAccepted() {
        val value = JSONObject().put("id", "job-1").put("state", "completed").put("videoPath", "/api/generations/job-1/video")
        assertTrue(RigJob.fromJson(value).completed)
        for (path in listOf("https://fal.media/file.mp4", "/api/generations/other/video", "//example.test/video.mp4")) {
            assertThrows(Exception::class.java) { RigJob.fromJson(value.put("videoPath", path)) }
        }
    }

    @Test fun jobRecoveryRemainsBoundToTheSameUserAndIntent() {
        val pending = PendingGeneration(user, "quote-1", "intent-1", "job-1")
        assertEquals(pending, PendingGeneration.fromJson(pending.toJson()))
        assertThrows(Exception::class.java) { PendingGeneration.fromJson(pending.toJson().put("userId", "owner")) }
        assertThrows(Exception::class.java) { PendingGeneration.fromJson(pending.toJson().put("jobId", "../../session")) }
    }

    @Test fun accountModeAndEuroBalanceComeFromTheServer() {
        val value = JSONObject().put("userId", user).put("balanceCents", 500).put("currency", "EUR").put("mode", "live").put("funding", "credits")
        assertEquals(500L, RigSession.fromJson(value).balanceCents)
        assertThrows(Exception::class.java) { RigSession.fromJson(value.put("balanceCents", -5)) }
        assertThrows(Exception::class.java) { RigSession.fromJson(value.put("balanceCents", 500).put("mode", "test")) }
    }
}
