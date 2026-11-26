#!/usr/bin/env python3
"""Keep downloaded modules only; CodeQL must execute all source compilation.

setup-gradle may bootstrap from a trusted repository/main Android cache. Its
manifest can restore more than the current include list. Remove that compiler
state before CodeQL initialization or any Gradle invocation, preserving only
caches/modules-2 (downloaded dependencies and their resolution metadata).
"""
import json
import os
from pathlib import Path
import shutil


def prepare_dependencies(home: Path) -> dict:
    if home.is_symlink() or not home.is_dir():
        raise ValueError('Gradle user home must be a real directory')
    cache = home / 'caches'
    if cache.is_symlink():
        raise ValueError('Gradle cache root must not be a symlink')
    if not cache.exists():
        return {'dependencyCachePresent': False, 'compilerCacheEntriesRemoved': 0}
    if not cache.is_dir():
        raise ValueError('Gradle cache root must be a directory')
    modules = cache / 'modules-2'
    if modules.is_symlink() or modules.exists() and not modules.is_dir():
        raise ValueError('Downloaded dependency cache must be a real directory')
    removed = 0
    for entry in cache.iterdir():
        if entry.name == 'modules-2':
            continue
        if entry.is_dir() and not entry.is_symlink():
            shutil.rmtree(entry)
        else:
            entry.unlink()
        removed += 1
    if any(entry.name != 'modules-2' for entry in cache.iterdir()):
        raise ValueError('Compiler cache state remains')
    return {'dependencyCachePresent': modules.is_dir(), 'compilerCacheEntriesRemoved': removed}


if __name__ == '__main__':
    # setup-gradle exports the selected user home; the fallback is Gradle's own
    # default on the isolated GitHub runner. No source or build directory moves.
    print(json.dumps(prepare_dependencies(Path(os.environ.get('GRADLE_USER_HOME', Path.home() / '.gradle')))))
