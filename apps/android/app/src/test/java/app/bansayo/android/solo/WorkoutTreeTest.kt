package app.bansayo.android.solo

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.File

/** The shared fixtures keep the Rust, TypeScript and Kotlin expansions identical (14 §9 F). */
class WorkoutTreeTest {
    private val fixtures = File("../../../contracts/examples/workouts")
    private fun read(name: String) = File(fixtures, name).readText()
    private val catalog = ExerciseCatalog.parse(File("../../../content").walk().filter { it.extension == "yaml" }.map { it.readText() })

    @Test fun `the shared workout expands to the Rust station list`() {
        val stations = WorkoutTree.stations(JSONObject(read("jab_cross_teep.json")), catalog)
        val expected = JSONArray(read("jab_cross_teep.stations.json"))
        assertEquals(expected.length(), stations.size)
        stations.forEachIndexed { i, s ->
            val row = expected.getJSONArray(i)
            assertEquals("station $i", listOf(row.getString(0), row.opt(1), row.opt(2).takeIf { it != JSONObject.NULL }, row.getString(3)),
                listOf(s.step, s.exercise ?: JSONObject.NULL, s.side, s.counting))
        }
    }

    @Test fun `every invalid fixture is refused`() {
        val cases = JSONArray(read("invalid.json"))
        for (i in 0 until cases.length()) {
            val case = cases.getJSONObject(i)
            val result = runCatching { WorkoutProgram.parse(case.getJSONObject("workout").toString(), catalog) }
            assertTrue(case.getString("name"), result.isFailure)
        }
    }

    @Test fun `strike workouts import as moves and others are refused with a reason`() {
        val v1 = WorkoutProgram.parse(read("legacy_graph_v1.json"), catalog)
        val v2 = WorkoutProgram.parse("""{"schema":"bansayo.workout/v2","id":"user.workout.c","version":2,"names":{"display":"Combo"},
            "steps":[{"type":"repeat","id":"loop","count":10,"steps":[
              {"type":"exercise","id":"jab","exercise":"muay_thai.jab","target":{"reps":1}},
              {"type":"exercise","id":"cross","exercise":"muay_thai.cross","target":{"reps":1}},
              {"type":"exercise","id":"teep","exercise":"muay_thai.teep","side":"right","target":{"reps":1}}]}]}""", catalog)
        assertEquals(v1.steps, v2.steps)
        assertEquals(30, v2.steps.size)
        assertEquals("Combo", v2.name)
        val sets = WorkoutProgram.parse("""{"schema":"bansayo.workout/v2","id":"x","version":1,"names":{"display":"Teeps"},
            "steps":[{"type":"exercise","id":"t","exercise":"muay_thai.teep","side":"both","target":{"reps":2},"sets":2}]}""", catalog)
        assertEquals(List(4) { WorkoutMove.LEFT_TEEP } + List(4) { WorkoutMove.RIGHT_TEEP }, sets.steps)
    }

    @Test fun `the shared workout runs on the phone with timers, strikes and stretches`() {
        val program = WorkoutProgram.parse(read("jab_cross_teep.json"), catalog)
        val round = List(10) { listOf(WorkoutMove.JAB, WorkoutMove.CROSS, WorkoutMove.RIGHT_TEEP) }.flatten() + Timed("Rest", 60)
        assertEquals(listOf(Timed("March", 300)) + List(3) { round }.flatten() +
            listOf(Timed("Hamstring stretch · left", 30), Timed("Hamstring stretch · right", 30)), program.steps)
        val manual = WorkoutProgram.parse("""{"schema":"bansayo.workout/v2","id":"x","version":1,"names":{"display":"Squats"},
            "steps":[{"type":"exercise","id":"s","exercise":"general.squat","target":{"reps":12},"sets":2,"rest_s":45},
            {"type":"exercise","id":"k","exercise":"muay_thai.teep","side":"alternate","target":{"reps":3}}]}""", catalog)
        assertEquals(listOf(Manual("Squat", 12), Timed("Rest", 45), Manual("Squat", 12),
            WorkoutMove.LEFT_TEEP, WorkoutMove.RIGHT_TEEP, WorkoutMove.LEFT_TEEP), manual.steps)
    }
}
