package dev.andyarijs.rig.security

import android.app.Activity
import android.content.res.Configuration
import androidx.credentials.CreatePublicKeyCredentialRequest
import androidx.credentials.CreatePublicKeyCredentialResponse
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PublicKeyCredential
import dev.andyarijs.rig.R
import dev.andyarijs.rig.preferredRigLanguage
import dev.andyarijs.rig.data.NativeAuthSession
import dev.andyarijs.rig.data.RigQuote
import dev.andyarijs.rig.data.RigRepository
import org.json.JSONObject
import java.util.Locale

/** Uses the actual WebAuthn challenge and exact generation payload. A local
 * biometric prompt alone is never treated as authorization by RIG. Android's
 * signing-certificate origin must be approved on the server and in the Site's
 * Digital Asset Links; the server fails closed until both are configured. */
internal typealias CredentialAssertion = suspend (Activity, JSONObject) -> JSONObject

internal class RigDeviceSecurity(private val repository: RigRepository,
    private val assertCredential: CredentialAssertion = ::androidCredential) {
    suspend fun status(owner: Boolean = false, session: NativeAuthSession = repository.requireSession()): JSONObject =
        repository.api.get(if (owner) "/owner/security" else "/security", session)

    suspend fun register(activity: Activity): JSONObject {
        val user = repository.requireSession().userId
        val configuration = Configuration(activity.resources.configuration).apply {
            setLocale(Locale.forLanguageTag(preferredRigLanguage(activity)))
        }
        val deviceLabel = activity.createConfigurationContext(configuration).getString(R.string.msg_android_phone)
        val challenge = repository.api.post("/security/registration/options", JSONObject().put("label", deviceLabel))
        val response = CredentialManager.create(activity).createCredential(activity,
            CreatePublicKeyCredentialRequest(challenge.getJSONObject("publicKey").toString()))
        repository.checkUser(user)
        check(response is CreatePublicKeyCredentialResponse) { "De passkey is niet ingesteld." }
        return repository.api.post("/security/registration/verify", JSONObject().put("challengeId", challenge.getString("challengeId"))
            .put("credential", JSONObject(response.registrationResponseJson)))
    }

    suspend fun verify(activity: Activity, quote: RigQuote): JSONObject {
        check(quote.funding in setOf("credits", "owner-provider")) { "Deze video gebruikt geen apparaatbevestiging." }
        val user = repository.requireSession().userId
        val owner = quote.funding == "owner-provider"
        val challenge = repository.api.post(if (owner) "/owner/security/verification/options" else "/security/verification/options",
            JSONObject().put("operation", if (owner) "owner-generation" else "customer-generation").put("payload", quote.confirmationPayload()))
        val credential = assertCredential(activity, challenge.getJSONObject("publicKey"))
        repository.checkUser(user)
        return JSONObject().put("challengeId", challenge.getString("challengeId")).put("credential", credential)
    }
}

private suspend fun androidCredential(activity: Activity, publicKey: JSONObject): JSONObject {
    val options = GetPublicKeyCredentialOption(publicKey.toString())
    val response = CredentialManager.create(activity).getCredential(activity, GetCredentialRequest(listOf(options)))
    val credential = response.credential
    check(credential is PublicKeyCredential) { "Je apparaatbevestiging is niet afgerond." }
    return JSONObject(credential.authenticationResponseJson)
}
