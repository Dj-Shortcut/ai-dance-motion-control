# Android release optimization — local candidate 0.2.12 (14)

Measured on 26 November 2026. These results describe an **unsigned local AAB**,
not a Play upload, an installed release or approval by Google.

The release uses AGP 8.11.1 / R8 8.11.18, full-mode code shrinking,
optimization and obfuscation, plus standard resource shrinking. It adds no
application-wide keep rules. Package, minimum SDK, target SDK, ABIs, signing
configuration, App Links and permissions are unchanged.

| Actual bundle measurement | Previous local 0.2.11 (13) | Candidate 0.2.12 (14) |
| --- | ---: | ---: |
| Uncompressed DEX bytes | 33,373,404 | 5,504,524 |
| DEX files | 4 | 1 |
| R8 full mode | Off | On |

DEX bytes decreased by **83.51%**. The baseline is the prior local build; the
candidate also includes the separately reviewed billing-recovery changes.
The official Android CLI reports the candidate's package/version correctly,
`r8DexChecksumStatus: EXACT_MATCH`, full mode enabled and
`R8_RESOURCE_OPTIMIZATION_STATUS_STANDARD`. Its mapping obfuscation ratio is
0.97126436. The artifact checker additionally verifies all three R8 optimization
flags, 211 obfuscated RIG classes, removed-code/resource reports and that the
saved mapping matches the AAB byte for byte.

The bundle preserves `libxeno_native.so.sym` for arm64-v8a, armeabi-v7a, x86 and
x86_64. `libandroidx.graphics.path.so` arrives without debug symbols for these
ABIs; this build cannot recreate unavailable third-party symbols. The existing
native libraries/ABIs remain included and match the prior local bundle byte for
byte.

## Validation

- `assembleDebug`, `bundleRelease`, `lintRelease`, `testDebugUnitTest`,
  `testReleaseUnitTest` and `compileDebugAndroidTestKotlin`: the final incremental
  invocation succeeded in 4m31s, after the refund-recovery correction.
- Both unit variants: 89 tests each; no failures, errors or skipped tests.
- Release lint: no errors/fatals; 35 nonfatal warnings. These include dependency
  update suggestions, style/resource suggestions and an existing
  `CredentialManagerMisuse` warning about explicit `NoCredentialException`
  handling. No blanket suppression was added.
- `compileDebugAndroidTestKotlin` compiles the credited/refunded wallet-recovery
  instrumentation cases; it does not execute them on a device.
- Artifact-verifier regressions: 12 passed. The checker also passed against the
  actual built AAB and saved diagnostics.

The output paths and commands are in [the Android README](../android/README.md#release-optimalisatie).
Keep the matching diagnostics with any released bundle; CI's artifact retention
is only seven days.

Unsigned AAB SHA-256:
`8f715261501bbf80f1f1bae9ca9f61abcc8eadd7ab748c545286f9b3466036bd`

Matching `mapping.txt` SHA-256:
`4fb8c701b05d7baf9dbffeddf754dda9a761874999f04f7572982b9f67bb8259`

The local output directory also contains `release-inputs.json` (119 source
files captured before the final build and verified unchanged afterward),
`release-optimization.json`, `android-cli-optimization.json` and
`release-validation.json`. These sidecars bind this build's source inputs,
artifact hashes and checks. They exclude ignored SDK and signing files.

## Linux CI native toolchain

The first Linux CI run built and linted the app and passed both unit variants,
but Gradle reported that it could not strip either native library. The strict
artifact check then rejected the AAB because it contained no native symbols.
The successful local build had NDK `27.0.12077973` installed, the documented
default for the pinned AGP 8.11.1. CI now explicitly installs that same official
SDK package and checks its `llvm-strip`, `llvm-objcopy` and `llvm-nm` before
building. It does not depend on whichever NDKs a hosted runner image includes.

The artifact check remains unchanged and must validate the rebuilt AAB and its
matching diagnostics. This does not manufacture unavailable symbols for the
already stripped `libandroidx.graphics.path.so`, or establish device acceptance.
See [AGP compatibility](https://developer.android.com/build/releases/agp-8-11-0-release-notes)
and [NDK installation](https://developer.android.com/studio/projects/install-ndk).

## Remaining acceptance

Use the final Play-signed optimized build to check startup, ChatGPT sign-in and
return, session/process recovery, passkey confirmation, Google purchase and
receipt recovery, large-photo/4K-clip preparation, result playback and saving.
No device, purchase or Fal generation was used for the measurements above.
Real purchases/generations require a separately approved bounded test.

Official references, checked 26 November 2026:
[R8 setup](https://developer.android.com/topic/performance/app-optimization/enable-app-optimization),
[DEX metrics](https://developer.android.com/google/play/vitals/code-optimization),
[native symbols](https://developer.android.com/build/include-native-symbols).
