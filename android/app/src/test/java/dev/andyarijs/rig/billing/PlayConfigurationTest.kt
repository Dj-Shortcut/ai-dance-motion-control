package dev.andyarijs.rig.billing

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class PlayConfigurationTest {
    @Test fun completedCancellationUsesAFreshRequestButUncertainStatesKeepTheSameId() {
        val old = JSONObject().put("productId", "rig_credit_5").put("accountId", "account").put("intentId", "old-id")
        for (state in listOf("cancelled", "canceled", "refunded", "expired")) {
            val intent = JSONObject().put("state", state).put("recoveryPending", false)
            java.util.UUID.fromString(playPurchaseRequestId(old, intent, "rig_credit_5", "account"))
            intent.put("recoveryPending", true)
            assertEquals("old-id", playPurchaseRequestId(old, intent, "rig_credit_5", "account"))
        }
        assertEquals("old-id", playPurchaseRequestId(old, null, "rig_credit_5", "account"))
    }
    private fun config() = JSONObject().put("enabled", true).put("recoveryReady", true).put("currency", "EUR")
        .put("mode", "live").put("accountId", "a".repeat(64)).put("products", JSONArray().put(JSONObject()
            .put("productId", "rig_credit_5").put("creditsCents", 500).put("priceCents", 899)))

    @Test fun unconfiguredServerNeverOffersACharge() {
        val configuration = PlayConfiguration.parse(JSONObject().put("enabled", false))
        assertFalse(configuration.enabled)
        assertFalse(configuration.recoveryReady)
        assertTrue(configuration.products.isEmpty())
    }

    @Test fun disablingNewSalesKeepsReceiptRecoveryAvailable() {
        val configuration = PlayConfiguration.parse(config().put("enabled", false))
        assertFalse(configuration.enabled)
        assertTrue(configuration.recoveryReady)
        assertEquals(500L, configuration.products.single().creditsCents)
        assertEquals(899L, configuration.products.single().priceCents)
    }

    @Test fun accountCurrencyAndCreditFaceValueAreValidatedBeforeGoogleCheckout() {
        assertThrows(Exception::class.java) { PlayConfiguration.parse(config().put("accountId", "wrong-user")) }
        assertThrows(Exception::class.java) { PlayConfiguration.parse(config().put("currency", "USD")) }
        val wrongFace = config().apply { getJSONArray("products").getJSONObject(0).put("creditsCents", 900) }
        assertThrows(Exception::class.java) { PlayConfiguration.parse(wrongFace) }
        val unknownProduct = config().apply { getJSONArray("products").getJSONObject(0).put("productId", "unapproved_purchase") }
        assertThrows(Exception::class.java) { PlayConfiguration.parse(unknownProduct) }
    }

    @Test fun duplicateProductCannotChooseAnAmbiguousPrice() {
        val value = config().apply { getJSONArray("products").put(JSONObject(getJSONArray("products").getJSONObject(0).toString())) }
        assertThrows(Exception::class.java) { PlayConfiguration.parse(value) }
    }

    @Test fun stringBooleansAndNonIntegerMoneyCannotEnableOrPriceCheckout() {
        assertFalse(PlayConfiguration.parse(config().put("recoveryReady", "true")).recoveryReady)
        assertThrows(Exception::class.java) { PlayConfiguration.parse(config().put("enabled", "true")) }
        for ((field, value) in listOf("creditsCents" to "500", "priceCents" to "899", "creditsCents" to 500.9, "priceCents" to 899.9)) {
            val invalid = config().apply { getJSONArray("products").getJSONObject(0).put(field, value) }
            assertThrows(Exception::class.java) { PlayConfiguration.parse(invalid) }
        }
    }

    @Test fun onlyAnExactLiveOwnedCreditedIntentSignalsWalletRefreshEvenBeforeConsumption() {
        val configuration = PlayConfiguration.parse(config())
        val id = "11111111-1111-4111-8111-111111111111"
        val intent = JSONObject().put("intentId", id).put("state", "credited").put("productId", "rig_credit_5")
            .put("accountId", "a".repeat(64)).put("creditsCents", 500).put("consumed", false).put("recoveryPending", true)
        assertEquals(id, configuration.creditedLiveIntent(intent))
        assertNull(configuration.copy(licenseTest = true).creditedLiveIntent(intent))
        for ((field, value) in listOf("state" to "pending", "accountId" to "b".repeat(64), "creditsCents" to "500", "creditsCents" to 1000,
            "productId" to "unknown", "intentId" to "malformed")) {
            assertNull(configuration.creditedLiveIntent(JSONObject(intent.toString()).put(field, value)))
        }
    }

    @Test fun aConfirmedRefundSignalsTheSameOwnedWalletWithADifferentState() {
        val configuration = PlayConfiguration.parse(config())
        val id = "11111111-1111-4111-8111-111111111111"
        val intent = JSONObject().put("intentId", id).put("state", "refunded").put("productId", "rig_credit_5")
            .put("accountId", "a".repeat(64)).put("creditsCents", 500).put("consumed", true)
        assertEquals(RigPlayWalletChange(id, "refunded"), configuration.liveWalletChange(intent))
        assertNull(configuration.creditedLiveIntent(intent))
        assertNull(configuration.copy(licenseTest = true).liveWalletChange(intent))
        for ((field, value) in listOf("state" to "refund_pending", "accountId" to "b".repeat(64), "creditsCents" to 1000, "creditsCents" to "500", "intentId" to "not-an-id")) {
            assertNull(configuration.liveWalletChange(JSONObject(intent.toString()).put(field, value)))
        }
    }

    @Test fun ownerTestCheckoutRequiresTheDisplayedUserRealmFaceValueAndCurrentPrice() {
        val offer = RigCreditPackage("rig_credit_5", 500, 749, "€ 7,49")
        val shown = RigBillingState(userId = "owner", licenseTest = true, available = true, packages = listOf(offer))
        val catalog = config().put("mode", "test").apply {
            getJSONArray("products").getJSONObject(0).put("priceCents", 749)
            getJSONArray("products").put(JSONObject().put("productId", "rig_credit_10").put("creditsCents", 1000).put("priceCents", 1449))
        }
        val test = PlayConfiguration.parse(catalog)
        val owner = test.forFunding("owner-provider")
        assertEquals(listOf("rig_credit_5"), owner.products.map { it.productId })
        assertTrue(owner.matchesCheckout("owner", offer.productId, shown))
        assertFalse(owner.matchesCheckout("other", offer.productId, shown))
        assertFalse(owner.matchesCheckout("owner", "rig_credit_10", shown.copy(packages = listOf(RigCreditPackage("rig_credit_10", 1000, 1449, "€ 14,49")))))
        assertFalse(owner.matchesCheckout("owner", offer.productId, shown.copy(packages = listOf(offer.copy(priceCents = 799)))))
        assertFalse(owner.copy(enabled = false).matchesCheckout("owner", offer.productId, shown))
        val live = PlayConfiguration.parse(catalog.put("mode", "live"))
        assertFalse(live.forFunding("owner-provider").recoveryReady)
        assertFalse(live.forFunding("owner-provider").matchesCheckout("owner", offer.productId, shown))
        assertFalse(live.forFunding("credits").matchesCheckout("owner", offer.productId, shown))
        assertTrue(live.forFunding("credits").matchesCheckout("owner", offer.productId, shown.copy(licenseTest = false)))
        assertFalse(test.forFunding(null).recoveryReady)
    }

    @Test fun pausedOwnerTestCanRecoverOnlyItsOwnVerifiedFiveEuroTestCredit() {
        val paused = PlayConfiguration.parse(config().put("mode", "test").put("enabled", false)).forFunding("owner-provider")
        val intent = JSONObject().put("accountId", paused.accountId).put("productId", "rig_credit_5").put("creditsCents", 500).put("state", "credited")
        assertTrue(paused.recoveryReady)
        assertFalse(paused.enabled)
        assertTrue(paused.creditedOwnerTest("owner-provider", intent))
        assertFalse(paused.creditedOwnerTest("credits", intent))
        assertFalse(paused.creditedOwnerTest("owner-provider", JSONObject(intent.toString()).put("state", "pending")))
        assertFalse(paused.creditedOwnerTest("owner-provider", JSONObject(intent.toString()).put("accountId", "b".repeat(64))))
    }
}
