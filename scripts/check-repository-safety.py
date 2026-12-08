#!/usr/bin/env python3
"""Reject accidental credentials and runtime/private artifacts in tracked files.

This is a narrow local guard, not a full security audit. Matches are never
printed; CI reports only the path and category so a leak is not copied to logs.
"""
from pathlib import Path
import hashlib
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parent.parent
PATTERNS = {
    'Mollie key': re.compile(rb'\b(?:live|test)_[A-Za-z0-9]{30,}\b'),
    'Fal key': re.compile(rb'\b[0-9a-f]{8}-[0-9a-f-]{27}:[A-Za-z0-9_-]{20,}\b'),
    'GitHub token': re.compile(rb'\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b'),
    'Google client secret': re.compile(rb'\bGOCSPX-[A-Za-z0-9_-]{24,}\b'),
    'private key': re.compile(rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----'),
}
PRIVATE_DIRS = {'.wrangler', 'node_modules', '.build', '__pycache__', '.rig-sites-build'}
MEDIA_EXTENSIONS = {'.mp4', '.mov', '.jpg', '.jpeg', '.wav', '.mp3'}
# Owner-approved (8 Dec 2026) public start-screen examples: a free Pexels stock
# photo and clip, processed by RIG. Exact paths and bytes only; any other media,
# or any change to these files, still fails and needs a new owner approval.
PUBLIC_EXAMPLE_MEDIA = {
    'web/examples/rig-voorbeeld-in-de-video-v1.jpg': '4f470cba499b656356a62814eb5f72ba07f86d1d3e36e559c8446a8d597b548e',
    'web/examples/rig-voorbeeld-in-de-video-v1.mp4': '8f5234d750701acd6e85cb906f1b06aeadab9dfd6e8baa17318e270bcba5c25c',
    'web/examples/rig-voorbeeld-op-je-foto-v1.jpg': 'c39968e0aeddb6bee428a57b7e939bbbbbacb08d1a275cefd1ef99585e2276f1',
    'web/examples/rig-voorbeeld-op-je-foto-v1.mp4': '1f3a3ed5934ef4b91cf1f1aa912bd1ed4a58ab49d483f6f71e9bf7f56a3b452b',
    'android/app/src/main/res/raw/rig_voorbeeld_in_de_video.mp4': '8f5234d750701acd6e85cb906f1b06aeadab9dfd6e8baa17318e270bcba5c25c',
    'android/app/src/main/res/raw/rig_voorbeeld_op_je_foto.mp4': '1f3a3ed5934ef4b91cf1f1aa912bd1ed4a58ab49d483f6f71e9bf7f56a3b452b',
}


def approved_example(name, path):
    pinned = PUBLIC_EXAMPLE_MEDIA.get(name)
    return bool(pinned) and path.is_file() and hashlib.sha256(path.read_bytes()).hexdigest() == pinned


def main():
    paths = subprocess.check_output(['git', 'ls-files', '-z'], cwd=ROOT).decode().split('\0')
    findings = []
    for name in filter(None, paths):
        relative = Path(name)
        path = ROOT / relative
        if path.is_symlink():
            findings.append((name, 'tracked symlink'))
            continue
        if any(part in PRIVATE_DIRS or part.endswith('.app') for part in relative.parts):
            findings.append((name, 'runtime artifact'))
        if relative.name.startswith('.env') and relative.name != '.env.example':
            findings.append((name, 'environment file'))
        if relative.suffix.lower() in MEDIA_EXTENSIONS and not approved_example(name, path):
            findings.append((name, 'media must be generated from a synthetic fixture'))
        if not path.is_file():
            continue
        data = path.read_bytes()
        for category, pattern in PATTERNS.items():
            if pattern.search(data):
                findings.append((name, category))
    for name, category in findings:
        print(f'{name}: {category}', file=sys.stderr)
    if findings:
        return 1
    print('Tracked source guard passed; no matched credential or private runtime artifact.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
