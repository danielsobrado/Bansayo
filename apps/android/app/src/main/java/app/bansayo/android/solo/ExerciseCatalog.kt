package app.bansayo.android.solo

import android.content.res.AssetManager
import org.yaml.snakeyaml.LoaderOptions
import org.yaml.snakeyaml.Yaml
import org.yaml.snakeyaml.constructor.SafeConstructor

/** Names and allowed sides of the shared exercises and techniques, bundled from `content/`. */
internal class ExerciseCatalog(private val entries: Map<String, Pair<String, List<String>>>) {
    fun name(id: String) = entries[id]?.first
    fun sides(id: String) = entries[id]?.second

    companion object {
        private val SCHEMAS = setOf("bansayo.exercise/v1", "bansayo.technique/v1")

        fun parse(texts: Sequence<String>): ExerciseCatalog {
            val yaml = Yaml(SafeConstructor(LoaderOptions()))
            return ExerciseCatalog(texts.map { yaml.load<Map<String, Any?>>(it) }.filter { it["schema"] in SCHEMAS }.associate { doc ->
                val id = doc["id"] as String
                id to (((doc["names"] as? Map<*, *>)?.get("display") as? String ?: id) to (doc["sides"] as? List<*>).orEmpty().map { it.toString() })
            })
        }

        fun load(assets: AssetManager) = parse(sequenceOf("exercises", "techniques").flatMap { yamlFiles(assets, it) }
            .map { path -> assets.open(path).use { it.reader().readText() } })

        private fun yamlFiles(assets: AssetManager, dir: String): Sequence<String> = assets.list(dir).orEmpty().asSequence().flatMap { name ->
            if (name.endsWith(".yaml")) sequenceOf("$dir/$name") else yamlFiles(assets, "$dir/$name")
        }
    }
}
