"""Offline vergelijking van twee RIG-apps en een lokale kopie van het AASA-bestand."""
import argparse
import json
from pathlib import Path
import plistlib
import re
import subprocess
import sys
from xml.parsers.expat import ExpatError

DOMAINS = "com.apple.developer.associated-domains"
SERVICE = "webcredentials:rig-motion-studio.shortcutcomputerguy.chatgpt.site"
MAC_RIGHTS = {
    "com.apple.security.app-sandbox",
    "com.apple.security.files.user-selected.read-only",
    "com.apple.security.network.client",
}


class Mismatch(Exception):
    """Alleen vaste berichten. Nooit invoer of IDs melden."""


def application_id(platform, info, entitlements):
    if not isinstance(info, dict) or not isinstance(entitlements, dict):
        raise Mismatch(f"{platform} — onleesbare appgegevens.")
    if info.get("DTPlatformName") != platform or info.get("CFBundlePackageType") != "APPL":
        raise Mismatch(f"{platform} — controleer het platform en het type app.")
    bundle = info.get("CFBundleIdentifier")
    if (not isinstance(bundle, str) or not re.fullmatch(r"[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+", bundle)
            or bundle.lower().endswith(".local")):
        raise Mismatch(f"{platform} — lokale of ongeldige bundel-ID.")
    key = "application-identifier" if platform == "iphoneos" else "com.apple.application-identifier"
    identifier = entitlements.get(key)
    if not isinstance(identifier, str) or not re.fullmatch(r"[A-Z0-9]{10}\." + re.escape(bundle), identifier):
        raise Mismatch(f"{platform} — app-ID ontbreekt of past niet bij de bundel.")
    # An App ID prefix can differ from a team ID. Use the actual signed app ID.
    if entitlements.get(DOMAINS) != [SERVICE]:
        raise Mismatch(f"{platform} — controleer de exacte webcredentials-koppeling.")
    if platform == "macosx":
        if (any(entitlements.get(k) is not True for k in MAC_RIGHTS)
                or any(k.startswith("com.apple.security.") and k not in MAC_RIGHTS
                       and k != "com.apple.security.get-task-allow" and v
                       for k, v in entitlements.items())):
            raise Mismatch("macOS — de sandbox-, bestands- of netwerkrechten wijken af.")
    return identifier


def read_app(platform, app):
    plist = app / ("Info.plist" if platform == "iphoneos" else "Contents/Info.plist")
    try:
        info = plistlib.loads(plist.read_bytes())
        result = subprocess.run(
            ["/usr/bin/codesign", "-d", "--entitlements", "-", "--xml", str(app.resolve())],
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=True, timeout=15,
        )
        entitlements = plistlib.loads(result.stdout)
    except (OSError, ValueError, TypeError, RecursionError, ExpatError,
            plistlib.InvalidFileException, subprocess.SubprocessError) as error:
        raise Mismatch(f"{platform} — app of ingesloten rechten onleesbaar.") from error
    return application_id(platform, info, entitlements)


def unique_pairs(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise Mismatch("Dubbel veld in het Apple-koppelingsbestand.")
    return obj


def check_aasa(raw, expected):
    try:
        apps = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_pairs)["webcredentials"]["apps"]
    except (ValueError, KeyError, TypeError, RecursionError) as error:
        raise Mismatch("Ongeldig Apple-koppelingsbestand of webcredentials.apps ontbreekt.") from error
    if not (isinstance(apps, list) and all(isinstance(item, str) for item in apps)
            and len(apps) == len(expected) and set(apps) == expected):
        raise Mismatch("webcredentials.apps moet precies de unieke app-ID’s van beide builds bevatten.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ios-app", required=True, type=Path)
    parser.add_argument("--mac-app", required=True, type=Path)
    parser.add_argument("--aasa", required=True, type=Path)
    args = parser.parse_args()
    try:
        ids = {read_app("iphoneos", args.ios_app), read_app("macosx", args.mac_app)}
        check_aasa(args.aasa.read_bytes(), ids)
    except Mismatch as error:
        print(error, file=sys.stderr)
        return 1
    except OSError:
        print("Kan het lokale Apple-koppelingsbestand niet lezen.", file=sys.stderr)
        return 1
    print("De ingesloten apprechten en het lokale Apple-koppelingsbestand komen overeen.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
