package dev.andyarijs.rig.billing

import android.app.Activity
import android.content.Context
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.BillingClientStateListener
import com.android.billingclient.api.BillingFlowParams
import com.android.billingclient.api.BillingResult
import com.android.billingclient.api.PendingPurchasesParams
import com.android.billingclient.api.ProductDetails
import com.android.billingclient.api.Purchase
import com.android.billingclient.api.QueryProductDetailsParams
import com.android.billingclient.api.QueryPurchasesParams
import dev.andyarijs.rig.data.RigApiException
import dev.andyarijs.rig.data.RigRepository
import dev.andyarijs.rig.data.RigStorageUnavailable
import dev.andyarijs.rig.data.NativeAuthSession
import dev.andyarijs.rig.data.safeInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import java.util.UUID
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

data class RigCreditPackage(val productId: String, val creditsCents: Long, val priceCents: Long, val formattedPrice: String)

internal fun playPurchaseRequestId(previous: JSONObject?, intent: JSONObject?, productId: String, accountId: String): String {
    val finished = intent != null && !intent.optBoolean("recoveryPending") &&
        intent.optString("state") in setOf("expired", "refunded", "cancelled", "canceled")
    return if (!finished && previous != null && previous.optString("productId") == productId && previous.optString("accountId") == accountId) {
        previous.getString("intentId")
    } else UUID.randomUUID().toString()
}
data class RigPlayWalletChange(val intentId: String, val state: String)

data class RigBillingState(
    val loading: Boolean = false,
    val available: Boolean = false,
    val packages: List<RigCreditPackage> = emptyList(),
    val pending: Boolean = false,
    val message: String = "Aankopen via Google Play zijn nog niet beschikbaar.",
    val resumeProductId: String? = null,
    val userId: String? = null,
    val licenseTest: Boolean = false,
    val walletChange: RigPlayWalletChange? = null,
) {
    val creditedIntentId: String? get() = walletChange?.takeIf { it.state == "credited" }?.intentId
}

internal interface PlayStoreGateway {
    suspend fun connect()
    suspend fun purchases(): List<Purchase>
    suspend fun products(config: PlayConfiguration): List<RigCreditPackage>
    fun launch(productId: String, accountId: String): Int
    fun close()
}

internal data class ApprovedPlayProduct(val productId: String, val creditsCents: Long, val priceCents: Long)
internal data class PlayConfiguration(val enabled: Boolean, val recoveryReady: Boolean, val accountId: String?, val products: List<ApprovedPlayProduct>, val licenseTest: Boolean = false) {
    fun forFunding(funding: String?): PlayConfiguration = when {
        funding == null || (funding == "owner-provider" && !licenseTest) -> PlayConfiguration(false, false, null, emptyList())
        funding == "owner-provider" -> copy(products = products.filter { it.productId == "rig_credit_5" })
        else -> this
    }

    fun creditedOwnerTest(funding: String?, intent: JSONObject?): Boolean =
        funding == "owner-provider" && licenseTest && intent != null && intent.optString("accountId") == accountId &&
            intent.optString("productId") == "rig_credit_5" && intent.optLong("creditsCents") == 500L && intent.optString("state") == "credited"

    fun matchesCheckout(user: String, productId: String, shown: RigBillingState): Boolean {
        val offer = products.singleOrNull { it.productId == productId } ?: return false
        return enabled && recoveryReady && shown.userId == user && shown.licenseTest == licenseTest && shown.available &&
            shown.packages.any { it.productId == productId && it.priceCents == offer.priceCents && it.creditsCents == offer.creditsCents }
    }

    fun liveWalletChange(intent: JSONObject?): RigPlayWalletChange? {
        if (licenseTest || intent == null || intent.optString("state") !in setOf("credited", "refunded") || intent.optString("accountId") != accountId) return null
        val product = products.singleOrNull { it.productId == intent.optString("productId") } ?: return null
        val id = intent.optString("intentId")
        return id.takeIf { Regex("^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$").matches(it) &&
            runCatching { intent.safeInteger("creditsCents") == product.creditsCents }.getOrDefault(false) }?.let { RigPlayWalletChange(it, intent.getString("state")) }
    }

    fun creditedLiveIntent(intent: JSONObject?): String? = liveWalletChange(intent)?.takeIf { it.state == "credited" }?.intentId

    companion object {
        private val credits = mapOf("rig_credit_5" to 500L, "rig_credit_10" to 1000L, "rig_credit_25" to 2500L)
        fun parse(value: JSONObject): PlayConfiguration {
            if (value.opt("recoveryReady") != true) return PlayConfiguration(false, false, null, emptyList())
            require(value.opt("enabled") is Boolean)
            require(value.getString("currency") == "EUR" && value.getString("mode") in setOf("live", "test"))
            val account = value.getString("accountId")
            require(Regex("^[a-f0-9]{64}$").matches(account))
            val array = value.getJSONArray("products")
            val products = (0 until array.length()).map { index ->
                val item = array.getJSONObject(index)
                ApprovedPlayProduct(item.getString("productId"), item.safeInteger("creditsCents"), item.safeInteger("priceCents")).also {
                    require(credits[it.productId] == it.creditsCents && it.priceCents in 1..100_000)
                }
            }
            require(products.map { it.productId }.distinct().size == products.size)
            return PlayConfiguration(value.optBoolean("enabled"), true, account, products, value.getString("mode") == "test")
        }
    }
}

// Fixed diagnostic labels identify the failed check without exposing a server
// body, purchase token, account identifier, exception text or Play debug message.
internal enum class PlayRefreshStage(val action: String) {
    CONFIG("De RIG-betaalinstellingen konden niet worden geladen."),
    STATUS("RIG kon je aankoopstatus niet ophalen."),
    CONNECT("Google Play kon niet verbinden. Controleer of de Play Store werkt."),
    PURCHASES("Google Play kon je bestaande aankopen niet ophalen."),
    CONFIRM("RIG kon je bestaande aankoop niet bevestigen."),
    PRODUCTS("Google Play kon de pakketprijzen niet ophalen."),
    LOCAL("RIG kon je aankoopgegevens niet bewaren."),
}

internal class PlayStoreFailure(val responseCode: Int, message: String) : Exception(message)

internal fun playRefreshFailure(stage: PlayRefreshStage, error: Exception): String {
    val serverCodes = mapOf("native_session_required" to "LOGIN", "login_required" to "LOGIN",
        "google_play_not_configured" to "UNAVAILABLE", "play_verification_pending" to "VERIFY_PENDING",
        "play_purchase_not_admitted" to "NOT_ADMITTED")
    val detail = when (error) {
        is RigApiException -> "-HTTP" + error.status.takeIf { it in 100..599 }?.toString().orEmpty() +
            (serverCodes[error.code]?.let { "-$it" } ?: "")
        is PlayStoreFailure -> "-PLAY" + error.responseCode.takeIf { it in setOf(-3, -2, -1, 1, 2, 3, 4, 5, 6, 7, 8, 12) }?.toString().orEmpty()
        is RigStorageUnavailable -> "-STORAGE"
        else -> ""
    }
    val action = when {
        error is RigStorageUnavailable -> "RIG kon je aankoopgegevens niet veilig lezen of bewaren."
        error is RigApiException && error.status == 401 -> "Meld je opnieuw aan in RIG."
        else -> stage.action + " Probeer de status later opnieuw."
    }
    return "$action Koop niet opnieuw als je al hebt betaald. [RIG-PLAY-${stage.name}$detail]"
}

/** Native Play checkout. The app never grants credit and never consumes or
 * acknowledges purchases. RIG verifies Google proof, credits once, and then
 * consumes server-side; an interrupted response remains recoverable. */
class RigPlayBilling internal constructor(
    context: Context?, private val repository: RigRepository, private val scope: CoroutineScope,
    private val fundingFor: (String) -> String?, private val gateway: PlayStoreGateway?,
    private val checkoutDispatcher: CoroutineDispatcher,
) {
    constructor(context: Context, repository: RigRepository, scope: CoroutineScope, fundingFor: (String) -> String?) :
        this(context, repository, scope, fundingFor, null, Dispatchers.Main.immediate)
    private val mutex = Mutex()
    private val mutableState = MutableStateFlow(RigBillingState())
    val state: StateFlow<RigBillingState> = mutableState.asStateFlow()
    private var closed = false
    private val billingDelegate = lazy { BillingClient.newBuilder(requireNotNull(context).applicationContext)
        .setListener { result, _ -> purchasesUpdated(result.responseCode) }
        .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
        .enableAutoServiceReconnection()
        .build() }
    private val billing get() = billingDelegate.value

    internal fun purchasesUpdated(responseCode: Int) {
        scope.launch {
            if (closed) return@launch
            if (responseCode == BillingClient.BillingResponseCode.USER_CANCELED) {
                mutableState.value = mutableState.value.copy(loading = false, message = "De Google-betaling is geannuleerd. Er is geen tegoed verondersteld.")
            }
            // A callback never grants credit or automatically opens checkout.
            refresh()
        }
    }

    suspend fun refresh() = mutex.withLock {
        if (closed) return@withLock
        val session = try {
            repository.store.session() ?: run { mutableState.value = RigBillingState(message = "Meld je aan om je tegoed te bekijken."); return@withLock }
        } catch (error: RigStorageUnavailable) {
            mutableState.value = RigBillingState(pending = true, message = error.message.orEmpty())
            return@withLock
        }
        val user = session.userId
        mutableState.value = (mutableState.value.takeIf { it.userId == user } ?: RigBillingState()).copy(loading = true, userId = user)
        var licenseTest = false
        var walletChange: RigPlayWalletChange? = null
        var stage = PlayRefreshStage.CONFIG
        try {
            val config = configuration(session)
            licenseTest = config.licenseTest
            if (!config.recoveryReady) { mutableState.value = RigBillingState(); return@withLock }
            stage = PlayRefreshStage.STATUS
            var ownedStatus = status(session, config)
            var intent = ownedStatus.intent
            walletChange = config.liveWalletChange(intent)
            val key = purchaseKey(user, licenseTest)
            if (intent != null && config.creditedOwnerTest(fundingFor(user), intent) && intent.optBoolean("consumed") && !intent.optBoolean("recoveryPending")) {
                stage = PlayRefreshStage.LOCAL
                repository.store.write(key, null)
                mutableState.value = RigBillingState(userId = user, licenseTest = true, message = "€ 5,00 testtegoed is bijgeschreven. Je test is afgerond.")
                return@withLock
            }
            stage = PlayRefreshStage.CONNECT
            connect()
            var unmatched = false
            stage = PlayRefreshStage.PURCHASES
            for (purchase in purchases()) {
                repository.checkUser(user)
                if (ownedStatus.ignores(purchase, config)) continue
                if (!ownedPurchase(purchase, config)) { unmatched = true; continue }
                val product = purchase.products.single()
                val current = intent
                if (current == null || current.optString("productId") != product || current.optString("accountId") != config.accountId) { unmatched = true; continue }
                if (purchase.purchaseState in setOf(Purchase.PurchaseState.PURCHASED, Purchase.PurchaseState.PENDING)) {
                    stage = PlayRefreshStage.CONFIRM
                    intent = repository.api.post("/payments/google-play/confirm", JSONObject()
                        .put("intentId", current.getString("intentId")).put("productId", product).put("purchaseToken", purchase.purchaseToken), session)
                    repository.checkUser(user)
                    walletChange = config.liveWalletChange(intent)
                    if (config.licenseTest && intent.optString("state") in setOf("cancelled", "canceled", "refunded")) {
                        // Confirm returns only an intent. Fetch the independently
                        // persisted negative decision before ignoring this token.
                        stage = PlayRefreshStage.STATUS
                        ownedStatus = status(session, config)
                        intent = ownedStatus.intent
                        if (!ownedStatus.ignores(purchase, config)) unmatched = true
                    }
                    if (purchase.purchaseState == Purchase.PurchaseState.PENDING) unmatched = true
                } else {
                    unmatched = true
                }
            }
            if (intent != null && intent.optString("state") == "credited" && intent.optBoolean("consumed") && !intent.optBoolean("recoveryPending")) {
                stage = PlayRefreshStage.LOCAL
                repository.store.write(key, null)
            }
            val blocked = unmatched || intent?.optBoolean("newPurchasesBlocked") == true
            val resumable = !unmatched && intent?.optString("state") == "prepared" && intent.optLong("expiresAt") > System.currentTimeMillis()
            val ownerCredited = config.creditedOwnerTest(fundingFor(user), intent)
            stage = PlayRefreshStage.PRODUCTS
            val display = if (config.enabled && !ownerCredited && (!blocked || resumable)) offers(config).map { it.display }
                .filter { !resumable || it.productId == intent?.optString("productId") } else emptyList()
            repository.checkUser(user)
            mutableState.value = RigBillingState(userId = user, licenseTest = licenseTest, available = config.enabled && (!blocked || resumable) && display.isNotEmpty(), packages = display,
                pending = blocked, message = when {
                    unmatched -> "Een bestaande Google-aankoop wordt nog gecontroleerd. Gebruik hetzelfde RIG-account en koop niet opnieuw."
                    ownerCredited -> if (blocked) "€ 5,00 testtegoed is bijgeschreven. Google verwerkt de aankoop nog." else "€ 5,00 testtegoed is bijgeschreven. Je test is afgerond."
                    licenseTest && intent?.optString("state") == "credited" -> "Je testtegoed is bijgeschreven in de testomgeving."
                    intent?.optString("state") == "credited" -> if (blocked) "Je tegoed is bijgeschreven. De Google-afhandeling loopt nog." else "Je aankoop is bevestigd. Je actuele RIG-tegoed staat bij je account."
                    resumable -> "Je Google-betaling is nog niet afgerond. Je kunt hetzelfde pakket veilig hervatten."
                    blocked -> "Je aankoop wordt gecontroleerd. Koop niet opnieuw; je tegoed verschijnt na de bevestiging."
                    !config.enabled -> "Nieuwe Google Play-aankopen zijn nog niet beschikbaar. Bestaande aankopen blijven gecontroleerd."
                    display.isEmpty() -> "Deze tegoedpakketten zijn nog niet beschikbaar in Google Play."
                    licenseTest -> "Kies in Google Play de testkaart die altijd goedkeurt. Controleer of het betaalvenster een testaankoop vermeldt."
                    else -> "Je betaalt veilig via Google Play. RIG schrijft je tegoed na de betaalbevestiging bij."
                }, resumeProductId = if (resumable) intent?.optString("productId") else null,
                walletChange = config.liveWalletChange(intent))
        } catch (error: CancellationException) { throw error } catch (error: Exception) {
            mutableState.value = RigBillingState(userId = user, licenseTest = licenseTest, pending = pendingAfterFailure(user, licenseTest), walletChange = walletChange,
                message = playRefreshFailure(stage, error))
        }
    }

    suspend fun purchase(activity: Activity?, productId: String) = mutex.withLock {
        if (closed) return@withLock
        val session = repository.requireSession()
        val user = session.userId
        val shown = mutableState.value
        var licenseTest = false
        mutableState.value = mutableState.value.copy(loading = true, available = false)
        try {
            val config = configuration(session)
            licenseTest = config.licenseTest
            check(config.enabled && config.recoveryReady) { "Google Play-aankopen zijn nog niet beschikbaar." }
            check(config.matchesCheckout(user, productId, shown)) { "Controleer deze aankoop opnieuw." }
            val key = purchaseKey(user, config.licenseTest)
            val ownedStatus = status(session, config)
            var intent = ownedStatus.intent
            connect()
            val receipts = purchases()
            repository.checkUser(user)
            check(receipts.all { ownedStatus.ignores(it, config) }) { "Er is nog een Google-aankoop om te controleren. Koop niet opnieuw." }
            check(!config.creditedOwnerTest(fundingFor(user), intent)) { "Je testtegoed is al bijgeschreven." }
            if (intent?.optBoolean("newPurchasesBlocked") == true) {
                // A dismissed, not-yet-paid sheet may be explicitly reopened;
                // pending/credited/refund purchases may never be charged again.
                check(intent.optString("state") == "prepared" && intent.optString("productId") == productId && intent.optLong("expiresAt") > System.currentTimeMillis()) {
                    "Je bestaande aankoop wordt nog gecontroleerd. Koop niet opnieuw."
                }
            }
            // ProductDetails are refreshed immediately before showing Google's
            // sheet; only the server-approved exact EUR amount is accepted.
            val offer = offers(config).singleOrNull { it.display.productId == productId }
                ?: throw IllegalStateException("Dit pakket heeft nog geen bevestigde Google-prijs.")
            repository.checkUser(user)
            if (intent == null || intent.optString("state") != "prepared" || intent.optLong("expiresAt") <= System.currentTimeMillis()) {
                val old = repository.store.read(key)
                val requestId = playPurchaseRequestId(old, intent, productId, requireNotNull(config.accountId))
                repository.store.write(key, JSONObject().put("intentId", requestId).put("productId", productId).put("accountId", config.accountId))
                intent = repository.api.post("/payments/google-play/intents", JSONObject().put("productId", productId).put("requestId", requestId), session)
            }
            require(intent.getString("productId") == productId && intent.getString("accountId") == config.accountId && intent.getString("state") == "prepared" &&
                intent.getLong("creditsCents") == offer.display.creditsCents && intent.getLong("expiresAt") > System.currentTimeMillis()) { "Deze aankoop kon niet veilig worden voorbereid." }
            repository.store.write(key, JSONObject().put("intentId", intent.getString("intentId")).put("productId", productId).put("accountId", config.accountId))
            repository.checkUser(user)
            val current = configuration(session)
            check(current.accountId == config.accountId && current.licenseTest == config.licenseTest &&
                current.matchesCheckout(user, productId, shown)) { "De Google-betaalinstellingen zijn gewijzigd. Controleer je aankoopstatus." }
            mutableState.value = RigBillingState(userId = user, licenseTest = config.licenseTest, pending = true, message =
                if (config.licenseTest) "Bevestig alleen met de Google Play-testkaart." else "Rond je aankoop af in het beveiligde Google Play-scherm.")
            val result = withContext(checkoutDispatcher) {
                repository.checkUser(user)
                check(current.forFunding(fundingFor(user)).matchesCheckout(user, productId, shown)) { "Controleer deze aankoop opnieuw." }
                gateway?.launch(productId, requireNotNull(config.accountId)) ?: run {
                    val productParams = BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(requireNotNull(offer.details))
                        .apply { offer.offerToken?.let(::setOfferToken) }.build()
                    billing.launchBillingFlow(requireNotNull(activity), BillingFlowParams.newBuilder().setProductDetailsParamsList(listOf(productParams))
                        .setObfuscatedAccountId(config.accountId!!).build()).responseCode
                }
            }
            check(result == BillingClient.BillingResponseCode.OK) { "Google Play kon het betaalscherm niet openen. Controleer je aankoopstatus voordat je opnieuw probeert." }
        } catch (error: CancellationException) { throw error } catch (error: Exception) {
            mutableState.value = RigBillingState(userId = user, licenseTest = licenseTest, pending = pendingAfterFailure(user, licenseTest),
                message = error.message?.takeIf { it.length < 250 && !it.contains("http") } ?: "De aankoop kon niet worden gestart. Controleer eerst je aankoopstatus.")
        }
    }

    private fun purchaseKey(user: String, licenseTest: Boolean) = if (licenseTest) "play-test-$user" else "play-$user"

    private fun pendingAfterFailure(user: String, licenseTest: Boolean) = try {
        repository.store.read(purchaseKey(user, licenseTest)) != null
    } catch (_: RigStorageUnavailable) { true }

    private suspend fun configuration(session: NativeAuthSession): PlayConfiguration =
        PlayConfiguration.parse(repository.api.get("/payments/google-play/config", session)).also { repository.checkUser(session.userId) }.forFunding(fundingFor(session.userId))

    private suspend fun status(session: NativeAuthSession, config: PlayConfiguration): PlayOwnedStatus {
        val user = session.userId
        val local = repository.store.read(purchaseKey(user, config.licenseTest))
            ?: if (config.licenseTest) repository.store.read("play-$user")?.takeIf { it.optString("accountId") == config.accountId } else null
        val id = local?.optString("intentId")?.takeIf { Regex("^[a-f0-9-]{36}$").matches(it) }
        val value = repository.api.get("/payments/google-play/status" + (if (id == null) "" else "?intentId=$id"), session)
        repository.checkUser(user)
        return PlayOwnedStatus.parse(value, config)
    }

    private fun ownedPurchase(purchase: Purchase, config: PlayConfiguration): Boolean = purchase.products.size == 1 && purchase.quantity == 1 &&
        config.products.any { it.productId == purchase.products.single() } && purchase.accountIdentifiers?.obfuscatedAccountId == config.accountId

    private data class Offer(val details: ProductDetails?, val offerToken: String?, val display: RigCreditPackage)
    private suspend fun offers(config: PlayConfiguration): List<Offer> {
        gateway?.let { return it.products(config).map { product -> Offer(null, null, product) } }
        if (config.products.isEmpty()) return emptyList()
        val query = QueryProductDetailsParams.newBuilder().setProductList(config.products.map {
            QueryProductDetailsParams.Product.newBuilder().setProductId(it.productId).setProductType(BillingClient.ProductType.INAPP).build()
        }).build()
        val details = withTimeout(20_000) { suspendCancellableCoroutine<List<ProductDetails>> { continuation ->
            billing.queryProductDetailsAsync(query) { result, response ->
                if (!continuation.isActive) return@queryProductDetailsAsync
                if (result.responseCode == BillingClient.BillingResponseCode.OK) continuation.resume(response.productDetailsList)
                else continuation.resumeWithException(PlayStoreFailure(result.responseCode, "Google Play kon de prijzen niet controleren."))
            }
        } }
        return details.mapNotNull { detail ->
            val approved = config.products.singleOrNull { it.productId == detail.productId } ?: return@mapNotNull null
            val matching = detail.oneTimePurchaseOfferDetailsList.orEmpty().filter { it.priceCurrencyCode == "EUR" && it.priceAmountMicros == approved.priceCents * 10_000 }
            // Ambiguous/discounter offers must not select an unexpected amount.
            val offer = matching.singleOrNull() ?: return@mapNotNull null
            Offer(detail, offer.offerToken, RigCreditPackage(approved.productId, approved.creditsCents, approved.priceCents, offer.formattedPrice))
        }.sortedBy { it.display.creditsCents }
    }

    private suspend fun purchases(): List<Purchase> = gateway?.purchases() ?: withTimeout(20_000) { suspendCancellableCoroutine { continuation ->
        billing.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.INAPP).build()) { result, list ->
            if (!continuation.isActive) return@queryPurchasesAsync
            if (result.responseCode == BillingClient.BillingResponseCode.OK) continuation.resume(list)
            else continuation.resumeWithException(PlayStoreFailure(result.responseCode, "Je Google-aankopen konden niet worden gecontroleerd."))
        }
    } }

    private suspend fun connect() {
        gateway?.let { it.connect(); return }
        if (billing.isReady) return
        withTimeout(20_000) { suspendCancellableCoroutine<Unit> { continuation ->
            billing.startConnection(object : BillingClientStateListener {
                override fun onBillingSetupFinished(result: BillingResult) {
                    if (!continuation.isActive) return
                    if (result.responseCode == BillingClient.BillingResponseCode.OK) continuation.resume(Unit)
                    else continuation.resumeWithException(PlayStoreFailure(result.responseCode, "Google Play is niet beschikbaar op dit apparaat."))
                }
                override fun onBillingServiceDisconnected() { /* automatic reconnect; never retry a purchase */ }
            })
        } }
    }

    fun close() { closed = true; gateway?.close(); if (billingDelegate.isInitialized()) billing.endConnection() }
}
