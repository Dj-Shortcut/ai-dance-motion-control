package dev.andyarijs.rig

import android.provider.Settings
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.Easing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first

// Same colours and letter shape as res/values/colors.xml and drawable/ic_rig_mark.xml.
private val IntroBackground = Color(0xFF111416)
private val IntroForeground = Color(0xFFEEF5F1)
private val IntroAccent = Color(0xFF85E0BB)
private const val LETTER = "M16,14h17c9,0 14,4 14,12c0,6 -3,10 -9,12l11,12H38L24,34v16h-8V14zM24,22v9h9c4,0 6,-1 6,-5s-2,-4 -6,-4h-9z"

// Timeline in milliseconds. Everything is drawn on the 64-unit grid of the logo.
private const val DANCE_MS = 1600f      // two beats of 800 ms
private const val FIGURE_MS = 1900f     // the dancer fades out at the end of this
private const val DOT_START = 1600f     // the head drops and becomes the dot
private const val DOT_MS = 600f
private const val LETTER_START = 1700f
private const val LETTER_MS = 350f
private const val VEIL_START = 2700f
private const val VEIL_MS = 260f
private const val INTRO_MS = VEIL_START + VEIL_MS
private val EaseInOut = CubicBezierEasing(0.42f, 0f, 0.58f, 1f)
private val EaseOut = CubicBezierEasing(0f, 0f, 0.58f, 1f)

/**
 * Opening animation, shown once per cold start on top of the app: a dancer
 * moves for two beats, the head drops into place as the dot of the logo and
 * the R appears. The app itself starts underneath at the same time, so this
 * never delays loading. A tap or a server-verified session skips it.
 * With system animations switched off it is not shown at all.
 */
@Composable
fun RigIntro(appState: StateFlow<RigScreenState>, content: @Composable () -> Unit) {
    val context = LocalContext.current
    val motionAllowed = remember {
        Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) > 0f
    }
    var done by rememberSaveable { mutableStateOf(!motionAllowed) }
    if (!done) LaunchedEffect(appState) {
        // Stop observing as soon as the intro ends. Signing out must not replay it.
        appState.first { it.session != null }
        done = true
    }
    Box(Modifier.fillMaxSize()) {
        // While the animation covers the app, taps do not reach it, so screen
        // readers should not announce its controls either.
        Box(if (done) Modifier.fillMaxSize() else Modifier.fillMaxSize().clearAndSetSemantics { }) {
            content()
        }
        if (!done) RigIntroOverlay(onDone = { done = true })
    }
}

/** Value at [ms] on a keyframe track of (fraction, value) stops, eased within each segment. */
private fun keyed(ms: Float, start: Float, duration: Float, easing: Easing, vararg stops: Pair<Float, Float>): Float {
    val p = ((ms - start) / duration).coerceIn(0f, 1f)
    for (i in 0 until stops.size - 1) {
        val a = stops[i].first
        val b = stops[i + 1].first
        if (p <= b) {
            val local = if (b > a) ((p - a) / (b - a)).coerceIn(0f, 1f) else 1f
            return stops[i].second + (stops[i + 1].second - stops[i].second) * easing.transform(local)
        }
    }
    return stops.last().second
}

/** One joint angle over the two-beat dance: rest, first pose, between, second pose, rest. */
private fun pose(ms: Float, rest: Float, first: Float, between: Float, second: Float): Float =
    keyed(ms, 0f, DANCE_MS, EaseInOut, 0f to rest, 0.25f to first, 0.5f to between, 0.75f to second, 1f to rest)

private fun DrawScope.limb(x: Float, top: Float, joint: Float, end: Float, upper: Float, lower: Float, width: Float) {
    rotate(upper, Offset(x, top)) {
        drawLine(IntroForeground, Offset(x, top), Offset(x, joint), width, StrokeCap.Round)
        rotate(lower, Offset(x, joint)) {
            drawLine(IntroForeground, Offset(x, joint), Offset(x, end), width, StrokeCap.Round)
        }
    }
}

@Composable
private fun RigIntroOverlay(onDone: () -> Unit) {
    val letter = remember { PathParser().parsePathString(LETTER).toPath() }
    // Saved so that rotating the screen continues the animation instead of restarting it.
    val time = rememberSaveable(saver = Saver({ it.value }, { Animatable(it) })) { Animatable(0f) }
    LaunchedEffect(Unit) {
        val remaining = (INTRO_MS - time.value).coerceAtLeast(0f)
        time.animateTo(INTRO_MS, tween(remaining.toInt(), easing = LinearEasing))
        onDone()
    }
    val ms = time.value
    Box(
        Modifier.fillMaxSize()
            .graphicsLayer { alpha = keyed(ms, VEIL_START, VEIL_MS, LinearEasing, 0f to 1f, 1f to 0f) }
            .background(IntroBackground)
            .pointerInput(Unit) { detectTapGestures { onDone() } },
        contentAlignment = Alignment.Center,
    ) {
        // The dancer has its own layer so that it fades as one shape.
        Canvas(
            Modifier.size(150.dp).graphicsLayer {
                alpha = keyed(ms, 0f, FIGURE_MS, EaseInOut, 0f to 0f, 0.08f to 1f, 0.82f to 1f, 1f to 0f)
                val shrink = keyed(ms, 0f, FIGURE_MS, EaseInOut, 0f to 1f, 0.82f to 1f, 1f to 0.75f)
                scaleX = shrink
                scaleY = shrink
                transformOrigin = TransformOrigin(0.5f, 34f / 64f)
            },
        ) {
            val beat = if (ms < DANCE_MS) ms % 800f else 0f
            val dip = keyed(beat, 0f, 800f, EaseInOut, 0f to 0f, 0.25f to 2f, 0.5f to 0f, 0.75f to 2f, 1f to 0f)
            val lean = keyed(beat, 0f, 800f, EaseInOut, 0f to 0f, 0.25f to -5f, 0.5f to 0f, 0.75f to 5f, 1f to 0f)
            scale(size.minDimension / 64f, Offset.Zero) {
                translate(0f, dip) {
                    rotate(lean, Offset(32f, 37f)) {
                        limb(30f, 37f, 46f, 56f, pose(ms, 6f, 38f, 6f, 10f), pose(ms, 0f, -48f, 0f, 0f), 4.6f)
                        limb(34f, 37f, 46f, 56f, pose(ms, -6f, -10f, -6f, -38f), pose(ms, 0f, 0f, 0f, 48f), 4.6f)
                        drawLine(IntroForeground, Offset(32f, 21f), Offset(32f, 36f), 8.5f, StrokeCap.Round)
                        limb(29f, 21f, 29f, 36.5f, pose(ms, 20f, 145f, 45f, 100f), pose(ms, 10f, -35f, 60f, 80f), 3.6f)
                        limb(35f, 21f, 29f, 36.5f, pose(ms, -20f, -95f, -45f, -150f), pose(ms, -10f, -80f, -60f, 35f), 3.6f)
                        drawCircle(IntroAccent, 4.6f, Offset(32f, 12f))
                    }
                }
            }
        }
        Canvas(Modifier.size(150.dp)) {
            scale(size.minDimension / 64f, Offset.Zero) {
                val grow = keyed(ms, LETTER_START, LETTER_MS, EaseInOut, 0f to 0f, 1f to 1f)
                if (ms >= LETTER_START) {
                    scale(0.75f + 0.25f * grow, Offset(32f, 32f)) { drawPath(letter, IntroForeground, alpha = grow) }
                }
                if (ms >= DOT_START) {
                    val x = keyed(ms, DOT_START, DOT_MS, EaseOut, 0f to -21f, 0.6f to 0f, 1f to 0f)
                    val y = keyed(ms, DOT_START, DOT_MS, EaseOut, 0f to -38f, 0.6f to 2.5f, 0.8f to -1f, 1f to 0f)
                    val radius = keyed(ms, DOT_START, DOT_MS, EaseOut, 0f to 4.6f, 0.6f to 4f, 1f to 4f)
                    val shown = keyed(ms, DOT_START, DOT_MS, EaseOut, 0f to 0f, 0.1f to 1f, 1f to 1f)
                    drawCircle(IntroAccent, radius, Offset(53f + x, 50f + y), alpha = shown)
                }
            }
        }
    }
}
