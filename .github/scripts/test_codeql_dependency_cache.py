import importlib.util
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('codeql_dependencies', Path(__file__).with_name('prepare-codeql-dependencies.py'))
bootstrap = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bootstrap)


class DependencyBootstrapTest(unittest.TestCase):
    def test_real_dependency_bytes_survive_but_all_compiler_caches_are_removed(self):
        with tempfile.TemporaryDirectory() as directory:
            home = Path(directory)
            dependency = home / 'caches/modules-2/files-2.1/fixture/library/1/hash/library.jar'
            dependency.parent.mkdir(parents=True)
            dependency.write_bytes(b'public dependency fixture')
            for name in ('8.14.3/kotlin-dsl', 'transforms-4', 'build-cache-1', 'jars-9'):
                compiled = home / 'caches' / name / 'compiled.bin'
                compiled.parent.mkdir(parents=True)
                compiled.write_bytes(b'compiler output must not be reused')
            wrapper = home / 'wrapper/dists/verified-wrapper.zip'
            wrapper.parent.mkdir(parents=True)
            wrapper.write_bytes(b'wrapper distribution is separately SHA-256 checked')
            result = bootstrap.prepare_dependencies(home)
            self.assertEqual(result, {'dependencyCachePresent': True, 'compilerCacheEntriesRemoved': 4})
            self.assertEqual(dependency.read_bytes(), b'public dependency fixture')
            self.assertEqual([entry.name for entry in (home / 'caches').iterdir()], ['modules-2'])
            self.assertTrue(wrapper.is_file())

    def test_missing_cache_does_not_skip_the_later_real_build(self):
        with tempfile.TemporaryDirectory() as directory:
            self.assertEqual(bootstrap.prepare_dependencies(Path(directory)), {'dependencyCachePresent': False, 'compilerCacheEntriesRemoved': 0})

    def test_compiler_symlink_is_unlinked_without_touching_its_target(self):
        with tempfile.TemporaryDirectory() as directory:
            home = Path(directory) / 'gradle'
            (home / 'caches/modules-2').mkdir(parents=True)
            outside = Path(directory) / 'outside'
            outside.mkdir()
            preserved = outside / 'data'
            preserved.write_text('preserve')
            (home / 'caches/transforms').symlink_to(outside, target_is_directory=True)
            bootstrap.prepare_dependencies(home)
            self.assertEqual(preserved.read_text(), 'preserve')
            self.assertFalse((home / 'caches/transforms').exists())

    def test_dependency_symlink_fails_before_removing_other_cache_state(self):
        with tempfile.TemporaryDirectory() as directory:
            home = Path(directory) / 'gradle'
            (home / 'caches/compiler').mkdir(parents=True)
            outside = Path(directory) / 'outside'
            outside.mkdir()
            (home / 'caches/modules-2').symlink_to(outside, target_is_directory=True)
            with self.assertRaises(ValueError):
                bootstrap.prepare_dependencies(home)
            self.assertTrue((home / 'caches/compiler').is_dir())

    def test_cache_root_symlink_and_non_directory_are_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            home = Path(directory) / 'gradle'
            home.mkdir()
            outside = Path(directory) / 'outside'
            outside.mkdir()
            (home / 'caches').symlink_to(outside, target_is_directory=True)
            with self.assertRaises(ValueError):
                bootstrap.prepare_dependencies(home)
            (home / 'caches').unlink()
            (home / 'caches').write_text('not a directory')
            with self.assertRaises(ValueError):
                bootstrap.prepare_dependencies(home)


if __name__ == '__main__':
    unittest.main()
