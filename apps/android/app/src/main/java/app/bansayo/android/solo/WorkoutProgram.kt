package app.bansayo.android.solo

import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.io.InputStream
import java.io.ByteArrayOutputStream

internal enum class WorkoutMove(val id: String, val label: String) {
    JAB("jab", "Jab"),
    CROSS("cross", "Cross"),
    LEFT_TEEP("left_teep", "Left teep"),
    RIGHT_TEEP("right_teep", "Right teep"),
}

internal data class WorkoutProgram(val name: String, val steps: List<WorkoutMove>) {
    companion object {
        private const val MAX_FILE_BYTES = 128 * 1024
        private const val MAX_STEPS = 1000

        fun readFile(input: InputStream): String {
            val output = ByteArrayOutputStream()
            val buffer = ByteArray(4096)
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                require(output.size() + count <= MAX_FILE_BYTES) { "Workout files must be 128 KB or smaller." }
                output.write(buffer, 0, count)
            }
            return output.toString(Charsets.UTF_8.name())
        }

        fun parse(text: String): WorkoutProgram {
            val tokens = JSONTokener(text)
            val json = tokens.nextValue() as? JSONObject
            require(json != null && tokens.nextClean() == '\u0000' && json.opt("kind") == "bansayo.workout" && json.opt("version") == 1) {
                "Choose a Bansayo workout exported from the desktop editor."
            }
            val name = (json.opt("name") as? String)?.trim().orEmpty()
            require(name.length in 1..80) { "The workout needs a name of up to 80 characters." }
            val steps = json.optJSONArray("steps") ?: error("The workout has no movement list.")
            require(steps.length() in 1..MAX_STEPS) { "The workout must contain 1–$MAX_STEPS movements." }
            return WorkoutProgram(name, List(steps.length()) { index ->
                val id = steps.opt(index)
                WorkoutMove.entries.firstOrNull { it.id == id } ?: error("Unsupported movement at step ${index + 1}.")
            })
        }
    }

    fun savedJson(): String = JSONObject()
        .put("kind", "bansayo.workout")
        .put("version", 1)
        .put("name", name)
        .put("steps", JSONArray(steps.map { it.id }))
        .toString()
}

internal class WorkoutRun(val program: WorkoutProgram) {
    var completed = 0
        private set
    val expected get() = program.steps.getOrNull(completed)

    /** Detections in one frame have no established order, so advance at most one step. */
    fun accept(stance: Stance, hands: List<Hand>, leg: Leg?): Boolean {
        val matches = when (expected) {
            WorkoutMove.JAB -> stance.jab in hands
            WorkoutMove.CROSS -> hands.any { it != stance.jab }
            WorkoutMove.LEFT_TEEP -> leg == Leg.LEFT
            WorkoutMove.RIGHT_TEEP -> leg == Leg.RIGHT
            null -> false
        }
        if (matches) completed++
        return matches
    }
}
