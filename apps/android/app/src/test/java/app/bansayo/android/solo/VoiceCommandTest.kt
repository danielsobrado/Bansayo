package app.bansayo.android.solo

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class VoiceCommandTest {
    @Test
    fun matchesCommandsAsWords() {
        assertEquals(Voice.START, heardCommand("start"))
        assertEquals(Voice.START, heardCommand("ok Start now"))
        assertEquals(Voice.STOP, heardCommand("Stop"))
        assertEquals(Voice.STOP, heardCommand("start no stop"))
        assertEquals(Voice.NEXT, heardCommand("Next"))
        assertEquals(Voice.NEXT, heardCommand("ok done"))
    }

    @Test
    fun ignoresOtherWords() {
        assertNull(heardCommand("restart"))
        assertNull(heardCommand("started"))
        assertNull(heardCommand("stopwatch"))
        assertNull(heardCommand("nextdoor"))
        assertNull(heardCommand(""))
    }
}
