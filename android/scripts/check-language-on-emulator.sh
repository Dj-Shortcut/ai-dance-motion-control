#!/usr/bin/env bash
# Boots a disposable emulator; deploys only to its explicit serial.
set -euo pipefail
apk=${1:?Pass the RIG test APK}
screens=${2:?Pass a directory for the captured screens}
sdk_tools="${ANDROID_HOME:?}/cmdline-tools/latest/bin"
export PATH="$ANDROID_HOME/platform-tools:$PATH"
export ANDROID_AVD_HOME
ANDROID_AVD_HOME=$(mktemp -d)
export ANDROID_SERIAL=emulator-5572
image='system-images;android-35;google_apis;x86_64'
mkdir -p "$screens"
"$sdk_tools/sdkmanager" --install 'emulator' 'platform-tools' "$image"
printf 'no\n' | "$sdk_tools/avdmanager" create avd -n rig_language_qa -k "$image" --device pixel_2
"$ANDROID_HOME/emulator/emulator" -avd rig_language_qa -port 5572 \
    -no-window -no-audio -no-boot-anim -no-snapshot -no-metrics -gpu swiftshader_indirect \
    >"$screens/emulator.log" 2>&1 &
emulator_pid=$!
trap 'kill "$emulator_pid" 2>/dev/null || true' EXIT
timeout 240 bash -c 'adb wait-for-device; until [[ $(adb shell getprop sys.boot_completed | tr -d "\r") == 1 ]]; do sleep 2; done'
adb shell wm dismiss-keyguard
adb install "$apk"

python3 - "$screens" <<'PY'
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path

screens = Path(sys.argv[1])
package = "dev.andyarijs.rig"

def adb(*args):
    return subprocess.check_output(["adb", *args], timeout=20)

def launch():
    adb("shell", "am", "force-stop", package)
    adb("shell", "am", "start", "-W", "-n", f"{package}/.MainActivity")
    # The opening animation covers the app for about three seconds and takes
    # the first tap to skip itself. Let it finish so that taps reach the app.
    time.sleep(4.5)

def find(*labels):
    deadline = time.monotonic() + 40
    while time.monotonic() < deadline:
        adb("shell", "uiautomator", "dump", "/data/local/tmp/rig-language.xml")
        tree = ET.fromstring(adb("exec-out", "cat", "/data/local/tmp/rig-language.xml"))
        for node in tree.iter("node"):
            if node.get("text") in labels:
                return node
        time.sleep(0.5)
    capture("failed")
    raise AssertionError(f"RIG did not display any of {labels}")

def tap(*labels):
    node = find(*labels)
    x1, y1, x2, y2 = map(int, re.findall(r"\d+", node.attrib["bounds"]))
    adb("shell", "input", "tap", str((x1 + x2) // 2), str((y1 + y2) // 2))

def capture(name):
    (screens / (name + ".png")).write_bytes(adb("exec-out", "screencap", "-p"))

launch()
tap("Language", "Taal", "Langue")
tap("Nederlands")
find("Maak een video")
capture("01-dutch")
tap("Taal")
find("English")
capture("02-language-picker")
tap("English")
find("Make a video")
find("Sign in")
capture("03-english")
launch()
find("Language")
find("Make a video")
capture("04-english-after-cold-start")
tap("Make a video")
find("Choose your files.")
print("Passed Dutch to English, cold start persisted English, and the next screen is accessible.")
PY

if [[ -n ${3:-} ]]; then
    adb install "$3"
    app_tests=dev.andyarijs.rig
    failed=0
    run_group() {
        local selector=$1 report=$2 expected=$3
        if ! adb shell am instrument -w -e class "$selector" dev.andyarijs.rig.test/androidx.test.runner.AndroidJUnitRunner | tee "$screens/$report.txt" ||
            ! grep -Fq "OK ($expected tests)" "$screens/$report.txt"; then
            echo "::error::Android instrumentation group $report failed"
            failed=1
        fi
    }
    run_group "$app_tests.ReferencePairLoginTest" reference-pair-login 8
    run_group "$app_tests.ReferencePairFlowTest" reference-pair-flows 8
    run_group "$app_tests.PromptEditFlowTest" prompt-edit-flows 3
    english_tests="$app_tests.EnglishWorkflowUiTest,$app_tests.ConfirmationFailureUiTest#englishVerificationErrorIsVisibleOnTheOpenPriceDialog,$app_tests.SubmissionRecoveryTest#englishRecoveryOpensTheQueuedVideoWithoutAnotherSubmission,$app_tests.SubmissionRecoveryTest#englishRecoveryOffersANewPriceWhenTheSubmissionWasCanceled"
    run_group "$english_tests" english-workflows 18
    screenshots=(
        english-pro-23s-advice english-pro-23s-choices english-select-files english-more-options
        english-crop english-placement english-reference-angles english-recast-scene english-test-code english-credit-receipt english-price-consent
        english-play-billing english-failed-video english-create-character english-review-photo
        english-edit-photo english-account english-privacy english-deletion-request english-deletion-receipt
        english-owner-price english-device-confirmation-error english-finished-preview english-report-video english-full-continuation english-empty-history english-queued
        english-recast-portrait english-history-status-unavailable english-history-status-restored
    )
    for screen in "${screenshots[@]}"; do
        # A missing run-as file can return an error string on stdout while adb succeeds.
        if adb shell run-as dev.andyarijs.rig test -s "cache/$screen.png"; then
            adb exec-out run-as dev.andyarijs.rig cat "cache/$screen.png" > "$screens/$screen.png"
        fi
    done
    python3 - "$screens" "${screenshots[@]}" <<'PYIMAGES' || failed=1
from pathlib import Path
import sys

for name in sys.argv[2:]:
    file = Path(sys.argv[1]) / (name + ".png")
    with file.open("rb") as image:
        if image.read(8) != b"\x89PNG\r\n\x1a\n":
            raise ValueError("Invalid screenshot: " + str(file))
PYIMAGES
    media_tests=dev.andyarijs.rig.media.RigMediaInstrumentationTest
    ui_tests=dev.andyarijs.rig.media.RigNativeUiTest
    selected="$ui_tests#leavingWhileOwnVideoPlaysSelectsTheDisplayedMoment,$media_tests#croppedVideoReferencePreviewMatchesTheSealedJpeg,$media_tests#phonePhotoAppliesExifRotationBeforeCropAndStripsMetadata,$app_tests.RecastReferenceRecoveryTest#historyRestoresTheFailedJobsFrameAndClipAfterRestartAndSkipsUnchangedUpload"
    run_group "$selected,$media_tests#pairThreeSecondsKeepsTheLastSelectedFrameAndNeverTheNextFrame" reference-tests 5
    selected="$app_tests.LocalizedServerMessagesTest,$app_tests.RigAccountRequestsUiTest#privacyIsAvailableBeforeLoginAndOpensOnlyThePublishedRigPrivacyPage"
    run_group "$selected" privacy-and-message-tests 7
    selected="$app_tests.CustomerProviderCopyUiTest,$app_tests.OwnerBalanceUiTest,$app_tests.OwnerPlayLicenseUiTest"
    run_group "$selected" customer-and-owner-copy 11
    exit "$failed"
fi
