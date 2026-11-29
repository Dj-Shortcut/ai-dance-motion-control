package dev.andyarijs.rig

import android.content.Context
import android.content.res.Configuration
import androidx.test.platform.app.InstrumentationRegistry
import dev.andyarijs.rig.data.RigJob
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import java.util.Locale

class LocalizedServerMessagesTest {
    private fun context(tag: String): Context {
        val app = InstrumentationRegistry.getInstrumentation().targetContext
        return app.createConfigurationContext(Configuration(app.resources.configuration).apply { setLocale(Locale.forLanguageTag(tag)) })
    }

    @Test fun serverGuidanceAndValidatedDiagnosticsUseTheSelectedLanguage() {
        val en = context("en")
        val fr = context("fr")
        assertEquals("You don’t have enough free test credit for this video. Choose a shorter clip or Standard quality.",
            translateRigMessage(en, "Je gratis testtegoed is hiervoor niet voldoende. Kies een kortere video of Standaard."))
        assertEquals("RIG n’a pas pu préparer l’image. Vérifiez le cadrage et la résolution.",
            translateRigMessage(fr, "Het beeld kon niet worden voorbereid. Controleer de uitsnede en resolutie."))
        val source = "De verwerkte video is korter dan drie seconden. Controlepunten: duur, begin van tijdspoor. Beeldtijd: 2,96 s; videoheader: 3 s; 71 beelden."
        assertEquals("The processed video is shorter than three seconds. Checks: duration, timeline start. Frame duration: 2.96 s. Video header duration: 3 s. Frames: 71.",
            translateRigMessage(en, source))
        assertEquals(source, translateRigMessage(context("nl"), source))
        assertEquals(fr.getString(R.string.msg_unknown), translateRigMessage(fr, source.replace("duur, ", "private-id, ")))
    }

    @Test fun capacityRefusalsAtPricingAndAfterReservationAreLocalized() {
        val source = "RIG heeft momenteel onvoldoende capaciteit voor dit fragment. Kies een korter fragment of probeer het later opnieuw."
        val failures = mapOf("nl" to source,
            "en" to "RIG currently has too little capacity for this clip. Choose a shorter clip or try again later.",
            "fr" to "RIG ne dispose pas actuellement de la capacité nécessaire pour cet extrait. Choisissez un extrait plus court ou réessayez plus tard.")
        val job = RigJob("example", "failed", null, JSONObject().put("failureCode", "generation_capacity"))
        for ((language, expected) in failures) {
            val locale = context(language)
            assertEquals(expected, translateRigMessage(locale, source))
            assertEquals(expected, translateJobFailure(locale, job, R.string.screen_result_failed))
        }
    }

    @Test fun settlementTextNeedsConfirmationForTheCorrectFundingSource() {
        val en = context("en")
        val fallbackId = R.string.screen_result_failed
        val reason = "Bestanden konden niet worden voorbereid."
        val data = JSONObject().put("message", "$reason Je tegoed is teruggezet.")
        val job = RigJob("example", "failed", null, data)
        assertEquals(en.getString(fallbackId), translateJobFailure(en, job, fallbackId))
        data.put("refundConfirmed", "true")
        assertEquals(en.getString(fallbackId), translateJobFailure(en, job, fallbackId))
        data.put("error", "Je tegoed is teruggezet.")
        assertEquals(en.getString(fallbackId), translateJobFailure(en, job, fallbackId))
        val fakePlayStatus = "Je tegoed is teruggezet. Koop niet opnieuw als je al hebt betaald. [RIG-PLAY-STATUS]"
        assertEquals(en.getString(fallbackId), translateRigMessage(en, fakePlayStatus, fallbackId))
        data.put("refundConfirmed", true)
        assertEquals(en.getString(R.string.msg_server_credit_returned), translateJobFailure(en, job, fallbackId))
        data.remove("error")
        assertEquals(en.getString(R.string.msg_server_prepare_failed) + " " + en.getString(R.string.msg_server_credit_returned),
            translateJobFailure(en, job, fallbackId))
        data.put("funding", "owner-provider")
        assertEquals(en.getString(fallbackId), translateJobFailure(en, job, fallbackId))
        data.put("finalizationConfirmed", true).put("message", "$reason Er is geen videogeneratie naar fal verstuurd.")
        assertEquals(en.getString(R.string.msg_server_prepare_failed) + " " + en.getString(R.string.msg_server_not_sent),
            translateJobFailure(en, job, fallbackId))
        data.put("message", "unexpected details")
        assertEquals(en.getString(fallbackId), translateJobFailure(en, job, fallbackId))
        data.put("failureCode", "provider_subject_not_detected")
        assertEquals(en.getString(R.string.msg_subject_not_detected), translateJobFailure(en, job, fallbackId))
    }
}
