package sh.paseo.terminal

import android.graphics.Paint
import android.graphics.Typeface
import com.facebook.react.common.assets.ReactFontManager // OTTO(terminal-fonts)
import kotlin.math.max
import kotlin.math.roundToInt

private const val MEASURE_TEXT = "mmmmmmmmmm"

/**
 * The terminal font at one pixel size: a paint per face (regular, bold, italic, bold italic) and
 * the cell those faces are laid out on. Cells are whole device pixels so every column origin is
 * exact. Platform fallback fonts cover characters the family lacks.
 */
internal class TerminalFont(val family: String, val sizePx: Float, val density: Float) {
  private val faces: Array<Paint> = Array(4) { face ->
    Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG).apply {
      typeface = Typeface.create(family, typefaceStyle(face))
      textSize = sizePx
    }
  }

  // OTTO(terminal-fonts): expo-font registers this face before mounting the terminal.
  // It shapes private-use cells only. The user's regular face still defines every grid metric.
  private val symbols by lazy(LazyThreadSafetyMode.NONE) {
    Paint(faces[0]).apply {
      typeface = ReactFontManager.getInstance().getTypeface("OttoNerdSymbols", Typeface.NORMAL, null)
    }
  }

  val cellWidthPx: Int
  val cellHeightPx: Int
  val baselinePx: Int
  val underlineOffsetPx: Float
  val underlineThicknessPx: Float
  val strikeOffsetPx: Float
  val strikeThicknessPx: Float

  init {
    val regular = faces[0]
    cellWidthPx = max(1, (regular.measureText(MEASURE_TEXT) / MEASURE_TEXT.length).roundToInt())
    val metrics = regular.fontMetricsInt
    cellHeightPx = max(1, metrics.descent - metrics.ascent)
    baselinePx = -metrics.ascent
    underlineOffsetPx = regular.underlinePosition
    underlineThicknessPx = max(1f, regular.underlineThickness)
    strikeOffsetPx = regular.strikeThruPosition
    strikeThicknessPx = max(1f, regular.strikeThruThickness)
  }

  /** Paint for a style's face; callers only change its color. */
  fun paint(flags: Int): Paint = if (flags and SYMBOL != 0) symbols else faces[face(flags)]

  fun sameAs(family: String, sizePx: Float, density: Float): Boolean =
    this.family == family && this.sizePx == sizePx && this.density == density

  companion object {
    // OTTO(terminal-fonts): renderer-local flag only, never serialized to the PTY or JS.
    private const val SYMBOL = 1 shl 8

    fun cellFlags(flags: Int, text: String): Int =
      if (text.isNotEmpty() && Character.getType(text.codePointAt(0)) == Character.PRIVATE_USE.toInt())
        flags or SYMBOL
      else flags

    fun face(flags: Int): Int =
      if (flags and SYMBOL != 0) 4 else
      (if (flags and TerminalStyleFlags.BOLD != 0) 1 else 0) +
        (if (flags and TerminalStyleFlags.ITALIC != 0) 2 else 0)

    private fun typefaceStyle(face: Int): Int = when (face) {
      1 -> Typeface.BOLD
      2 -> Typeface.ITALIC
      3 -> Typeface.BOLD_ITALIC
      else -> Typeface.NORMAL
    }
  }
}
