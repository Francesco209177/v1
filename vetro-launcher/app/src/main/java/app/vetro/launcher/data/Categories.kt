package app.vetro.launcher.data

import android.content.pm.ApplicationInfo

/** Gruppi della Libreria app. */
enum class LibraryGroup(val title: String) {
    SOCIAL("Social"),
    PHOTO("Foto e video"),
    MUSIC("Musica e audio"),
    GAMES("Giochi"),
    PRODUCTIVITY("Produttività"),
    NEWS("Notizie"),
    TRAVEL("Mappe e viaggi"),
    SHOPPING("Shopping e finanza"),
    UTILITY("Utility"),
}

private val byPackage: Map<String, LibraryGroup> = buildMap {
    listOf(
        "com.whatsapp", "org.telegram.messenger", "com.instagram.android", "com.facebook.katana",
        "com.facebook.orca", "com.twitter.android", "com.zhiliaoapp.musically", "com.ss.android.ugc.trill",
        "com.snapchat.android", "com.discord", "com.reddit.frontpage", "com.linkedin.android",
        "com.pinterest", "org.thoughtcrime.securesms", "com.google.android.apps.messaging",
        "com.android.mms", "com.instagram.barcelona", "com.bereal.ft", "com.tumblr",
    ).forEach { put(it, LibraryGroup.SOCIAL) }
    listOf(
        "com.miui.gallery", "com.google.android.apps.photos", "com.android.camera", "com.google.android.youtube",
        "com.netflix.mediaclient", "com.disney.disneyplus", "com.amazon.avod.thirdpartyclient",
        "com.miui.videoplayer", "com.mi.android.globalminusscreen", "tv.twitch.android.app",
        "com.lemon.lvoverseas", "com.adobe.lrmobile", "com.picsart.studio",
    ).forEach { put(it, LibraryGroup.PHOTO) }
    listOf(
        "com.spotify.music", "com.google.android.apps.youtube.music", "com.miui.player", "com.amazon.mp3",
        "deezer.android.app", "com.shazam.android", "com.soundcloud.android", "com.audible.application",
    ).forEach { put(it, LibraryGroup.MUSIC) }
    listOf(
        "com.google.android.gm", "com.microsoft.office.outlook", "com.google.android.calendar",
        "com.xiaomi.calendar", "com.android.calendar", "com.miui.notes", "com.google.android.keep",
        "com.google.android.apps.docs", "com.google.android.apps.docs.editors.docs",
        "com.google.android.apps.docs.editors.sheets", "com.microsoft.teams", "com.microsoft.office.officehubrow",
        "com.notion.id", "com.todoist", "com.dropbox.android", "us.zoom.videomeetings", "com.slack",
        "com.android.email", "com.google.android.apps.tasks",
    ).forEach { put(it, LibraryGroup.PRODUCTIVITY) }
    listOf(
        "com.google.android.apps.maps", "com.waze", "com.ubercab", "com.booking", "com.airbnb.android",
        "com.trenitalia.mobile", "com.italo.italotreno", "com.ryanair.cheapflights", "com.miui.weather2",
        "com.google.android.apps.weather",
    ).forEach { put(it, LibraryGroup.TRAVEL) }
    listOf(
        "com.amazon.mShop.android.shopping", "com.ebay.mobile", "com.zzkko", "com.einnovation.temu",
        "com.alibaba.aliexpresshd", "com.vinted", "com.paypal.android.p2pmobile", "com.revolut.revolut",
        "com.subito", "it.subito", "com.android.vending", "com.xiaomi.mipicks", "com.mipay.wallet",
        "com.google.android.apps.walletnfcrel", "com.satispay.customer", "posteitaliane.posteapp.apppostepay",
    ).forEach { put(it, LibraryGroup.SHOPPING) }
    listOf(
        "com.google.android.apps.magazines", "flipboard.app", "com.google.android.googlequicksearchbox",
    ).forEach { put(it, LibraryGroup.NEWS) }
}

fun AppInfo.libraryGroup(): LibraryGroup {
    byPackage[packageName]?.let { return it }
    return when (category) {
        ApplicationInfo.CATEGORY_SOCIAL -> LibraryGroup.SOCIAL
        ApplicationInfo.CATEGORY_IMAGE, ApplicationInfo.CATEGORY_VIDEO -> LibraryGroup.PHOTO
        ApplicationInfo.CATEGORY_AUDIO -> LibraryGroup.MUSIC
        ApplicationInfo.CATEGORY_GAME -> LibraryGroup.GAMES
        ApplicationInfo.CATEGORY_PRODUCTIVITY -> LibraryGroup.PRODUCTIVITY
        ApplicationInfo.CATEGORY_NEWS -> LibraryGroup.NEWS
        ApplicationInfo.CATEGORY_MAPS -> LibraryGroup.TRAVEL
        else -> LibraryGroup.UTILITY
    }
}
