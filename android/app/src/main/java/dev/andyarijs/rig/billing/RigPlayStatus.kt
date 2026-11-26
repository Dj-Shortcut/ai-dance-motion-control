package dev.andyarijs.rig.billing

import com.android.billingclient.api.Purchase
import dev.andyarijs.rig.data.safeInteger
import org.json.JSONObject
import java.security.MessageDigest

/** Negative-only decisions returned by the authenticated TEST wallet. These
 * never grant credit, acknowledge a purchase or consume a Google product. */
internal data class IgnoredCancelledPlayPurchase(
    val tokenHash: String,
    val productId: String,
    val accountId: String,
    val verifiedAt: Long,
)

internal data class PlayOwnedStatus(
    val intent: JSONObject?,
    val ignoredCancelledPurchases: List<IgnoredCancelledPlayPurchase>,
) {
    fun ignores(purchase: Purchase, config: PlayConfiguration): Boolean {
        if (!config.licenseTest || !config.recoveryReady || purchase.purchaseState != Purchase.PurchaseState.PURCHASED ||
            purchase.quantity != 1 || purchase.products != listOf("rig_credit_5") ||
            purchase.accountIdentifiers?.obfuscatedAccountId != config.accountId) return false
        val token = purchase.purchaseToken
        if (token.length !in 8..4096 || token.any { it.code !in 0x21..0x7e }) return false
        val hash = MessageDigest.getInstance("SHA-256").digest(token.toByteArray(Charsets.UTF_8))
            .joinToString("") { (it.toInt() and 255).toString(16).padStart(2, '0') }
        return ignoredCancelledPurchases.any { it.tokenHash == hash && it.productId == "rig_credit_5" && it.accountId == config.accountId }
    }

    companion object {
        private val hash = Regex("^[a-f0-9]{64}$")
        private val fields = setOf("tokenHash", "productId", "accountId", "purchaseMode", "receiverMode", "reason", "verifiedAt")

        fun parse(value: JSONObject, config: PlayConfiguration, now: Long = System.currentTimeMillis()): PlayOwnedStatus {
            // LIVE never uses a TEST exception, including unexpected server data.
            if (!config.licenseTest || !value.has("ignoredCancelledPurchases")) return PlayOwnedStatus(value.optJSONObject("intent"), emptyList())
            val array = value.getJSONArray("ignoredCancelledPurchases")
            require(array.length() <= 5)
            val ignored = (0 until array.length()).map { index ->
                val item = array.getJSONObject(index)
                require(item.keys().asSequence().toSet() == fields)
                val tokenHash = item.getString("tokenHash")
                val productId = item.getString("productId")
                val accountId = item.getString("accountId")
                val verifiedAt = item.safeInteger("verifiedAt")
                require(hash.matches(tokenHash) && hash.matches(accountId) && accountId == config.accountId && productId == "rig_credit_5" &&
                    config.products.any { it.productId == productId && it.creditsCents == 500L } &&
                    item.getString("purchaseMode") == "live" && item.getString("receiverMode") == "test" &&
                    item.getString("reason") == "cancelled_refunded" && verifiedAt > 0 && verifiedAt <= now + 300_000)
                IgnoredCancelledPlayPurchase(tokenHash, productId, accountId, verifiedAt)
            }
            require(ignored.map { it.tokenHash }.distinct().size == ignored.size)
            return PlayOwnedStatus(value.optJSONObject("intent"), ignored)
        }
    }
}
