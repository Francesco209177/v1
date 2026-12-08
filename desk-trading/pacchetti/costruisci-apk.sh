#!/bin/bash
# Costruisce l'app Desk per Android (pacchetti/desk.apk) con gli strumenti di Ubuntu, senza Android Studio:
#   sudo apt install aapt apksigner zipalign dalvik-exchange android-sdk-platform-23 openjdk-17-jdk-headless
# L'app è una finestra sulla piattaforma del computer di casa: SIMULAZIONE, si guarda e basta.
#
# La chiave per firmare resta fuori dal progetto, in ~/.desk-trading (o dove dice DESK_FIRMA_APK), leggibile solo da te.
# Con la stessa chiave l'app nuova si installa sopra quella vecchia; con una chiave diversa, prima si disinstalla dal telefono.
set -euo pipefail
QUI="$(cd "$(dirname "$0")" && pwd)"
SDK="${ANDROID_JAR:-/usr/lib/android-sdk/platforms/android-23/android.jar}"
FIRMA="${DESK_FIRMA_APK:-$HOME/.desk-trading/android-firma.jks}"
USCITA="${1:-$QUI/desk.apk}"
for strumento in aapt javac dalvik-exchange zipalign apksigner keytool; do
  command -v "$strumento" >/dev/null || { echo "Manca $strumento: sudo apt install aapt apksigner zipalign dalvik-exchange android-sdk-platform-23 openjdk-17-jdk-headless" >&2; exit 1; }
done
[ -f "$SDK" ] || { echo "Manca $SDK: sudo apt install android-sdk-platform-23" >&2; exit 1; }

LAVORO="$(mktemp -d)"
trap 'rm -rf "$LAVORO"' EXIT
mkdir -p "$LAVORO/classi"
aapt package -f -M "$QUI/android/AndroidManifest.xml" -S "$QUI/android/res" -I "$SDK" -F "$LAVORO/app.apk"
# shellcheck disable=SC2046
javac -source 8 -target 8 -bootclasspath "$SDK" -Xlint:-options -d "$LAVORO/classi" $(find "$QUI/android/src" -name '*.java')
dalvik-exchange --dex --min-sdk-version=23 --output="$LAVORO/classes.dex" "$LAVORO/classi"
(cd "$LAVORO" && aapt add -f app.apk classes.dex >/dev/null)
zipalign -f 4 "$LAVORO/app.apk" "$LAVORO/allineata.apk"

# la chiave: la prima volta si crea, con una parola d'ordine a caso che resta accanto a lei (chmod 600)
if [ ! -f "$FIRMA" ]; then
  mkdir -p "$(dirname "$FIRMA")"
  (
    umask 077
    head -c 24 /dev/urandom | base64 | tr -d '/+=' > "$FIRMA.parola"
    keytool -genkeypair -keystore "$FIRMA" -storetype PKCS12 -alias desk -keyalg RSA -keysize 3072 -validity 10000 \
      -storepass:file "$FIRMA.parola" -dname "CN=Desk" >/dev/null 2>&1
  )
fi
apksigner sign --ks "$FIRMA" --ks-key-alias desk --ks-pass "file:$FIRMA.parola" --out "$USCITA" "$LAVORO/allineata.apk"
apksigner verify "$USCITA"
rm -f "$USCITA.idsig"
echo "Fatta: $USCITA"
