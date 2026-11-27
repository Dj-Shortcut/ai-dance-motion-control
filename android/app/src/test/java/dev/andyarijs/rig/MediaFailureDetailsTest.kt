package dev.andyarijs.rig

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class MediaFailureDetailsTest {
    private val allowed = setOf("containerstructuur", "begin van tijdspoor", "duur")

    @Test fun supportsChecksAndFrameTimingFromTheWorker() {
        val details = parseMediaDetails(" Controlepunten: duur, begin van tijdspoor. Beeldtijd: 2,958333333333 s; videoheader: 3 s; 71 beelden.", allowed, true)
        assertEquals(MediaDetails(listOf("duur", "begin van tijdspoor"), MediaTiming(2.958333333333, 3.0, 71)), details)
        assertEquals(MediaDetails(listOf("containerstructuur"), null), parseMediaDetails(" Controlepunten: containerstructuur.", allowed, false))
        assertEquals(MediaDetails(emptyList(), MediaTiming(2.99, 3.0, 72)),
            parseMediaDetails(" Beeldtijd: 2,99 s; videoheader: 3 s; 72 beelden.", allowed, true))
    }

    @Test fun rejectsUnrecognizedTruncatedAndDuplicateLabels() {
        for (input in listOf(" Controlepunten: duur, onbekend.", " Controlepunten: duur, duur.",
            " Controlepunten: duur, ", " Controlepunten: duur. https://example.invalid",
            " Controlepunten: duur, Test.account@example.invalid.")) {
            assertNull(parseMediaDetails(input, allowed, true))
        }
    }

    @Test fun rejectsUnverifiedOrImplausibleTiming() {
        val plausible = " Beeldtijd: 2,95 s; videoheader: 3 s; 30 beelden."
        assertNull(parseMediaDetails(plausible, allowed, false))
        for (input in listOf(plausible.replace("2,95","2,3"), plausible.replace("2,95","3,05"),
            plausible.replace("30 beelden", "1201 beelden"), plausible.replace("2,95", "0"),
            plausible.replace("2,95", "12,1234567890123"))) {
            assertNull(parseMediaDetails(input, allowed, true))
        }
    }
}
