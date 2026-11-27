# CodeQL coverage and staged advanced setup

## Observed state, 26 November 2026

The authenticated GitHub API and repository tool-status page were checked. This
is the state before activating the new workflow, not a claim that it has run.

| Configuration | Latest main result | Actual coverage/problem |
| --- | --- | --- |
| Actions | Successful, `5e459f4` | 4/4 files |
| JavaScript/TypeScript | Successful, `5e459f4` | JavaScript 425/425 and HTML 5/5 |
| Java/Kotlin | Successful, `5e459f4` | Java 28/28; **Kotlin 0/43** |
| Swift | Failed, `f577e8a5`, 7 November | Autobuild found no Xcode project/workspace or Swift package |

The current default-setup detail page reports **one configuration with an
error**. It does not currently reproduce the reported wording about two missing
configurations. Kotlin's successful Java-only result is nevertheless a real
coverage gap. Its diagnostics explicitly say `build-mode: none`; GitHub
documents that this mode does not analyze Kotlin. The Swift failure is old, but
the Swift source still exists and currently has no successful replacement scan.

Before this PR, main had no tracked or previously removed
`.github/workflows/codeql*.yml` in its available Git history. GitHub's active
workflow is generated
by **default setup**, `dynamic/github-code-scanning/codeql`. Its current Actions,
Java/Kotlin and JavaScript/TypeScript analyses completed without errors or
warnings on main at 04:53–04:54 UTC on 26 November. The historical analyses also
contain `:upload` records from default-setup initialization; these are not
evidence of deleted workflow files. No alerts or configurations were deleted.

Evidence:

- [Repository tool status](https://github.com/Dj-Shortcut/ai-dance-motion-control/security/code-scanning/tools/CodeQL/status)
- [Current default setup](https://github.com/Dj-Shortcut/ai-dance-motion-control/security/code-scanning/tools/CodeQL/status/configurations/automatic)
- [Latest successful default-setup run](https://github.com/Dj-Shortcut/ai-dance-motion-control/actions/runs/45757974565)
- [Historical Swift error](https://github.com/Dj-Shortcut/ai-dance-motion-control/security/code-scanning/tools/CodeQL/status/configurations/automatic/caee91a30f15ce8ea3b2709a68f7ab1683411f103ad10c6fb37edf272219db42)

## Prepared correction

[The advanced workflow](../.github/workflows/codeql.yml) preserves scanning for
Actions and JavaScript/TypeScript and adds explicit compilation for both native
apps. Android uses Java 17 and the existing pinned Gradle wrapper. Compilation
includes Kotlin application, unit-test and instrumentation-test sources, with
build caching disabled and tasks rerun, so a reused compiler output cannot
silently bypass extraction. Swift uses the actual `macos/build.sh` and
`macos/test.sh` scripts on macOS instead of asking autobuild to find a project
that does not exist.

The Android scan can bootstrap downloaded dependencies from the repository's
existing main/Android Gradle cache. This consumer always reads caches and never
writes them; its archive paths match the trusted producer's cache version.
Because that manifest can also restore compiled scripts or transforms, a tested
mandatory guard removes every cache entry except `caches/modules-2` with downloads
before CodeQL initialization or any Gradle invocation. The wrapper
distribution retains its pinned SHA-256. An empty cache still proceeds to the
full build; Maven throttling remains a real failure, never a skipped compilation.

All four matrix entries use CodeQL v4 pinned to a commit, the existing default
query suite and stable language categories. This workflow does not deploy, use
provider credentials, sign with a release key, or generate a paid video.

It is deliberately **staged off** behind the repository variable
`RIG_CODEQL_ADVANCED_ENABLED == 'true'`. While this variable is absent or false,
the job is skipped and existing default setup continues. A skipped job is not
proof of scanning or of a successful repair.

### Preserve retained Java coverage

The first advanced scan on main `67e2e82` successfully scanned **43/43 Kotlin
files**. Its downloaded file report also revealed **0/28 Java files**: these are
retained Android Browser Helper Play Billing sources and their tests under
`android/third_party/android-browser-helper-playbilling`, which the current
native Android `settings.gradle` does not include in the `:app` build. Default
setup previously scanned those sources without compiling them.

The separate `CodeQL (legacy Java)` job retains that Java-only `build-mode:
none` scan, restricted to the legacy directory using the supported `paths`
configuration. Its `source-root` stays at the repository root (`.`), matching
the analyzer's default `checkout_path`. This preserves canonical paths such as
`android/third_party/android-browser-helper-playbilling/src/main/java/...` in
the file report. The first successful legacy scan used a subtree source root
and reported `src/main/java/...` paths; a green job alone was insufficient to
accept that path mapping. Its `/language:java-legacy`
category and check name are distinct from the compiled Kotlin job, so its
results cannot overwrite the native app's extraction results. Kotlin and Swift
continue to compile under CodeQL. No sources are deleted or hidden to raise the
coverage percentage.

The pinned official [CodeQL init action](https://github.com/github/codeql-action/blob/915412ff23e8b7659517e607487dbeae018f2934/init/action.yml)
supports `source-root`, `languages` and `build-mode`; `none` analyzes Java only.
The same pinned action's [configuration schema](https://github.com/github/codeql-action/blob/915412ff23e8b7659517e607487dbeae018f2934/src/db-config-schema.json)
defines `paths` as an array of strings. GitHub supports these filters for
compiled languages analyzed without a build, including Java.
Accept this follow-up only after its Java report recovers the previously scanned
28 canonical repository paths and the existing Kotlin, Swift, Actions and JavaScript jobs remain
successful. A green workflow or a new category alone does not prove this.

## Local validation

The staged workflow passes `actionlint`. The existing `./macos/build.sh`
completed locally and `./macos/test.sh` passed all **58 offline tests** on
26 November. The `macos/` tree in this PR is byte-for-byte identical to the
already validated release source `043eae8`; this PR changes no application
source. These checks establish that the explicit Swift commands are valid.
They do not establish successful CodeQL extraction, which must be checked in
the first advanced run. No paid generation or provider request was made.

## Coordinated activation and acceptance

Changing the repository's scanning settings needs a separately approved
cutover; adding the file alone does not activate the repair. Do not disable
default setup, create the enable variable or remove historical results as part
of a normal source publication.

1. Merge the reviewed workflow with its enable variable still absent or false,
   preserving any newer security fixes on main. Verify it is present on the
   default branch before attempting `workflow_dispatch`, which GitHub requires.
   Confirm default setup finishes a scan of that exact main commit while the
   staged job is skipped. Record the commit and default-run URL, and briefly
   pause new merges/publications until the replacement scan is accepted.
2. After approval, use GitHub's **Switch to advanced** flow, then set the single
   repository variable `RIG_CODEQL_ADVANCED_ENABLED` to `true` and immediately
   dispatch this workflow on that exact main commit. Do not enable advanced
   uploads while default setup is still active.
3. Verify all four language jobs finish successfully. Inspect the tool-status
   file report: Kotlin production files must be scanned, Swift app sources must
   be scanned, and Actions/JavaScript coverage must remain present. Check any
   warnings and results before treating this as complete. Unit/build success
   alone does not establish CodeQL extraction coverage.
4. Verify a pull-request run also produces all four language analyses. If merge
   protection names specific old checks, migrate those requirements only after
   the replacement checks have completed; do not weaken protection to pass a
   release.
5. If the initial advanced run fails, keep the failed evidence, pause the
   cutover, turn the staged variable off and restore the existing default
   setup. Confirm its replacement scan completes. Do not delete alerts or old
   configurations to make the status appear green.

Default setup disables advanced CodeQL workflows and blocks their result
uploads. Both upload pipelines therefore cannot run concurrently. The short
switch/initial-run interval is controlled by holding main at the already scanned
commit, retaining the existing results, and not publishing new changes until the
replacement succeeds. This does not retroactively give the old Kotlin/Swift
files coverage they lacked.

References:

- [GitHub: compiled languages and build modes](https://docs.github.com/en/code-security/how-tos/find-and-fix-code-vulnerabilities/manage-your-configuration/codeql-for-compiled-languages)
- [GitHub: path filters for analysis without a build](https://docs.github.com/en/code-security/reference/code-scanning/workflow-configuration-options#specifying-directories-to-scan)
- [GitHub: configure advanced setup](https://docs.github.com/en/code-security/how-tos/find-and-fix-code-vulnerabilities/configure-code-scanning/configuring-advanced-setup-for-code-scanning)
- [GitHub: use the tool-status page](https://docs.github.com/en/code-security/how-tos/find-and-fix-code-vulnerabilities/manage-your-configuration/use-the-tools-status-page-for-code-scanning)
- [GitHub: default setup overrides advanced workflows](https://docs.github.com/en/code-security/reference/code-scanning/troubleshoot-analysis-errors/two-codeql-workflows)
- [GitHub: manually running a workflow](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)
