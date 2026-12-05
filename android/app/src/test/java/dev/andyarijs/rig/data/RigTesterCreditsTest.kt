package dev.andyarijs.rig.data

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okio.Buffer
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.nio.file.Files
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class RigTesterCreditsTest {
    private val user = "u-12345678-1234-4123-8123-123456789abc"
    private val other = "u-87654321-4321-4321-8321-cba987654321"
    private val code = "RIG-" + "AB12".repeat(8)

    @Test fun exactReceiptRequiresAWholeEuroGrantWithinTheOwnerRangeAndNoAutomaticReload() {
        assertFalse(RigTesterCreditReceipt.fromJson(receipt()).replayed)
        assertTrue(RigTesterCreditReceipt.fromJson(receipt().put("replayed", true)).replayed)
        for (amount in listOf(100, 2500, 5000)) RigTesterCreditReceipt.fromJson(receipt().put("amountCents", amount))
        for (bad in listOf(receipt().put("recorded", "true"), receipt().put("state", "pending"),
            receipt().put("amountCents", 499), receipt().put("amountCents", "500"), receipt().put("amountCents", 50),
            receipt().put("amountCents", 5100), receipt().put("amountCents", 0), receipt().put("currency", "USD"),
            receipt().put("automaticReload", true), receipt().put("replayed", "false"), receipt().apply { remove("recorded") })) {
            assertThrows(IllegalArgumentException::class.java) { RigTesterCreditReceipt.fromJson(bad) }
        }
    }

    @Test fun redemptionCanonicalizesOnlyTheCodeAndRefreshesTheActualBalanceWithoutPersistingIt() {
        val requests = CopyOnWriteArrayList<Request>()
        fixture { request, _ -> requests += request; if (request.method == "POST") 200 to receipt() else 200 to wallet(735) }.use { f ->
            f.controller.open(walletSession()); f.controller.code("  ${code.lowercase()}  "); f.controller.submit()
            val done = f.await { it.balanceConfirmed && !it.busy }
            assertNotNull(done.receipt); assertEquals("", done.code); assertEquals(735L, f.balances.single().balanceCents)
            assertEquals(listOf("POST", "GET"), requests.map { it.method })
            assertEquals(listOf("/api/native/tester-credit-codes/redeem", "/api/native/session"), requests.map { it.url.encodedPath })
            val body = body(requests.first()); assertEquals(setOf("code"), body.keys().asSequence().toSet()); assertEquals(code, body.getString("code"))
            for (request in requests) assertEquals("Bearer rig_native_" + "s".repeat(43), request.header("Authorization"))
            assertEquals(setOf("session"), f.records.keys); assertFalse(f.records.values.any { it.contains(code) })
            f.controller.close(); assertNull(f.controller.state.value)
        }
    }

    @Test fun duplicateTapsCannotStartTwoRedemptionsAndNoBalanceIsInventedWhileThePostIsPending() {
        val entered = CountDownLatch(1); val release = CountDownLatch(1); var posts = 0
        fixture { request, _ -> if (request.method == "POST") { posts++; entered.countDown(); check(release.await(10, TimeUnit.SECONDS)); 200 to receipt() } else 200 to wallet(500) }.use { f ->
            try {
                f.controller.open(walletSession()); f.controller.code(code); f.controller.submit()
                assertTrue(entered.await(5, TimeUnit.SECONDS)); f.controller.submit(); f.controller.close()
                assertTrue(f.controller.state.value!!.busy); assertTrue(f.balances.isEmpty()); assertEquals(1, posts)
            } finally { release.countDown() }
            f.await { it.balanceConfirmed && !it.busy }; assertEquals(1, posts)
        }
    }

    @Test fun uncertainPostRetainsTheSameCodeForExplicitRetryAndDoesNotRetryItself() {
        val codes = CopyOnWriteArrayList<String>()
        fixture { request, _ ->
            if (request.method == "GET") 200 to wallet(500) else {
                codes += body(request).getString("code")
                if (codes.size == 1) 503 to JSONObject().put("error", "private error") else 200 to receipt().put("replayed", true)
            }
        }.use { f ->
            f.controller.open(walletSession()); f.controller.code(code); f.controller.submit()
            val failed = f.await { it.error != null && !it.busy }
            assertEquals(code, failed.code); assertNull(failed.receipt); assertTrue(f.balances.isEmpty()); assertEquals(1, codes.size)
            assertFalse(failed.error!!.contains("private error")); f.controller.submit()
            val done = f.await { it.balanceConfirmed && !it.busy }
            assertTrue(done.receipt!!.replayed); assertEquals(listOf(code, code), codes.toList()); assertEquals(500L, f.balances.single().balanceCents)
        }
    }

    @Test fun aConfirmedReceiptWithFailedWalletReadRetriesOnlyTheRead() {
        var posts = 0; var reads = 0
        fixture { request, _ ->
            if (request.method == "POST") { posts++; 200 to receipt() }
            else { reads++; if (reads == 1) 503 to JSONObject() else 200 to wallet(410) }
        }.use { f ->
            f.controller.open(walletSession()); f.controller.code(code); f.controller.submit()
            val failed = f.await { it.receipt != null && it.error != null && !it.busy }
            assertEquals("", failed.code); assertFalse(failed.balanceConfirmed); assertTrue(f.balances.isEmpty())
            f.controller.submit(); f.await { it.balanceConfirmed && !it.busy }
            assertEquals(1, posts); assertEquals(2, reads); assertEquals(410L, f.balances.single().balanceCents)
        }
    }

    @Test fun invalidOrUnlistedRequestsFailBeforeHttpAndAnAccountSwitchCannotExposeAnOldReceipt() {
        var calls = 0
        fixture { _, _ -> calls++; 200 to receipt() }.use { f ->
            f.controller.open(walletSession()); f.controller.code("not a code"); f.controller.submit()
            assertNotNull(f.controller.state.value!!.error); assertEquals(0, calls)
            assertFalse(RigApi.validPath("/tester-credit-codes/redeem?userId=$other"))
            assertFalse(RigApi.validPath("/tester-credit-codes/redeem/other"))
            assertThrows(IllegalArgumentException::class.java) { runBlocking { f.repository.api.get("/tester-credit-codes/redeem") } }
            assertEquals(0, calls)
        }
        fixture { _, store ->
            store.saveSession(NativeAuthSession("rig_native_" + "n".repeat(43), System.currentTimeMillis() + 60_000, other))
            200 to receipt()
        }.use { f ->
            f.controller.open(walletSession()); f.controller.code(code); f.controller.submit()
            runBlocking { withTimeout(10_000) { f.controller.state.filter { it == null }.first() } }
            assertTrue(f.balances.isEmpty()); assertEquals(other, f.store.session()!!.userId); assertEquals(1, f.errors.size)
        }
    }

    @Test fun signedOutAndOwnerAccountsCannotOpenARecipientCodeAndClosingClearsTheTransientValue() {
        fixture { _, _ -> error("No HTTP request is allowed") }.use { f ->
            f.controller.open(walletSession().copy(funding = "owner-provider"))
            assertNull(f.controller.state.value); assertEquals(1, f.errors.size)
            f.controller.open(walletSession()); f.controller.code(code); f.controller.close()
            assertNull(f.controller.state.value)
            f.controller.open(walletSession()); assertEquals("", f.controller.state.value!!.code)
            f.controller.clear(); f.store.clearSession(); f.controller.open(walletSession())
            assertNull(f.controller.state.value); assertEquals(2, f.errors.size)
            assertFalse(f.records.values.any { it.contains(code) })
        }
    }

    @Test fun aRetryAfterZeroResponseCannotAutomaticallyReplayTheRedemptionPost() {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setResponseCode(503).addHeader("Retry-After", "0").setBody("{}"))
            server.enqueue(MockResponse().setResponseCode(200).setBody(receipt().toString()))
            server.start()
            val client = OkHttpClient.Builder().retryOnConnectionFailure(false).addInterceptor { chain ->
                chain.proceed(chain.request().newBuilder().url(server.url(chain.request().url.encodedPath)).build())
            }.build()
            fixture(client) { _, _ -> error("The local HTTP server handles this request") }.use { f ->
                val error = assertThrows(RigApiException::class.java) {
                    runBlocking { f.repository.redeemTesterCredit(code, f.repository.requireSession()) }
                }
                assertEquals(503, error.status); assertEquals(1, server.requestCount)
                val request = server.takeRequest(1, TimeUnit.SECONDS)!!
                assertEquals("POST", request.method); assertEquals(code, JSONObject(request.body.readUtf8()).getString("code"))
                assertTrue(f.balances.isEmpty())
            }
        }
    }

    private fun receipt() = JSONObject().put("recorded", true).put("state", "redeemed").put("amountCents", 500)
        .put("currency", "EUR").put("replayed", false).put("automaticReload", false)
    private fun wallet(balance: Long) = JSONObject().put("userId", user).put("balanceCents", balance).put("currency", "EUR").put("mode", "live").put("funding", "credits")
    private fun walletSession() = RigSession.fromJson(wallet(0))
    private fun body(request: Request) = JSONObject(Buffer().also { request.body!!.writeTo(it) }.readUtf8())

    private fun fixture(transport: OkHttpClient? = null, respond: (Request, RigStore) -> Pair<Int, JSONObject>): Fixture {
        val records = ConcurrentHashMap<String, String>()
        val store = object : RigStore {
            override fun read(name: String) = records[name]?.let(::JSONObject)
            override fun write(name: String, value: JSONObject?) { if (value == null) records.remove(name) else records[name] = value.toString() }
        }
        store.saveSession(NativeAuthSession("rig_native_" + "s".repeat(43), System.currentTimeMillis() + 60_000, user))
        val client = transport ?: OkHttpClient.Builder().addInterceptor { chain ->
            val (status, value) = respond(chain.request(), store)
            Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1).code(status).message("Fixture")
                .body(value.toString().toResponseBody("application/json".toMediaType())).build()
        }.build()
        val directory = Files.createTempDirectory("rig-tester-credit").toFile()
        val repository = RigRepository(directory, directory, store, RigApi(store, client))
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val balances = CopyOnWriteArrayList<RigSession>(); val errors = CopyOnWriteArrayList<Throwable>()
        return Fixture(repository, store, records, balances, errors, RigTesterCredits(repository, scope, { balances += it }, { errors += it })) {
            scope.cancel(); client.dispatcher.executorService.shutdown(); client.connectionPool.evictAll(); directory.deleteRecursively()
        }
    }

    private class Fixture(val repository: RigRepository, val store: RigStore, val records: Map<String, String>,
        val balances: List<RigSession>, val errors: List<Throwable>, val controller: RigTesterCredits, val dispose: () -> Unit) : AutoCloseable {
        fun await(predicate: (RigTesterCreditDialog) -> Boolean): RigTesterCreditDialog = runBlocking {
            withTimeout(10_000) { controller.state.filter { it != null && predicate(it) }.first()!! }
        }
        override fun close() = dispose()
    }
}
