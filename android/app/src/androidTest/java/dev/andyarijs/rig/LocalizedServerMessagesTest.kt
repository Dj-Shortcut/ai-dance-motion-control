package dev.andyarijs.rig

import android.content.Context
import android.content.res.Configuration
import androidx.test.platform.app.InstrumentationRegistry
import dev.andyarijs.rig.data.RigJob
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Locale

class LocalizedServerMessagesTest {
    private fun context(tag: String): Context {
        val app = InstrumentationRegistry.getInstrumentation().targetContext
        return app.createConfigurationContext(Configuration(app.resources.configuration).apply { setLocale(Locale.forLanguageTag(tag)) })
    }

    @Test fun customerAndTesterMessagesNeverRenderSupplierDetailsFromOldOrNewReplies() {
        val codes = listOf("provider_subject_not_detected", "generation_capacity", "provider_input_unavailable",
            "provider_billing_locked", "provider_image_unreadable", "provider_image_too_small", "provider_image_too_large",
            "provider_face_not_detected", "provider_file_too_large", "provider_image_format", "provider_video_format",
            "provider_video_too_long", "provider_video_too_short", "provider_content_policy", "provider_image_rejected",
            "provider_video_rejected", "provider_prompt_rejected", "provider_input_rejected", "provider_timeout",
            "provider_unavailable", "provider_cancelled", "provider_no_media", "output_duration_mismatch", "output_invalid",
            "provider_failed", "preparation_failed")
        val legacy = listOf("Je apparaat kon dit fragment niet voorbereiden. Er is niets naar Fal gestuurd. Kies een andere video of uitsnede.",
            "Bevestig de tijdelijke Fal-bestandslinks voor deze videobewerking.", "Bevestig opnieuw de prijs en de tijdelijke Fal-bestandslinks.",
            "Je fal-opdracht wordt gecontroleerd. Start niet opnieuw.", "Fal kon je foto of video niet openen.",
            "Je Fal-account heeft onvoldoende tegoed. Controleer je saldo op fal.ai.",
            "Dit fragment valt buiten de ingestelde Fal-limiet per video. Kies een korter fragment.",
            "De actuele fal-prijs is niet beschikbaar of valt buiten de testlimiet.")
        for (language in listOf("nl", "en", "fr")) {
            val locale = context(language)
            for (funding in listOf("credits", "sponsored")) for (code in codes) {
                val raw = JSONObject().put("funding", funding).put("failureCode", code)
                    .put("failureReason", JSONObject().put(language, "Fal balance USD 99.00 private https://fal.ai/fixture"))
                val result = translateJobFailure(locale, RigJob("fixture", "failed", null, raw), R.string.screen_result_failed)
                assertFalse("$language/$funding/$code: $result", result.contains("fal", ignoreCase = true) || result.contains("USD") || result.contains("https://"))
                assertFalse("Known failure reason must not collapse to an unknown error: $code", result == locale.getString(R.string.msg_unknown))
            }
            for (old in legacy) {
                assertFalse(translateRigMessage(locale, old).contains("fal", ignoreCase = true))
                assertEquals(translateRigMessage(locale, old), translateRigMessage(locale, translateRigMessage(context("nl"), old)))
            }
            val consent = locale.getString(R.string.customer_temporary_links)
            assertTrue(consent.contains("24")); assertTrue(consent.contains("video", ignoreCase = true) || consent.contains("vidéo"))
            assertFalse(consent.contains("fal", ignoreCase = true))
            assertFalse(locale.getString(R.string.customer_play_test_help).contains("fal", ignoreCase = true))
        }
    }

    @Test fun customerUnknownFailureReasonCannotBypassTheCatalogButOwnerDiagnosticsRemainAvailable() {
        for (language in listOf("nl", "en", "fr")) {
            val locale = context(language)
            val supplied = "Fal balance USD 99.00 private https://fal.ai/fixture"
            val raw = JSONObject().put("failureReason", JSONObject().put(language, supplied))
            assertEquals(locale.getString(R.string.screen_result_failed), translateJobFailure(locale, RigJob("fixture", "failed", null, raw), R.string.screen_result_failed))
            raw.put("funding", "owner-provider")
            assertEquals(locale.getString(R.string.screen_result_failed), translateJobFailure(locale, RigJob("fixture", "failed", null, raw), R.string.screen_result_failed))
            assertEquals(supplied, translateJobFailure(locale, RigJob("fixture", "failed", null, raw), R.string.screen_result_failed, allowOwnerDetails = true))
            assertEquals(locale.getString(R.string.msg_api_provider_video_limit), translateRigMessage(locale,
                "Dit fragment valt buiten de ingestelde Fal-limiet per video. Kies een korter fragment.", owner = true))
        }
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

    @Test fun dailyAndCreditPreparationRefusalsAreLocalizedAndTheOlderRefusalStillIs() {
        val refusals = mapOf(
            "De daglimiet voor bestandsvoorbereiding is bereikt. Probeer het morgen opnieuw of neem contact op via Hulp." to mapOf(
                "en" to "You’ve reached the daily file preparation limit. Try again tomorrow or contact support through Help.",
                "fr" to "La limite quotidienne de préparation de fichiers est atteinte. Réessayez demain ou contactez le support depuis la rubrique d’aide."),
            "De ruimte voor bestandsvoorbereiding bij je tegoed is opgebruikt. Wachten helpt niet: neem contact op via Hulp." to mapOf(
                "en" to "The file preparation allowance for your credit is used up. Waiting won’t help: contact support through Help.",
                "fr" to "L’espace de préparation de fichiers lié à votre crédit est épuisé. Attendre ne sert à rien : contactez le support depuis la rubrique d’aide."),
            "Je limiet voor bestandsvoorbereiding is bereikt. Probeer later opnieuw of neem contact op via Hulp." to mapOf(
                "en" to "You’ve reached your file preparation limit. Try again later or contact support through Help.",
                "fr" to "Vous avez atteint votre limite de préparation de fichiers. Réessayez plus tard ou contactez le support depuis la rubrique d’aide."))
        for ((source, translated) in refusals) {
            assertEquals(source, translateRigMessage(context("nl"), source))
            for ((language, expected) in translated) assertEquals(expected, translateRigMessage(context(language), source))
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
        data.put("error", "Er is geen videogeneratie gestart.")
        assertEquals(en.getString(fallbackId), translateJobFailure(en, job, fallbackId))
        data.put("error", "Je tegoed is teruggezet.")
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
            translateJobFailure(en, job, fallbackId, allowOwnerDetails = true))
        data.put("message", "unexpected details")
        assertEquals(en.getString(fallbackId), translateJobFailure(en, job, fallbackId))
        data.put("failureCode", "provider_subject_not_detected")
        assertEquals(en.getString(R.string.msg_subject_not_detected), translateJobFailure(en, job, fallbackId))
    }
}
