@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
package dev.andyarijs.rig

import android.graphics.BitmapFactory
import android.net.Uri
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.andyarijs.rig.data.RigFilter
import dev.andyarijs.rig.data.RigFilters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import dev.andyarijs.rig.media.visiblePreview

private val Quiet = Color(0xffa9b3b0)

/** A row of ready-made clips under the two start tiles. Hidden until the list has arrived. */
@Composable
internal fun FilterGallery(s: RigScreenState, model: RigViewModel) {
    LaunchedEffect(model) { model.loadFilters() }
    val filters by model.filters.collectAsStateWithLifecycle()
    val open by model.openFilter.collectAsStateWithLifecycle()
    if (filters.isEmpty()) return
    val language = rigLocale().language
    Text(rigString(R.string.filter_title), color = MaterialTheme.colorScheme.onSurface, fontWeight = FontWeight.Bold, fontSize = 18.sp,
        modifier = Modifier.padding(top = 8.dp))
    Text(rigString(R.string.filter_help), color = Quiet, fontSize = 14.sp, lineHeight = 20.sp, modifier = Modifier.padding(top = 2.dp, bottom = 12.dp))
    LazyRow(Modifier.fillMaxWidth().testTag("rig-filters"), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        items(filters, key = { it.id }) { filter ->
            FilterTile(filter, filter.name(language), s.filter?.id == filter.id, !s.busy, model.repository.filters) { model.openFilter(filter) }
        }
    }
    open?.let { FilterSheet(it, it.filter.name(language), !s.busy, model) }
}

@Composable
private fun FilterTile(filter: RigFilter, name: String, chosen: Boolean, enabled: Boolean, store: RigFilters, onClick: () -> Unit) {
    Column(Modifier.width(96.dp)) {
        Surface(onClick = onClick, enabled = enabled, shape = RoundedCornerShape(14.dp), color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(if (chosen) 2.dp else 1.dp, if (chosen) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline),
            modifier = Modifier.fillMaxWidth().aspectRatio(9f / 16f).testTag("rig-filter-${filter.id}").semantics { selected = chosen }) {
            FilterPoster(filter, name, store, Modifier.fillMaxSize())
        }
        Text(name, color = if (chosen) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface, fontSize = 13.sp,
            lineHeight = 17.sp, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 6.dp).clearAndSetSemantics {})
    }
}

@Composable
private fun FilterPoster(filter: RigFilter, label: String?, store: RigFilters, modifier: Modifier) {
    val preview by visiblePreview(filter.poster, store) {
        val file = store.poster(filter)
        withContext(Dispatchers.IO) { decodeFilterPoster(file.path) }
    }
    val image = preview?.getOrNull()?.asImageBitmap()
    image?.let { Image(it, label, modifier, contentScale = ContentScale.Crop) }
        ?: Box(modifier, contentAlignment = Alignment.Center) { if (label != null) Text(label, color = Quiet, fontSize = 12.sp, modifier = Modifier.padding(8.dp)) }
}

// A small compressed JPEG can still decode to tens of MB for a 96 dp tile.
internal fun decodeFilterPoster(path: String): android.graphics.Bitmap? {
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(path, options)
    if (options.outWidth <= 0 || options.outHeight <= 0) return null
    options.inJustDecodeBounds = false
    options.inSampleSize = 1
    while (maxOf(options.outWidth, options.outHeight) > 768L * options.inSampleSize) {
        options.inSampleSize *= 2
    }
    return BitmapFactory.decodeFile(path, options)
}

/** Plays the exact clip the customer will use, with the maker's name directly under it. */
@Composable
private fun FilterSheet(preview: RigFilterPreview, name: String, enabled: Boolean, model: RigViewModel) {
    val (filter, clip, failed) = preview
    ModalBottomSheet(onDismissRequest = model::closeFilter, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = MaterialTheme.colorScheme.background) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp).padding(bottom = 20.dp).testTag("rig-filter-sheet"),
            horizontalAlignment = Alignment.CenterHorizontally) {
            Box(Modifier.weight(1f, fill = false).heightIn(max = 440.dp).aspectRatio(9f / 16f, matchHeightConstraintsFirst = true)
                .clip(RoundedCornerShape(18.dp)), contentAlignment = Alignment.BottomCenter) {
                FilterPoster(filter, null, model.repository.filters, Modifier.fillMaxSize())
                if (clip != null) LoopingVideo(Uri.fromFile(clip), Modifier.fillMaxSize().clearAndSetSemantics {})
                else if (!failed) LinearProgressIndicator(Modifier.fillMaxWidth())
            }
            FilterCredit(filter, Modifier.padding(top = 2.dp))
            Text(name, color = MaterialTheme.colorScheme.onSurface, fontWeight = FontWeight.Bold, fontSize = 22.sp)
            Text(rigString(if (filter.bestInVideo) R.string.filter_in_video else R.string.filter_any, filter.seconds), color = Quiet, fontSize = 14.sp,
                lineHeight = 20.sp, modifier = Modifier.padding(top = 2.dp, bottom = 16.dp))
            if (failed) Text(rigString(R.string.filter_failed), color = MaterialTheme.colorScheme.onSurface, fontSize = 14.sp,
                modifier = Modifier.padding(bottom = 12.dp).testTag("rig-filter-failed"))
            Button(onClick = { if (failed) model.openFilter(filter) else model.useFilter() }, enabled = enabled && (clip != null || failed),
                modifier = Modifier.fillMaxWidth().height(56.dp).testTag("rig-filter-use"), shape = RoundedCornerShape(16.dp)) {
                Text(rigString(if (failed) R.string.filter_retry else R.string.filter_use), fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

/** Small and quiet, but always there: the maker of the clip, linking to the original on Pexels. */
@Composable
internal fun FilterCredit(filter: RigFilter, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    TextButton(onClick = { runCatching { CustomTabsIntent.Builder().build().launchUrl(context, Uri.parse(filter.source)) } },
        contentPadding = PaddingValues(horizontal = 8.dp), modifier = modifier.testTag("rig-filter-credit")) {
        Text(rigString(R.string.filter_credit, filter.maker), color = Quiet, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(" ↗", color = Quiet, fontSize = 12.sp, modifier = Modifier.clearAndSetSemantics {})
    }
}
