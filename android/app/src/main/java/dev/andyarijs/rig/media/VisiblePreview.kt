package dev.andyarijs.rig.media

import android.graphics.Bitmap
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.key
import androidx.compose.runtime.produceState
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.awaitCancellation

/** A stopped Activity can keep its composition. Drop its preview on STOP and
 * decode again on START. Compose may still draw the previous frame, so don't
 * recycle a published bitmap underneath the renderer. */
@Composable
internal fun visiblePreview(vararg inputs: Any?, load: suspend () -> Bitmap?): State<Result<Bitmap?>?> {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    return key(lifecycle, *inputs) {
        produceState<Result<Bitmap?>?>(null) {
            lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
                try {
                    value = try { Result.success(load()) }
                    catch (cancel: CancellationException) { throw cancel }
                    catch (error: Exception) { Result.failure(error) }
                    awaitCancellation()
                } finally {
                    value = null
                }
            }
        }
    }
}
