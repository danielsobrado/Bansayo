package app.bansayo.android.solo

import org.junit.Assert.*
import org.junit.Test

class WorkoutRunTest {
    @Test fun `ten combinations advance in order and ignore other detections`() {
        val combo = listOf(WorkoutMove.JAB, WorkoutMove.CROSS, WorkoutMove.RIGHT_TEEP)
        val run = WorkoutRun(WorkoutProgram("Combo", List(10) { combo }.flatten()))
        val stance = Stance.SOUTHPAW
        repeat(10) { round ->
            assertEquals(WorkoutMove.JAB, run.expected)
            assertFalse(run.accept(stance, listOf(Hand.LEFT), Leg.RIGHT))
            assertTrue(run.accept(stance, listOf(Hand.RIGHT, Hand.LEFT), null))
            assertEquals(WorkoutMove.CROSS, run.expected)
            assertTrue(run.accept(stance, listOf(Hand.LEFT), Leg.RIGHT))
            assertEquals(WorkoutMove.RIGHT_TEEP, run.expected)
            assertFalse(run.accept(stance, emptyList(), Leg.LEFT))
            assertTrue(run.accept(stance, emptyList(), Leg.RIGHT))
            assertEquals((round + 1) * 3, run.completed)
        }
        assertNull(run.expected)
        assertFalse(run.accept(stance, listOf(Hand.RIGHT), Leg.RIGHT))
    }
}
