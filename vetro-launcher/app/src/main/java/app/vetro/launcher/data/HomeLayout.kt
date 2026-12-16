package app.vetro.launcher.data

import androidx.compose.runtime.Immutable
import org.json.JSONArray
import org.json.JSONObject

/** Disposizione della Home: pagine di icone, dock e app tolte dalla Home (restano nella Libreria). */
@Immutable
data class HomeLayout(
    val pages: List<List<String>>,
    val dock: List<String>,
    val hidden: Set<String>,
    /** Widget (Meteo + Calendario) nelle prime due righe della prima pagina. */
    val widgets: Boolean = true,
) {
    /** Quante icone stanno nella pagina [page]. */
    fun capacity(page: Int) = if (widgets && page == 0) PAGE_SIZE - WIDGET_CELLS else PAGE_SIZE

    /** Prima cella libera per le icone (dopo i widget). */
    fun cellOffset(page: Int) = if (widgets && page == 0) WIDGET_CELLS else 0

    fun isOnHome(key: String) = dock.contains(key) || pages.any { it.contains(key) }

    fun without(key: String) = copy(pages = pages.map { it - key }, dock = dock - key)

    /** Inserisce [key] nella pagina [page] alla posizione [index]; le icone in eccesso scivolano avanti. */
    fun insertGrid(key: String, page: Int, index: Int): HomeLayout {
        val base = without(key)
        val p = base.pages.map { it.toMutableList() }.toMutableList()
        while (p.size <= page) p += mutableListOf<String>()
        p[page].add(index.coerceIn(0, p[page].size), key)
        cascade(p, page)
        return base.copy(pages = p, hidden = base.hidden - key)
    }

    /** Sposta le icone in eccesso alla pagina successiva, a partire da [from]. */
    private fun cascade(p: MutableList<MutableList<String>>, from: Int) {
        var i = from
        while (i < p.size) {
            while (p[i].size > capacity(i)) {
                val overflow = p[i].removeAt(p[i].lastIndex)
                if (i + 1 >= p.size) p += mutableListOf<String>()
                p[i + 1].add(0, overflow)
            }
            i++
        }
    }

    fun withWidgets(on: Boolean): HomeLayout {
        val l = copy(widgets = on)
        val p = l.pages.map { it.toMutableList() }.toMutableList()
        if (p.isEmpty()) p += mutableListOf<String>()
        l.cascade(p, 0)
        return l.copy(pages = p)
    }

    /** Inserisce nel dock; null se il dock è pieno. */
    fun insertDock(key: String, index: Int): HomeLayout? {
        val base = without(key)
        if (base.dock.size >= DOCK_SIZE) return null
        val d = base.dock.toMutableList()
        d.add(index.coerceIn(0, d.size), key)
        return base.copy(dock = d, hidden = base.hidden - key)
    }

    fun hide(key: String) = without(key).copy(hidden = hidden + key).compact()

    fun addToHome(key: String): HomeLayout {
        val last = (pages.size - 1).coerceAtLeast(0)
        return copy(hidden = hidden - key).insertGrid(key, last, Int.MAX_VALUE)
    }

    fun withEmptyPage() = copy(pages = pages + listOf(emptyList()))

    fun compact(): HomeLayout {
        val p = pages.filter { it.isNotEmpty() }
        return copy(pages = p.ifEmpty { listOf(emptyList()) })
    }

    fun toJson(): String = JSONObject().apply {
        put("pages", JSONArray().apply { pages.forEach { put(JSONArray(it)) } })
        put("dock", JSONArray(dock))
        put("hidden", JSONArray(hidden.toList()))
        put("widgets", widgets)
    }.toString()

    companion object {
        const val COLS = 4
        const val ROWS = 6
        const val PAGE_SIZE = COLS * ROWS
        const val DOCK_SIZE = 4
        const val WIDGET_CELLS = 8

        val EMPTY = HomeLayout(listOf(emptyList()), emptyList(), emptySet())

        fun fromJson(s: String?): HomeLayout? = runCatching {
            if (s.isNullOrEmpty()) return null
            val o = JSONObject(s)
            fun JSONArray.strings() = List(length()) { getString(it) }
            val pagesArr = o.getJSONArray("pages")
            HomeLayout(
                pages = List(pagesArr.length()) { pagesArr.getJSONArray(it).strings() },
                dock = o.getJSONArray("dock").strings(),
                hidden = o.optJSONArray("hidden")?.strings()?.toSet() ?: emptySet(),
                widgets = o.optBoolean("widgets", true),
            )
        }.getOrNull()
    }
}
