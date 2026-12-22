package app.bansayo.android.solo

import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.io.InputStream
import java.io.ByteArrayOutputStream

/** One thing the athlete does next on the phone. */
internal sealed interface WorkoutItem { val label: String }

/** Runs for [seconds]: duration targets and rests. */
internal data class Timed(override val label: String, val seconds: Int) : WorkoutItem

/** Reps the phone cannot see: the athlete taps Next when done. */
internal data class Manual(override val label: String, val reps: Int) : WorkoutItem

/** The phone's strikes and the exercise each is in shared content (docs/architecture/platform/14-workout-model.md §8). */
internal enum class WorkoutMove(val id: String, override val label: String, val exercise: String, val side: String? = null) : WorkoutItem {
    JAB("jab", "Jab", "muay_thai.jab"),
    CROSS("cross", "Cross", "muay_thai.cross"),
    LEFT_TEEP("left_teep", "Left teep", "muay_thai.teep", "left"),
    RIGHT_TEEP("right_teep", "Right teep", "muay_thai.teep", "right"),
}

/** One entry of the flat list a v2 workout runs as; mirrors `bansayo_training::workflow::Station`. */
internal data class Station(
    val step: String,
    /** `null` for a rest. */
    val exercise: String?,
    /** `both` is expanded; `alternate` stays. */
    val side: String?,
    val reps: Int?,
    val seconds: Int?,
    val sets: Int,
    val restS: Int,
    val group: String?,
) {
    /** Without technique definitions the phone counts reps by hand or by its own pose source. */
    val counting get() = if (reps == null) "timed" else "manual"
}

/**
 * The `bansayo.workout/v2` tree rules (14 §5): structure, limits, and exercise ids and sides
 * against the bundled catalog. Technique safety limits stay with the engine.
 */
internal object WorkoutTree {
    const val SCHEMA = "bansayo.workout/v2"
    private const val MAX_STEPS_PER_LEVEL = 100
    private const val MAX_DEPTH = 3
    private const val MAX_REPEATS = 100
    private const val MAX_STATIONS = 1000
    private val ID = Regex("[A-Za-z0-9_-]{1,100}")

    fun stations(workout: JSONObject, catalog: ExerciseCatalog): List<Station> {
        require(workout.opt("schema") == SCHEMA) { "This is not a Bansayo v2 workout." }
        val steps = workout.optJSONArray("steps") ?: error("The workout has no steps.")
        val ids = HashSet<String>()
        check(steps, 1, ids, catalog)
        val out = ArrayList<Station>()
        expand(steps, null, out)
        return out
    }

    private fun int(o: JSONObject, key: String): Int? = (o.opt(key) as? Number)?.toInt()
    private fun range(o: JSONObject, key: String, lo: Int, hi: Int, required: Boolean) {
        val v = int(o, key)
        require(if (v == null) !required && !o.has(key) else v in lo..hi) { "\"$key\" must be $lo–$hi." }
    }

    private fun check(steps: JSONArray, depth: Int, ids: MutableSet<String>, catalog: ExerciseCatalog) {
        require(steps.length() in 1..MAX_STEPS_PER_LEVEL) { "Each level holds 1–$MAX_STEPS_PER_LEVEL steps." }
        for (i in 0 until steps.length()) {
            val s = steps.optJSONObject(i) ?: error("Step ${i + 1} is not an object.")
            val id = s.opt("id") as? String
            require(id != null && ID.matches(id)) { "Step ids are 1–100 letters, digits, _ or -." }
            require(ids.add(id)) { "Step id \"$id\" is used twice." }
            when (s.opt("type")) {
                "rest" -> range(s, "duration_s", 1, 600, true)
                "exercise" -> {
                    val sides = catalog.sides(s.opt("exercise") as? String ?: "") ?: error("Step \"$id\" names an unknown exercise.")
                    val target = s.optJSONObject("target") ?: error("Step \"$id\" needs a target.")
                    if (target.has("reps")) range(target, "reps", 1, 1000, true) else {
                        range(target, "duration_s", 1, 3600, true)
                        require(!s.has("time_cap_s")) { "A time cap applies to reps targets only." }
                    }
                    range(s, "sets", 1, 20, false)
                    range(s, "rest_s", 0, 600, false)
                    range(s, "time_cap_s", 1, 3600, false)
                    val ok = when (val side = s.opt("side")) {
                        null -> true
                        "left", "right" -> side in sides
                        "alternate", "both" -> "left" in sides && "right" in sides
                        else -> false
                    }
                    require(ok) { "Step \"$id\" uses a side its exercise does not allow." }
                }
                "repeat", "group" -> {
                    if (s.opt("type") == "repeat") range(s, "count", 1, MAX_REPEATS, true)
                    else require((s.opt("title") as? String)?.isNotBlank() == true) { "Give group \"$id\" a title." }
                    require(depth + 1 <= MAX_DEPTH) { "Nest repeats and groups at most $MAX_DEPTH levels." }
                    check(s.optJSONArray("steps") ?: error("Step \"$id\" has no steps."), depth + 1, ids, catalog)
                }
                else -> error("Step \"$id\" has an unknown type.")
            }
        }
    }

    private fun expand(steps: JSONArray, group: String?, out: MutableList<Station>) {
        fun push(s: Station) {
            require(out.size < MAX_STATIONS) { "Use at most $MAX_STATIONS stations after expansion." }
            out.add(s)
        }
        for (i in 0 until steps.length()) {
            val s = steps.getJSONObject(i)
            val id = s.getString("id")
            when (s.getString("type")) {
                "rest" -> push(Station(id, null, null, null, s.getInt("duration_s"), 1, 0, group))
                "exercise" -> {
                    val target = s.getJSONObject("target")
                    val side = s.opt("side") as? String
                    for (one in if (side == "both") listOf("left", "right") else listOf(side)) {
                        push(Station(id, s.getString("exercise"), one, int(target, "reps"), int(target, "duration_s"),
                            int(s, "sets") ?: 1, int(s, "rest_s") ?: 0, group))
                    }
                }
                "repeat" -> repeat(s.getInt("count")) { expand(s.getJSONArray("steps"), group, out) }
                "group" -> expand(s.getJSONArray("steps"), s.getString("title"), out)
            }
        }
    }
}

internal data class WorkoutProgram(val name: String, val steps: List<WorkoutItem>) {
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

        fun parse(text: String, catalog: ExerciseCatalog): WorkoutProgram {
            val tokens = JSONTokener(text)
            val json = tokens.nextValue() as? JSONObject
            require(json != null && tokens.nextClean() == '\u0000') { "Choose a Bansayo workout exported from the desktop editor." }
            if (json.opt("schema") == WorkoutTree.SCHEMA) return fromStations(json, catalog)
            require(json.opt("kind") == "bansayo.workout" && json.opt("version") == 1) {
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

        /**
         * A `bansayo.workout/v2` file: pose-countable strikes become one move per rep, durations and
         * rests run on a timer, other reps are counted by hand (doc 14 §7).
         */
        private fun fromStations(json: JSONObject, catalog: ExerciseCatalog): WorkoutProgram {
            val name = json.optJSONObject("names")?.opt("display").let { it as? String }?.trim().orEmpty()
            require(name.length in 1..80) { "The workout needs a name of up to 80 characters." }
            val items = ArrayList<WorkoutItem>()
            for (s in WorkoutTree.stations(json, catalog)) {
                val label = s.exercise?.let { e -> (catalog.name(e) ?: e) + (s.side?.let { " · $it" } ?: "") } ?: "Rest"
                repeat(s.sets) { set ->
                    if (set > 0 && s.restS > 0) items += Timed("Rest", s.restS)
                    if (s.reps == null) items += Timed(label, s.seconds ?: 0) else {
                        val moves = List(s.reps) { rep ->
                            val side = if (s.side == "alternate") (if (rep % 2 == 0) "left" else "right") else s.side
                            WorkoutMove.entries.firstOrNull { it.exercise == s.exercise && it.side == side }
                        }
                        if (moves.all { it != null }) items += moves.filterNotNull() else items += Manual(label, s.reps)
                    }
                    require(items.size <= MAX_STEPS) { "The workout must contain 1–$MAX_STEPS items on the phone." }
                }
            }
            return WorkoutProgram(name, items)
        }
    }
}

internal class WorkoutRun(val program: WorkoutProgram) {
    var completed = 0
        private set
    val expected get() = program.steps.getOrNull(completed)

    private var timedSince: Long? = null

    /** Next tap: finishes hand-counted and timed items, and skips a strike the camera missed. */
    fun next(): Boolean {
        if (expected == null) return false
        completed++
        timedSince = null
        return true
    }

    /** Seconds left of the current timed item; its clock starts on the first call. */
    fun remaining(nowMs: Long): Int? {
        val timed = expected as? Timed ?: return null
        val since = timedSince ?: nowMs.also { timedSince = it }
        return maxOf(0, timed.seconds - ((nowMs - since) / 1000).toInt())
    }

    /** Detections in one frame have no established order, so advance at most one step. */
    fun accept(stance: Stance, hands: List<Hand>, leg: Leg?): Boolean {
        val matches = when (expected) {
            WorkoutMove.JAB -> stance.jab in hands
            WorkoutMove.CROSS -> hands.any { it != stance.jab }
            WorkoutMove.LEFT_TEEP -> leg == Leg.LEFT
            WorkoutMove.RIGHT_TEEP -> leg == Leg.RIGHT
            else -> false
        }
        if (matches) completed++
        return matches
    }
}
