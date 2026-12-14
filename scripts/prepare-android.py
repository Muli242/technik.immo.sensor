#!/usr/bin/env python3
"""
Passt das von "npx cap add android" erzeugte Android-Projekt an:
  - Signierung der Release-APK (feste Schlüsseldatei, damit Updates über die alte App installierbar sind)
  - Versionsnummer aus der Build-Nummer von GitHub
  - Bluetooth-Berechtigungen (Suche ohne Standortfreigabe)
  - App-Symbol
Aufruf aus dem Projektordner:  python3 scripts/prepare-android.py
"""
import os
import re
import shutil
import sys
from pathlib import Path

root = Path.cwd()
android = root / 'android'
if not android.is_dir():
    sys.exit('Ordner android/ fehlt: zuerst "npx cap add android" ausführen')

# --- build.gradle -------------------------------------------------------------------------------
gradle = android / 'app' / 'build.gradle'
text = gradle.read_text()

signing = """
    signingConfigs {
        release {
            storeFile file(System.getenv('KS_PATH') ?: 'missing.p12')
            storePassword System.getenv('KS_PASS')
            keyAlias System.getenv('KS_ALIAS')
            keyPassword System.getenv('KS_PASS')
            storeType 'PKCS12'
        }
    }
"""
if 'signingConfigs' not in text:
    text, n = re.subn(r'(\bandroid\s*\{)', r'\1' + signing, text, count=1)
    if n != 1:
        sys.exit('android { in build.gradle nicht gefunden')

if 'signingConfig signingConfigs.release' not in text:
    text, n = re.subn(r'(buildTypes\s*\{\s*release\s*\{)', r'\1\n            signingConfig signingConfigs.release', text, count=1)
    if n != 1:
        sys.exit('buildTypes/release in build.gradle nicht gefunden')

version_code = os.environ.get('VERSION_CODE', '1')
version_name = os.environ.get('VERSION_NAME', '0.5')
text = re.sub(r'versionCode\s+\d+', f'versionCode {version_code}', text, count=1)
text = re.sub(r'versionName\s+"[^"]*"', f'versionName "{version_name}"', text, count=1)
gradle.write_text(text)

# --- AndroidManifest.xml ------------------------------------------------------------------------
manifest = android / 'app' / 'src' / 'main' / 'AndroidManifest.xml'
m = manifest.read_text()
if 'xmlns:tools' not in m:
    m = m.replace('<manifest ', '<manifest xmlns:tools="http://schemas.android.com/tools" ', 1)
perms = """
    <uses-permission android:name="android.permission.BLUETOOTH_SCAN" android:usesPermissionFlags="neverForLocation" tools:targetApi="s" />
    <uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />
    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_WIFI_STATE" />
    <uses-permission android:name="android.permission.CHANGE_WIFI_MULTICAST_STATE" />
    <uses-feature android:name="android.hardware.bluetooth_le" android:required="true" />
"""
if 'neverForLocation' not in m:
    m = m.replace('</manifest>', perms + '</manifest>', 1)
# Audio-Geräte im Heimnetz sprechen unverschlüsselt (http): für diese App erlauben
if 'usesCleartextTraffic' not in m:
    m = m.replace('<application', '<application android:usesCleartextTraffic="true"', 1)
manifest.write_text(m)

# --- Netzwerkbrücke für UPnP (Audio-Geräte) -------------------------------------------------------
java_dir = android / 'app' / 'src' / 'main' / 'java' / 'de' / 'muli242' / 'raumklima'
java_dir.mkdir(parents=True, exist_ok=True)
for name in ('UpnpPlugin', 'TvPlugin', 'TvSocket'):
    shutil.copy(root / 'native' / (name + '.java'), java_dir / (name + '.java'))
(java_dir / 'MainActivity.java').write_text(
    '''package de.muli242.raumklima;

import android.os.Bundle;
import android.webkit.WebSettings;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(UpnpPlugin.class);
        registerPlugin(TvPlugin.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    public void onStart() {
        super.onStart();
        // Zoom per Zwei-Finger-Geste, ohne +/- Knöpfe
        WebSettings s = getBridge().getWebView().getSettings();
        s.setSupportZoom(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
    }
}
'''
)

# --- App-Symbol ---------------------------------------------------------------------------------
res = android / 'app' / 'src' / 'main' / 'res'
icon = root / 'public' / 'icons' / 'icon-192.png'
if icon.is_file():
    for d in res.glob('mipmap-*'):
        if d.name == 'mipmap-anydpi-v26':
            shutil.rmtree(d)  # adaptive Standard-Symbole des Vorlagenprojekts entfernen
        else:
            for name in ('ic_launcher.png', 'ic_launcher_round.png'):
                shutil.copy(icon, d / name)
            fg = d / 'ic_launcher_foreground.png'
            if fg.exists():
                fg.unlink()
print('Android-Projekt angepasst (versionCode %s, versionName %s)' % (version_code, version_name))
