package dev.andyarijs.rig

import androidx.test.ext.junit.runners.AndroidJUnit4
import com.android.billingclient.api.Purchase
import dev.andyarijs.rig.billing.PlayConfiguration
import dev.andyarijs.rig.billing.PlayStoreGateway
import dev.andyarijs.rig.billing.RigCreditPackage
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

/** Actual native ViewModel and API adapter, with isolated local Google/server
 * fixtures. A verified credit refreshes the wallet without opening Credits. */
@RunWith(AndroidJUnit4::class)
class PlayBillingRecoveryStateTest {
    @Test fun aConsumedPurchaseRefundedDuringResumeReloadsTheWalletAfterTheInitialAccountRead() {
        val account = "a".repeat(64)
        val id = "11111111-1111-4111-8111-111111111111"
        val reads = AtomicInteger(); val balance = AtomicLong(500); val nextStatusRefunds = AtomicBoolean(false)
        val state = AtomicReference("credited")
        val gateway = object : PlayStoreGateway {
            override suspend fun connect() {}
            override suspend fun purchases() = emptyList<Purchase>()
            override suspend fun products(config: PlayConfiguration) = config.products.map { RigCreditPackage(it.productId, it.creditsCents, it.priceCents, "€ 8,99") }
            override fun launch(productId: String, accountId: String): Int = error("A refund cannot open checkout")
            override fun close() {}
        }
        val config = JSONObject().put("enabled", true).put("recoveryReady", true).put("currency", "EUR").put("mode", "live")
            .put("accountId", account).put("products", JSONArray().put(JSONObject().put("productId", "rig_credit_5").put("creditsCents", 500).put("priceCents", 899)))
        NativeViewModelFixture(playConfig = config, playGateway = gateway,
            balanceCents = { reads.incrementAndGet(); balance.get() }) { request ->
            check(request.method == "GET" && request.url.encodedPath == "/api/native/payments/google-play/status")
            if (nextStatusRefunds.getAndSet(false)) { balance.set(0); state.set("refunded") }
            200 to JSONObject().put("intent", JSONObject().put("intentId", id).put("productId", "rig_credit_5")
                .put("accountId", account).put("creditsCents", 500).put("state", state.get()).put("consumed", true)
                .put("recoveryPending", false).put("newPurchasesBlocked", false).put("expiresAt", System.currentTimeMillis() + 60_000))
        }.use { fixture ->
            fixture.awaitState { reads.get() >= 2 && it.session?.balanceCents == 500L }
            nextStatusRefunds.set(true)
            fixture.onMain { fixture.model.resume() }
            val refunded = fixture.awaitState { it.session?.balanceCents == 0L }
            assertFalse(refunded.showCredits); assertTrue(reads.get() >= 4)
            assertEquals("refunded", fixture.model.billing.state.value.walletChange?.state)
            assertEquals(id, fixture.model.billing.state.value.walletChange?.intentId)
            assertNull(fixture.model.billing.state.value.creditedIntentId)
            assertNull(fixture.store.pending(fixture.user))
        }
    }

    @Test fun signedInCustomerRecoversAConsumedPurchaseAndReadsTheActualWalletWhileCreditsAreClosed() {
        val account = "a".repeat(64)
        val intentId = "11111111-1111-4111-8111-111111111111"
        val reads = AtomicInteger()
        val gateway = object : PlayStoreGateway {
            override suspend fun connect() {}
            override suspend fun purchases() = emptyList<Purchase>()
            override suspend fun products(config: PlayConfiguration) = config.products.map { RigCreditPackage(it.productId, it.creditsCents, it.priceCents, "€ 8,99") }
            override fun launch(productId: String, accountId: String): Int = error("Recovery cannot open checkout")
            override fun close() {}
        }
        val config = JSONObject().put("enabled", true).put("recoveryReady", true).put("currency", "EUR").put("mode", "live")
            .put("accountId", account).put("products", JSONArray().put(JSONObject().put("productId", "rig_credit_5").put("creditsCents", 500).put("priceCents", 899)))
        NativeViewModelFixture(playConfig = config, playGateway = gateway,
            balanceCents = { if (reads.incrementAndGet() == 1) 100L else 735L }) { request ->
            check(request.method == "GET" && request.url.encodedPath == "/api/native/payments/google-play/status")
            200 to JSONObject().put("intent", JSONObject().put("intentId", intentId).put("productId", "rig_credit_5")
                .put("accountId", account).put("creditsCents", 500).put("state", "credited").put("consumed", true)
                .put("recoveryPending", false).put("newPurchasesBlocked", false).put("expiresAt", System.currentTimeMillis() + 60_000))
        }.use { fixture ->
            val state = fixture.awaitState { it.session?.balanceCents == 735L }
            assertFalse(state.showCredits); assertTrue(reads.get() >= 2)
            assertEquals(intentId, fixture.model.billing.state.value.creditedIntentId)
            assertEquals(fixture.user, fixture.model.billing.state.value.userId)
            assertNull(fixture.store.pending(fixture.user))
        }
    }
}
