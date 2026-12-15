import json
from pathlib import Path
import plistlib
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import check_association as check


HERE = Path(__file__).resolve().parent
IOS = "A123456789.org.example.phone"
MAC = "B123456789.org.example.desktop"


def info(platform, identifier):
    return {"CFBundlePackageType": "APPL", "CFBundleIdentifier": identifier.split(".", 1)[1],
            "DTPlatformName": platform}


def aasa(apps):
    return json.dumps({"webcredentials": {"apps": apps}}).encode()


class AssociationTests(unittest.TestCase):
    def setUp(self):
        self.ios = plistlib.loads((HERE / "RIGiOSDomains.entitlements").read_bytes())
        self.mac = plistlib.loads((HERE / "RIGMacDomains.entitlements").read_bytes())

    def test_isolated_configuration(self):
        domains = (HERE / "RIGDomains.xcconfig").read_text()
        login = (HERE / "RIGLogin.xcconfig").read_text()
        self.assertIn('#include "RIGDomains.xcconfig"', login)
        self.assertNotIn("RIG_APPLE_HTTPS_LOGIN", domains)
        for platform, label in (("iphoneos", "iOS"), ("macosx", "Mac")):
            self.assertIn(f"CODE_SIGN_ENTITLEMENTS[sdk={platform}*] = Signing/RIG{label}Domains.entitlements", domains)
            self.assertIn(f"SWIFT_ACTIVE_COMPILATION_CONDITIONS[sdk={platform}*] = $(inherited) RIG_APPLE_HTTPS_LOGIN", login)
        self.assertIn("CODE_SIGN_INJECT_BASE_ENTITLEMENTS[sdk=macosx*] = YES", domains)
        self.assertNotRegex(domains + login, "DEVELOPMENT_TEAM|CODE_SIGN_IDENTITY|BUNDLE_IDENTIFIER|PROVISIONING_PROFILE|iphonesimulator")

    def test_only_required_entitlements(self):
        self.assertEqual(self.ios, {check.DOMAINS: [check.SERVICE]})
        self.assertEqual(self.mac, {**self.ios, **dict.fromkeys(check.MAC_RIGHTS, True)})

    def test_real_layout_with_simulated_codesign_output(self):
        with tempfile.TemporaryDirectory() as folder:
            for platform, identifier, rights, key in (
                ("iphoneos", IOS, self.ios, "application-identifier"),
                ("macosx", MAC, self.mac, "com.apple.application-identifier"),
            ):
                app = Path(folder) / (platform + ".app")
                root = app / "Contents" if platform == "macosx" else app
                root.mkdir(parents=True)
                (root / "Info.plist").write_bytes(plistlib.dumps(info(platform, identifier)))
                signed = plistlib.dumps({**rights, key: identifier})
                with patch("check_association.subprocess.run", return_value=subprocess.CompletedProcess([], 0, signed)) as run:
                    self.assertEqual(check.read_app(platform, app), identifier)
                    self.assertEqual(run.call_args.args[0], ["/usr/bin/codesign", "-d", "--entitlements", "-", "--xml", str(app.resolve())])

    def test_require_exact_id_and_production_device(self):
        for identifier, metadata in (
            (IOS, info("iphonesimulator", IOS)), (IOS, info("iphoneos", MAC)),
            (IOS + ".local", info("iphoneos", IOS + ".local")), ("*", info("iphoneos", IOS)),
            (None, info("iphoneos", IOS)),
        ):
            with self.assertRaises(check.Mismatch):
                check.application_id("iphoneos", metadata, {**self.ios, "application-identifier": identifier})

    def test_domain_must_match(self):
        for value in (None, [], ["*"], [check.SERVICE + ".invalid"], [check.SERVICE.replace("webcredentials:", "applinks:")]):
            with self.assertRaises(check.Mismatch):
                check.application_id("iphoneos", info("iphoneos", IOS), {"application-identifier": IOS, check.DOMAINS: value})

    def test_preserve_mac_sandbox(self):
        for key in (*check.MAC_RIGHTS, "com.apple.security.network.server", "com.apple.security.files.user-selected.read-write"):
            with self.assertRaises(check.Mismatch):
                check.application_id("macosx", info("macosx", MAC),
                                     {**self.mac, "com.apple.application-identifier": MAC, key: key not in check.MAC_RIGHTS})

    def test_shared_or_distinct_ids(self):
        check.check_aasa(aasa([MAC, IOS]), {IOS, MAC})
        check.check_aasa(aasa([IOS]), {IOS})

    def test_reject_ambiguous_or_incomplete_aasa(self):
        for raw in (aasa([MAC]), aasa([MAC, IOS, "*"]), aasa([MAC, IOS, MAC]), aasa([MAC, {}]),
                    b"{}", b"invalid", b'{"webcredentials": {}, "webcredentials": {}}'):
            with self.assertRaises(check.Mismatch):
                check.check_aasa(raw, {IOS, MAC})


if __name__ == "__main__":
    unittest.main()
