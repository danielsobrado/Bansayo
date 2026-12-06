package app.bansayo.android

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Outline
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.LayerDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Build
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.view.WindowInsets
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge

/**
 * The app's design system and small builders for programmatic layouts (no layout XML).
 * Look: soft light-blue backdrop with white rounded cards and one bright blue accent.
 * Blue is the AI / tracking color, rose marks strikes and attention, amber marks joints and grades.
 */
object Palette {
    val BG = Color.rgb(234, 242, 252)
    val BG_DEEP = Color.rgb(214, 230, 248)
    val SURFACE = Color.WHITE
    val SURFACE_HI = Color.rgb(242, 246, 252)
    val STROKE = Color.rgb(226, 234, 245)
    val ACCENT = Color.rgb(47, 123, 246)
    val ACCENT_DEEP = Color.rgb(24, 92, 224)
    val STRIKE = Color.rgb(232, 64, 104)
    val GOLD = Color.rgb(214, 138, 0)
    val OK = Color.rgb(22, 163, 102)
    val TEXT = Color.rgb(26, 36, 52)
    val MUTED = Color.rgb(122, 134, 154)

    fun alpha(color: Int, a: Int) = Color.argb(a, Color.red(color), Color.green(color), Color.blue(color))
}

object Fonts {
    val display: Typeface = Typeface.create("sans-serif", Typeface.BOLD)
    val medium: Typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
    val mono: Typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
}

fun Context.dp(v: Int) = (v * resources.displayMetrics.density).toInt()

fun Context.rounded(fill: Int, radius: Int = 16, stroke: Int? = null) = GradientDrawable().apply {
    setColor(fill)
    cornerRadius = dp(radius).toFloat()
    stroke?.let { setStroke(dp(1), it) }
}

/** Soft blue-tinted drop shadow, the reference's floating-card depth. */
fun View.lift(dp: Int = 6) = apply {
    elevation = context.dp(dp).toFloat()
    if (Build.VERSION.SDK_INT >= 28) {
        outlineSpotShadowColor = Palette.alpha(Palette.ACCENT_DEEP, 90)
        outlineAmbientShadowColor = Palette.alpha(Palette.ACCENT_DEEP, 40)
    }
}

private fun Context.pressable(shape: Drawable, ripple: Int = Palette.alpha(Palette.ACCENT, 60)) =
    RippleDrawable(ColorStateList.valueOf(ripple), shape, null)

private fun ViewGroup.MarginLayoutParams.gap(c: Context, top: Int) = apply { topMargin = c.dp(top) }

/** Vertical stack; children get breathing room between them. */
fun Context.column(vararg children: View, padding: Int = 16, gap: Int = 8): LinearLayout =
    LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(padding), dp(padding), dp(padding), dp(padding))
        children.forEachIndexed { i, v -> add(v, if (i == 0) 0 else gap) }
    }

/** Adds [v] full-width (unless it already has a size) with [gap] dp above it. */
fun LinearLayout.add(v: View, gap: Int = 8) = addView(
    v,
    LinearLayout.LayoutParams(
        v.layoutParams?.width ?: ViewGroup.LayoutParams.MATCH_PARENT,
        v.layoutParams?.height ?: ViewGroup.LayoutParams.WRAP_CONTENT,
    ).gap(context, gap),
)

/** Equal-width horizontal row. */
fun Context.row(vararg children: View, gap: Int = 8): LinearLayout = LinearLayout(this).apply {
    orientation = LinearLayout.HORIZONTAL
    children.forEachIndexed { i, v ->
        addView(v, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
            if (i > 0) marginStart = dp(gap)
        })
    }
}

fun Context.scroll(content: View): ScrollView = ScrollView(this).apply {
    isFillViewport = true
    isVerticalScrollBarEnabled = false
    addView(content)
}

/** Section title: plain bold sentence case. */
fun Context.heading(text: String) = TextView(this).apply {
    this.text = text
    textSize = 16f
    typeface = Fonts.display
    setTextColor(Palette.TEXT)
    setPadding(dp(4), dp(8), 0, 0)
}

/** Small caption above a value or block. */
fun Context.eyebrow(text: String, color: Int = Palette.ACCENT) = TextView(this).apply {
    this.text = text
    textSize = 12f
    letterSpacing = 0.02f
    typeface = Fonts.medium
    setTextColor(color)
}

fun Context.label(text: String = "") = TextView(this).apply {
    this.text = text
    textSize = 14f
    setLineSpacing(0f, 1.2f)
    setTextColor(Palette.MUTED)
    setTextIsSelectable(true)
}

fun Context.title(text: String, size: Float = 20f) = TextView(this).apply {
    this.text = text
    textSize = size
    typeface = Fonts.display
    setTextColor(Palette.TEXT)
}

/** Secondary action: soft tinted pill. */
fun Context.button(text: String, onClick: () -> Unit) = Button(this).apply {
    this.text = text
    isAllCaps = false
    textSize = 15f
    typeface = Fonts.medium
    setTextColor(Palette.TEXT)
    stateListAnimator = null
    minHeight = dp(48)
    setPadding(dp(14), dp(8), dp(14), dp(8))
    background = pressable(rounded(Palette.SURFACE_HI, 18, Palette.STROKE))
    setOnClickListener { onClick() }
}

/** The one main action of a screen or card: bright blue gradient pill. */
fun Context.primaryButton(text: String, onClick: () -> Unit) = button(text, onClick).apply {
    setTextColor(Color.WHITE)
    typeface = Fonts.display
    background = pressable(
        GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(Palette.ACCENT, Palette.ACCENT_DEEP))
            .apply { cornerRadius = dp(18).toFloat() },
        Color.argb(80, 255, 255, 255),
    )
    lift(4)
}

/** Destructive or "stop" action. */
fun Context.dangerButton(text: String, onClick: () -> Unit) = button(text, onClick).apply {
    setTextColor(Palette.STRIKE)
    background = pressable(rounded(Palette.alpha(Palette.STRIKE, 20), 18, Palette.alpha(Palette.STRIKE, 90)))
}

fun Context.field(hint: String, value: String = "", number: Boolean = false) = EditText(this).apply {
    this.hint = hint
    setText(value)
    isSingleLine = true
    textSize = 15f
    setTextColor(Palette.TEXT)
    setHintTextColor(Palette.alpha(Palette.MUTED, 150))
    minHeight = dp(48)
    setPadding(dp(14), dp(10), dp(14), dp(10))
    background = rounded(Palette.SURFACE_HI, 16, Palette.STROKE)
    inputType = if (number) InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
    else InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
}

/** A labelled input: caption above the field. */
fun Context.labelled(caption: String, input: View) = column(eyebrow(caption, Palette.MUTED), input, padding = 0, gap = 6)

fun Context.spinner(items: List<String>) = Spinner(this).apply {
    minimumHeight = dp(48)
    background = LayerDrawable(arrayOf(rounded(Palette.SURFACE_HI, 14, Palette.STROKE), icon(R.drawable.ic_expand, Palette.ACCENT))).apply {
        setLayerSize(1, dp(22), dp(22))
        setLayerGravity(1, Gravity.END or Gravity.CENTER_VERTICAL)
        setLayerInsetEnd(1, dp(14))
    }
    setPadding(dp(6), 0, dp(40), 0)
    setPopupBackgroundDrawable(rounded(Palette.SURFACE_HI, 14, Palette.STROKE))
    setItems(items)
}

fun Spinner.setItems(items: List<String>) {
    adapter = ArrayAdapter(context, android.R.layout.simple_spinner_dropdown_item, items)
}

fun Spinner.selected(): String? = selectedItem as? String

fun Context.icon(res: Int, tint: Int): Drawable = getDrawable(res)!!.mutate().apply { setTint(tint) }

fun Context.iconView(res: Int, tint: Int, size: Int = 24) = ImageView(this).apply {
    setImageDrawable(icon(res, tint))
    layoutParams = LinearLayout.LayoutParams(dp(size), dp(size))
}

/** A floating white panel. */
fun Context.card(vararg children: View, padding: Int = 14, gap: Int = 10): LinearLayout =
    column(*children, padding = padding, gap = gap).apply {
        background = rounded(Palette.SURFACE, 24)
        lift()
    }

/** Small status chip with a dot. */
fun Context.pill(text: String, color: Int) = TextView(this).apply {
    setPill(text, color)
    textSize = 12f
    typeface = Fonts.medium
    letterSpacing = 0.06f
    gravity = Gravity.CENTER_VERTICAL
    setPadding(dp(10), dp(5), dp(12), dp(5))
}

fun TextView.setPill(text: String, color: Int) {
    this.text = "●  $text"
    setTextColor(color)
    background = context.rounded(Palette.alpha(color, 30), 50, Palette.alpha(color, 110))
}

/** Clips a view to rounded corners (camera previews, skeleton view). */
fun View.roundCorners(radiusPx: Float) {
    outlineProvider = object : ViewOutlineProvider() {
        override fun getOutline(view: View, outline: Outline) = outline.setRoundRect(0, 0, view.width, view.height, radiusPx)
    }
    clipToOutline = true
}

fun Context.openSettings() = startActivity(Intent(this, SettingsActivity::class.java))

/**
 * A message banner. Connectivity problems get an "Open settings" link, so every screen points to
 * the one place where the connection is configured.
 */
class Notice(context: Context) : LinearLayout(context) {
    private val message = context.label().apply { setTextColor(Palette.TEXT) }
    private val link = TextView(context).apply {
        text = "Open connection settings  →"
        textSize = 14f
        typeface = Fonts.medium
        setTextColor(Palette.ACCENT)
        setPadding(0, context.dp(8), 0, 0)
        setOnClickListener { context.openSettings() }
    }

    init {
        orientation = VERTICAL
        setPadding(context.dp(16), context.dp(14), context.dp(16), context.dp(14))
        addView(message)
        addView(link)
        visibility = GONE
    }

    /** Shows [text]; a null or empty text hides the banner. */
    fun show(text: String?, settings: Boolean = Engine.isConnectivity(text), tone: Int = if (settings) Palette.STRIKE else Palette.ACCENT) {
        visibility = if (text.isNullOrEmpty()) GONE else VISIBLE
        message.text = text
        link.visibility = if (settings) VISIBLE else GONE
        background = LayerDrawable(arrayOf(context.rounded(Palette.alpha(tone, 26), 16, Palette.alpha(tone, 90)), context.rounded(tone, 2))).apply {
            setLayerWidth(1, context.dp(3))
            setLayerGravity(1, Gravity.START or Gravity.FILL_VERTICAL)
            setLayerInset(1, context.dp(1), context.dp(12), 0, context.dp(12))
        }
    }
}

/** Top-level destinations, shown as icon tabs on the browsing screens. */
enum class Tab(val icon: Int, val label: String, val target: Class<out Activity>) {
    HOME(R.drawable.ic_home, "Home", MainActivity::class.java),
    SOLO(R.drawable.ic_train, "Solo", SoloTrainingActivity::class.java),
    LIVE(R.drawable.ic_viewer, "Live", ViewerActivity::class.java),
    HISTORY(R.drawable.ic_history, "History", TrainingHistoryActivity::class.java),
    SETTINGS(R.drawable.ic_settings, "Settings", SettingsActivity::class.java),
}

/** Floating icon tab bar; the current tab's icon sits in a blue pill. Solo and Live open full-screen. */
fun Activity.tabBar(current: Tab) = LinearLayout(this).apply {
    setPadding(dp(6), dp(6), dp(6), dp(6))
    background = rounded(Palette.SURFACE, 28)
    lift(8)
    Tab.values().forEach { tab ->
        val on = tab == current
        addView(column(
            FrameLayout(context).apply {
                if (on) background = GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(Palette.ACCENT, Palette.ACCENT_DEEP))
                    .apply { cornerRadius = dp(16).toFloat() }
                addView(iconView(tab.icon, if (on) Color.WHITE else Palette.MUTED, 22), FrameLayout.LayoutParams(dp(22), dp(22), Gravity.CENTER))
                layoutParams = LinearLayout.LayoutParams(dp(52), dp(30))
            },
            TextView(context).apply {
                text = tab.label
                gravity = Gravity.CENTER
                textSize = 11f
                typeface = if (on) Fonts.display else Fonts.medium
                setTextColor(if (on) Palette.ACCENT else Palette.MUTED)
            },
            padding = 0, gap = 2,
        ).apply {
            gravity = Gravity.CENTER
            minimumHeight = dp(52)
            contentDescription = tab.label
            if (on) isSelected = true
            background = pressable(rounded(Color.TRANSPARENT, 20))
            setOnClickListener {
                if (!on) startActivity(Intent(context, tab.target).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT))
            }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
    }
}

/**
 * Sets the screen: dark edge-to-edge window, a top bar (back + title + optional settings) and
 * [content] padded clear of the system bars and keyboard.
 */
fun ComponentActivity.screen(content: View, title: String? = null, settingsAction: Boolean = true, tab: Tab? = null) {
    enableEdgeToEdge(
        SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
        SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
    )
    // light() alone keeps white icons when the phone is in dark mode; the backdrop is always light.
    androidx.core.view.WindowCompat.getInsetsController(window, window.decorView).apply {
        isAppearanceLightStatusBars = true
        isAppearanceLightNavigationBars = true
    }
    val root = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(Palette.BG, Palette.BG_DEEP))
        if (title != null) addView(topBar(title, settingsAction && tab == null, back = tab == null))
        addView(content, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        if (tab != null) addView(tabBar(tab), LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            setMargins(dp(12), dp(4), dp(12), dp(8))
        })
        setOnApplyWindowInsetsListener { v, insets ->
            if (Build.VERSION.SDK_INT >= 30) {
                val b = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.ime() or WindowInsets.Type.displayCutout())
                v.setPadding(b.left, b.top, b.right, b.bottom)
            } else {
                @Suppress("DEPRECATION")
                v.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop, insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
            }
            insets
        }
    }
    setContentView(root)
}

private fun Activity.topBar(text: String, settingsAction: Boolean, back: Boolean = true) = LinearLayout(this).apply {
    orientation = LinearLayout.HORIZONTAL
    gravity = Gravity.CENTER_VERTICAL
    minimumHeight = dp(56)
    setPadding(dp(8), dp(2), dp(8), dp(2))
    if (back) addView(iconButton(R.drawable.ic_back, "Back") { finish() })
    addView(title(text, 20f).apply { gravity = if (back) Gravity.CENTER else Gravity.START; if (!back) setPadding(dp(8), 0, 0, 0) }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
    if (settingsAction) addView(iconButton(R.drawable.ic_settings, "Connection settings") { openSettings() })
}

fun Context.iconButton(res: Int, description: String, onClick: () -> Unit) = ImageButton(this).apply {
    setImageDrawable(icon(res, Palette.TEXT))
    contentDescription = description
    background = pressable(rounded(Palette.SURFACE, 24))
    layoutParams = LinearLayout.LayoutParams(dp(44), dp(44)).apply { setMargins(dp(4), dp(4), dp(4), dp(4)) }
    lift(3)
    setOnClickListener { onClick() }
}

/** The saved connection, or opens Settings and closes this screen when there is none yet. */
fun Activity.requireConnection(): Connection? = Connection.load(this) ?: run {
    openSettings()
    finish()
    null
}

/** A spacer-free frame that fills with [child] (for weighted areas). */
fun Context.frame(child: View) = FrameLayout(this).apply { addView(child) }
