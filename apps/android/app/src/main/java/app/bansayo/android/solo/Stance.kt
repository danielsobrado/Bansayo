package app.bansayo.android.solo

import android.content.Context

/** Fighting stance: the lead hand throws the jab, the rear hand the cross. */
enum class Stance(val id: String, val label: String, val jab: Hand) {
    ORTHODOX("orthodox", "Orthodox (left lead)", Hand.LEFT),
    SOUTHPAW("southpaw", "Southpaw (right lead)", Hand.RIGHT);

    fun punchName(hand: Hand) = if (hand == jab) "jab" else "cross"

    companion object {
        private const val KEY = "stance"
        private fun prefs(context: Context) = context.getSharedPreferences("solo", Context.MODE_PRIVATE)
        fun load(context: Context) = prefs(context).getString(KEY, null).let { id -> values().firstOrNull { it.id == id } ?: ORTHODOX }
        fun save(context: Context, stance: Stance) = prefs(context).edit().putString(KEY, stance.id).apply()
    }
}
