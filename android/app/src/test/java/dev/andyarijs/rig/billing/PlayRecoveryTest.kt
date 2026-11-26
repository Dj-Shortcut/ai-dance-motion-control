package dev.andyarijs.rig.billing

import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.Purchase
import dev.andyarijs.rig.data.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException
import java.nio.file.Files
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList

/** Actual billing controller and native HTTP adapter. The Google UI/receipt
 * port and HTTP service are local fixtures; no store charge is performed. */
class PlayRecoveryTest {
    private val user = "u-12345678-1234-4123-8123-123456789abc"
    private val account = "a".repeat(64)
    private val product = "rig_credit_5"
    private val id = "11111111-1111-4111-8111-111111111111"

    @Test fun creditedButNotConsumedReceiptStillSignalsTheExactLiveWalletRefresh() = runBlocking {
        Fixture().use { f ->
            f.intent = projection("prepared"); f.gateway.receipts = listOf(purchase()); f.confirmConsumed = false
            f.billing.refresh()
            assertEquals(id, f.billing.state.value.creditedIntentId)
            assertTrue(f.billing.state.value.pending); assertFalse(f.billing.state.value.available)
            assertEquals(1, f.calls.count { it == "POST /payments/google-play/confirm" })
            assertTrue(f.store.read("play-$user") != null || f.intent!!.optBoolean("recoveryPending"))
            assertTrue(f.gateway.launches.isEmpty())
        }
    }

    @Test fun pendingAndForeignReceiptsNeverSignalCreditOrAutomaticallyOpenCheckout() = runBlocking {
        Fixture().use { f ->
            f.intent = projection("prepared"); f.gateway.receipts = listOf(purchase(pending = true)); f.confirmState = "pending"
            f.billing.refresh()
            assertNull(f.billing.state.value.creditedIntentId); assertTrue(f.billing.state.value.pending)
            assertFalse(f.billing.state.value.available); assertTrue(f.gateway.launches.isEmpty())
        }
        Fixture().use { f ->
            f.intent = projection("prepared"); f.gateway.receipts = listOf(purchase(owner = "b".repeat(64)))
            f.billing.refresh()
            assertNull(f.billing.state.value.creditedIntentId); assertTrue(f.billing.state.value.pending)
            assertFalse(f.calls.any { it.startsWith("POST") }); assertTrue(f.gateway.launches.isEmpty())
        }
    }

    @Test fun aLostPrepareResponseSurvivesRestartAndResumesTheSameIntentOnlyOnExplicitPurchase() = runBlocking {
        Fixture().use { f ->
            f.billing.refresh(); f.failPreparationResponse = true; f.billing.purchase(null, product)
            val stored = f.store.read("play-$user")!!; val prepared = f.intent!!
            assertEquals(prepared.getString("intentId"), stored.getString("intentId"))
            assertTrue(f.gateway.launches.isEmpty()); assertTrue(f.billing.state.value.pending)
            f.restart(); f.billing.refresh()
            assertEquals(product, f.billing.state.value.resumeProductId); assertTrue(f.billing.state.value.available)
            assertTrue(f.gateway.launches.isEmpty()); f.billing.purchase(null, product)
            assertEquals(listOf(product to account), f.gateway.launches.toList())
            assertEquals(1, f.calls.count { it == "POST /payments/google-play/intents" })
            assertEquals(prepared.getString("intentId"), f.store.read("play-$user")!!.getString("intentId"))
        }
    }

    @Test fun consumedAndConsumptionDelayedCreditsBothPublishTheLaterServerRefund() = runBlocking {
        for (consumed in listOf(false, true)) Fixture().use { f ->
            f.intent = projection("credited", consumed = consumed)
            f.billing.refresh()
            val credited = f.billing.state.value.walletChange
            assertEquals(RigPlayWalletChange(id, "credited"), credited)
            f.intent = projection("refunded", consumed = consumed)
            f.billing.refresh()
            assertEquals(RigPlayWalletChange(id, "refunded"), f.billing.state.value.walletChange)
            assertNotEquals(credited, f.billing.state.value.walletChange)
            assertNull(f.billing.state.value.creditedIntentId); assertTrue(f.gateway.launches.isEmpty())
            assertFalse(f.calls.any { it.startsWith("POST") })
        }
    }

    @Test fun liveSalesOrPriceChangesAfterPreparationPreventTheGoogleSheet() = runBlocking {
        for (disable in listOf(true, false)) Fixture().use { f ->
            f.billing.refresh()
            f.afterPrepare = { if (disable) f.config.put("enabled", false) else f.config.getJSONArray("products").getJSONObject(0).put("priceCents", 999) }
            f.billing.purchase(null, product)
            assertTrue(f.gateway.launches.isEmpty()); assertTrue(f.billing.state.value.pending)
            assertNotNull(f.store.read("play-$user")); assertNull(f.billing.state.value.creditedIntentId)
        }
    }

    @Test fun cancellationRequeriesOwnedReceiptsAndRequiresAnotherExplicitTapToResume() = runBlocking {
        Fixture().use { f ->
            f.billing.refresh(); f.billing.purchase(null, product)
            assertEquals(1, f.gateway.launches.size)
            f.billing.purchasesUpdated(BillingClient.BillingResponseCode.USER_CANCELED)
            withTimeout(5_000) { f.billing.state.first { !it.loading && it.resumeProductId == product } }
            assertEquals(1, f.gateway.launches.size); assertNull(f.billing.state.value.creditedIntentId)
            assertFalse(f.calls.contains("POST /payments/google-play/confirm"))
            f.billing.purchase(null, product); assertEquals(2, f.gateway.launches.size)
            assertEquals(1, f.calls.count { it == "POST /payments/google-play/intents" })
        }
    }

    @Test fun settledServerCreditRemainsVisibleWhenPlayIsUnavailableAndDoesNotBecomeAnotherCharge() = runBlocking {
        Fixture().use { f ->
            f.intent = projection("credited", consumed = true); f.gateway.unavailable = true
            f.billing.refresh()
            assertEquals(id, f.billing.state.value.creditedIntentId); assertFalse(f.billing.state.value.available)
            assertTrue(f.gateway.launches.isEmpty()); assertFalse(f.calls.any { it.startsWith("POST") })
        }
    }

    private fun config() = JSONObject().put("enabled", true).put("recoveryReady", true).put("currency", "EUR").put("mode", "live")
        .put("accountId", account).put("products", JSONArray().put(JSONObject().put("productId", product).put("creditsCents", 500).put("priceCents", 899)))
    private fun projection(state: String, intentId: String = id, consumed: Boolean = false) = JSONObject()
        .put("intentId", intentId).put("productId", product).put("accountId", account).put("creditsCents", 500)
        .put("expiresAt", System.currentTimeMillis() + 600_000).put("state", state).put("consumed", consumed)
        .put("recoveryPending", state == "pending" || state == "credited" && !consumed)
        .put("newPurchasesBlocked", state in setOf("prepared", "pending") || state == "credited" && !consumed)

    private fun purchase(owner: String = account, pending: Boolean = false) = Purchase(JSONObject()
        .put("productIds", JSONArray().put(product)).put("quantity", 1).put("purchaseState", if (pending) 4 else 0)
        .put("obfuscatedAccountId", owner).put("purchaseToken", "local-fixture-purchase-token").toString(), "fixture")

    private inner class FakePlay : PlayStoreGateway {
        var receipts = emptyList<Purchase>(); var unavailable = false
        val launches = CopyOnWriteArrayList<Pair<String, String>>()
        override suspend fun connect() { if (unavailable) throw IOException("Local Play unavailable") }
        override suspend fun purchases() = receipts
        override suspend fun products(config: PlayConfiguration) = config.products.map { RigCreditPackage(it.productId, it.creditsCents, it.priceCents, "€ 8,99") }
        override fun launch(productId: String, accountId: String): Int { launches += productId to accountId; return BillingClient.BillingResponseCode.OK }
        override fun close() {}
    }

    private inner class Fixture : AutoCloseable {
        val records = ConcurrentHashMap<String, String>()
        val store = object : RigStore {
            override fun read(name: String) = records[name]?.let(::JSONObject)
            override fun write(name: String, value: JSONObject?) { if (value == null) records.remove(name) else records[name] = value.toString() }
        }
        var config = config(); var intent: JSONObject? = null; var confirmState = "credited"; var confirmConsumed = true
        var failPreparationResponse = false; var afterPrepare: () -> Unit = {}
        val calls = CopyOnWriteArrayList<String>(); val gateway = FakePlay()
        private val directory = Files.createTempDirectory("rig-play-recovery").toFile()
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        private val client = OkHttpClient.Builder().addInterceptor { chain ->
            val request = chain.request(); val path = request.url.encodedPath.removePrefix("/api/native")
            calls += request.method + " " + path
            assertEquals("Bearer rig_native_" + "s".repeat(43), request.header("Authorization"))
            val body = if (request.method == "POST") JSONObject(Buffer().also { request.body!!.writeTo(it) }.readUtf8()) else null
            val response = when (path) {
                "/payments/google-play/config" -> JSONObject(config.toString())
                "/payments/google-play/status" -> JSONObject().put("intent", intent ?: JSONObject.NULL)
                "/payments/google-play/intents" -> {
                    assertEquals(setOf("productId", "requestId"), body!!.keys().asSequence().toSet())
                    assertEquals(body.getString("requestId"), store.read("play-$user")!!.getString("intentId"))
                    projection("prepared", body.getString("requestId")).also {
                        intent = it; afterPrepare()
                        if (failPreparationResponse) { failPreparationResponse = false; throw IOException("Local lost response") }
                    }
                }
                "/payments/google-play/confirm" -> {
                    assertEquals(setOf("intentId", "productId", "purchaseToken"), body!!.keys().asSequence().toSet())
                    assertEquals(intent!!.getString("intentId"), body.getString("intentId"))
                    projection(confirmState, body.getString("intentId"), confirmConsumed).also { intent = it }
                }
                else -> error("Unexpected local request")
            }
            Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(200).message("Fixture")
                .body(response.toString().toResponseBody("application/json".toMediaType())).build()
        }.build()
        private val repository: RigRepository
        var billing: RigPlayBilling
        init {
            store.saveSession(NativeAuthSession("rig_native_" + "s".repeat(43), System.currentTimeMillis() + 600_000, user))
            repository = RigRepository(directory, directory, store, RigApi(store, client)); billing = createBilling()
        }
        private fun createBilling() = RigPlayBilling(null, repository, scope, { if (it == user) "credits" else null }, gateway, Dispatchers.Unconfined)
        fun restart() { billing.close(); billing = createBilling() }
        override fun close() { billing.close(); scope.cancel(); client.dispatcher.executorService.shutdown(); client.connectionPool.evictAll(); directory.deleteRecursively() }
    }
}
