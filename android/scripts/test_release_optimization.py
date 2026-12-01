"""Artifact regressions use tiny synthetic ZIPs, never a customer build or media."""

import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
import zipfile

SPEC = importlib.util.spec_from_file_location('release_optimization', Path(__file__).with_name('check-release-optimization.py'))
CHECK = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(CHECK)


class ReleaseOptimizationTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.mapping_dir = self.root / 'mapping'
        self.mapping_dir.mkdir()
        self.mapping = b'# compiler: R8\ndev.andyarijs.rig.data.RigSession -> a.b:\n'
        (self.mapping_dir / 'mapping.txt').write_bytes(self.mapping)
        (self.mapping_dir / 'configuration.txt').write_text('-keep public class * extends android.app.Activity\n')
        (self.mapping_dir / 'usage.txt').write_text('unused.library.Type\n')
        (self.mapping_dir / 'resources.txt').write_text('Synthetic resource shrinker report\n')
        self.r8 = {'options': {
            'isObfuscationEnabled': True,
            'isOptimizationsEnabled': True,
            'isShrinkingEnabled': True,
            'isProGuardCompatibilityModeEnabled': False,
            'isDebugModeEnabled': False,
        }}
        self.entries = {
            CHECK.MAPPING_ENTRY: self.mapping,
            CHECK.R8_ENTRY: json.dumps(self.r8),
            'base/dex/classes.dex': b'synthetic-dex',
            'base/lib/arm64-v8a/libfixture.so': b'synthetic-library',
            'BUNDLE-METADATA/com.android.tools.build.debugsymbols/arm64-v8a/libfixture.so.sym': b'synthetic-symbols',
        }

    def bundle(self, name='release.aab'):
        path = self.root / name
        with zipfile.ZipFile(path, 'w') as bundle:
            for key, value in self.entries.items():
                bundle.writestr(key, value)
        return path

    def test_matching_diagnostics_and_real_zip_byte_counts(self):
        report = CHECK.inspect_release(self.bundle(), self.mapping_dir)
        self.assertEqual({'files': 1, 'uncompressedBytes': 13}, report['dex'])
        self.assertEqual(1, report['obfuscatedRigClasses'])
        self.assertEqual(1, report['nativeLibraryCount'])
        self.assertEqual(1, len(report['nativeSymbols']))

    def test_mapping_from_another_build_is_rejected(self):
        self.entries[CHECK.MAPPING_ENTRY] = self.mapping + b'other.Type -> a.c:\n'
        with self.assertRaisesRegex(ValueError, 'does not match'):
            CHECK.inspect_release(self.bundle(), self.mapping_dir)

    def test_each_disabled_optimization_is_rejected(self):
        for flag in ('dontoptimize', 'dontobfuscate', 'dontshrink'):
            with self.subTest(flag=flag):
                (self.mapping_dir / 'configuration.txt').write_text(f'-{flag}\n')
                with self.assertRaisesRegex(ValueError, 'disables'):
                    CHECK.inspect_release(self.bundle(), self.mapping_dir)

    def test_keep_all_application_classes_is_rejected(self):
        mapping = self.mapping.replace(b' -> a.b:', b' -> dev.andyarijs.rig.data.RigSession:')
        (self.mapping_dir / 'mapping.txt').write_bytes(mapping)
        self.entries[CHECK.MAPPING_ENTRY] = mapping
        with self.assertRaisesRegex(ValueError, 'No RIG classes'):
            CHECK.inspect_release(self.bundle(), self.mapping_dir)

    def test_missing_r8_metadata_and_native_symbols_are_rejected(self):
        for key in (CHECK.R8_ENTRY, 'BUNDLE-METADATA/com.android.tools.build.debugsymbols/arm64-v8a/libfixture.so.sym'):
            with self.subTest(entry=key):
                value = self.entries.pop(key)
                with self.assertRaises((ValueError, KeyError)):
                    CHECK.inspect_release(self.bundle(), self.mapping_dir)
                self.entries[key] = value

    def test_empty_removal_report_is_rejected(self):
        (self.mapping_dir / 'usage.txt').write_text('')
        with self.assertRaisesRegex(ValueError, 'removed code'):
            CHECK.inspect_release(self.bundle(), self.mapping_dir)

    def test_unrelated_native_symbols_are_rejected(self):
        self.entries['BUNDLE-METADATA/com.android.tools.build.debugsymbols/x86/libother.so.sym'] = b'unrelated'
        with self.assertRaisesRegex(ValueError, 'absent'):
            CHECK.inspect_release(self.bundle(), self.mapping_dir)

    def test_metadata_disabling_any_optimization_or_full_release_mode_is_rejected(self):
        for option in self.r8['options']:
            with self.subTest(option=option):
                self.r8['options'][option] = not self.r8['options'][option]
                self.entries[CHECK.R8_ENTRY] = json.dumps(self.r8)
                with self.assertRaises(ValueError):
                    CHECK.inspect_release(self.bundle(), self.mapping_dir)
                self.r8['options'][option] = not self.r8['options'][option]

    def test_missing_resource_shrinker_report_is_rejected(self):
        (self.mapping_dir / 'resources.txt').write_text('')
        with self.assertRaisesRegex(ValueError, 'resource shrinker'):
            CHECK.inspect_release(self.bundle(), self.mapping_dir)

    def test_empty_dex_or_empty_r8_metadata_is_rejected(self):
        for key, value in (('base/dex/classes.dex', b''), (CHECK.R8_ENTRY, '{}')):
            with self.subTest(entry=key):
                original = self.entries[key]
                self.entries[key] = value
                with self.assertRaises(ValueError):
                    CHECK.inspect_release(self.bundle(), self.mapping_dir)
                self.entries[key] = original

    def test_multidex_counts_include_double_digit_files_and_feature_modules(self):
        self.entries['base/dex/classes10.dex'] = b'one-more'
        self.entries['feature/dex/classes.dex'] = b'feature'
        self.entries['base/assets/not-code.dex'] = b'ignore'
        report = CHECK.inspect_release(self.bundle(), self.mapping_dir)
        self.assertEqual({'files': 3, 'uncompressedBytes': 28}, report['dex'])

    def test_comparison_uses_uncompressed_dex_not_archive_size(self):
        current = self.bundle()
        self.entries['base/dex/classes.dex'] = b'baseline' * 10
        baseline = self.bundle('baseline.aab')
        report = CHECK.inspect_release(current, self.mapping_dir, baseline)
        self.assertEqual(80, report['baselineDex']['uncompressedBytes'])
        self.assertEqual(83.75, report['dexReductionPercent'])


if __name__ == '__main__':
    unittest.main()
