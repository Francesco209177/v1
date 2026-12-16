package app.vetro.launcher.data

import android.Manifest
import android.content.ContentUris
import android.content.Context
import android.content.pm.PackageManager
import android.provider.CalendarContract
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.time.LocalDate
import java.time.ZoneId

/** Un evento di oggi, per il widget Calendario. */
data class CalEvent(val title: String, val begin: Long, val end: Long, val allDay: Boolean, val color: Int)

object CalendarEvents {
    fun hasAccess(ctx: Context) =
        ctx.checkSelfPermission(Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED

    /** Eventi di oggi non ancora finiti, in ordine di inizio. Lista vuota senza permesso. */
    suspend fun today(ctx: Context): List<CalEvent> = withContext(Dispatchers.IO) {
        if (!hasAccess(ctx)) return@withContext emptyList()
        val zone = ZoneId.systemDefault()
        val start = LocalDate.now().atStartOfDay(zone).toInstant().toEpochMilli()
        val end = LocalDate.now().plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli()
        val uri = CalendarContract.Instances.CONTENT_URI.buildUpon().also {
            ContentUris.appendId(it, start)
            ContentUris.appendId(it, end)
        }.build()
        val now = System.currentTimeMillis()
        runCatching {
            ctx.contentResolver.query(
                uri,
                arrayOf(
                    CalendarContract.Instances.TITLE,
                    CalendarContract.Instances.BEGIN,
                    CalendarContract.Instances.END,
                    CalendarContract.Instances.ALL_DAY,
                    CalendarContract.Instances.DISPLAY_COLOR,
                ),
                null, null, "${CalendarContract.Instances.BEGIN} ASC",
            )?.use { cur ->
                buildList {
                    while (cur.moveToNext()) {
                        val ev = CalEvent(
                            title = cur.getString(0)?.takeIf { it.isNotBlank() } ?: "Senza titolo",
                            begin = cur.getLong(1),
                            end = cur.getLong(2),
                            allDay = cur.getInt(3) == 1,
                            color = cur.getInt(4),
                        )
                        if (ev.allDay || ev.end > now) add(ev)
                    }
                }
            }.orEmpty()
        }.getOrDefault(emptyList())
    }
}
