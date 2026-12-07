package dev.andyarijs.rig.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.Locale
import java.util.UUID

internal fun normalizedTesterCode(value: String): String = value.trim().uppercase(Locale.ROOT).also {
    require(Regex("^RIG-[A-F0-9]{32}$").matches(it)) { "Plak de volledige RIG-testcode." }
}

data class RigTesterCreditReceipt(val replayed: Boolean) {
    companion object {
        fun fromJson(value: JSONObject): RigTesterCreditReceipt {
            require(value.opt("recorded") == true && value.opt("state") == "redeemed" &&
                value.safeInteger("amountCents").let { it in 100L..5000L && it % 100L == 0L } && value.opt("currency") == "EUR" &&
                value.opt("automaticReload") == false && value.opt("replayed") is Boolean)
            return RigTesterCreditReceipt(value.getBoolean("replayed"))
        }
    }
}

data class RigTesterCreditDialog(
    val userId: String,
    val id: String = UUID.randomUUID().toString(),
    val code: String = "",
    val busy: Boolean = false,
    val receipt: RigTesterCreditReceipt? = null,
    val balanceConfirmed: Boolean = false,
    val error: String? = null,
)

/** The invitation is held only in this open dialog, never in durable storage.
 * A verified receipt and a fresh wallet read are separate steps. A lost POST
 * response requires the user's explicit retry of the same one-use code. */
class RigTesterCredits(
    private val repository: RigRepository,
    private val scope: CoroutineScope,
    private val onBalance: (RigSession) -> Unit,
    private val onAccountError: (Throwable) -> Unit,
) {
    private val mutable = MutableStateFlow<RigTesterCreditDialog?>(null)
    val state = mutable.asStateFlow()
    private var job: Job? = null

    fun open(account: RigSession) {
        if (mutable.value?.busy == true) return
        try {
            val session = repository.requireSession()
            check(session.userId == account.userId && account.funding != "owner-provider")
            mutable.value = RigTesterCreditDialog(session.userId)
        } catch (error: Exception) { onAccountError(error) }
    }

    fun close() { if (mutable.value?.busy != true) clear() }
    fun clear() { job?.cancel(); job = null; mutable.value = null }
    fun accountChanged(userId: String?) { if (mutable.value?.userId != userId) clear() }

    fun code(value: String) {
        if (value.length > 128) return
        mutable.update { active ->
            if (active == null || active.busy || active.receipt != null) active
            else active.copy(code = value, error = null)
        }
    }

    fun submit() {
        val current = mutable.value ?: return
        if (current.busy || current.balanceConfirmed) return
        val session = try {
            repository.requireSession().also {
                check(it.userId == current.userId) { "Je account is gewijzigd. Open je tegoed opnieuw." }
                if (current.receipt == null) normalizedTesterCode(current.code)
            }
        } catch (error: Exception) {
            if (error is IllegalArgumentException) mutable.value = current.copy(error = "Plak de volledige RIG-testcode.")
            else { clear(); onAccountError(error) }
            return
        }
        fun change(update: (RigTesterCreditDialog) -> RigTesterCreditDialog) {
            mutable.update { active ->
                if (active?.id == current.id && active.userId == current.userId) update(active) else active
            }
        }
        if (!mutable.compareAndSet(current, current.copy(busy = true, error = null))) return
        job = scope.launch {
            try {
                if (current.receipt == null) {
                    val receipt = repository.redeemTesterCredit(current.code, session)
                    change { it.copy(code = "", receipt = receipt) }
                }
                val balance = repository.testerCreditBalance(session)
                if (mutable.value?.id == current.id) {
                    onBalance(balance)
                    change { it.copy(balanceConfirmed = true) }
                }
            } catch (error: CancellationException) { throw error }
            catch (error: Exception) {
                if (error is RigSessionReplacedException || error is RigApiException && error.status == 401) {
                    clear(); onAccountError(error)
                } else change {
                    it.copy(error = if (it.receipt != null) "Je code is verwerkt. Je saldo kon nog niet worden gecontroleerd."
                        else if (error is RigApiException && error.status == 429) "Even wachten. Probeer dezelfde code later opnieuw."
                        else "De code kon niet worden bevestigd. Controleer de code en probeer dezelfde code opnieuw.")
                }
            } finally { change { it.copy(busy = false) } }
        }
    }
}
