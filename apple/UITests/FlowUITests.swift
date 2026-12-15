import XCTest

final class FlowUITests: XCTestCase {
    #if os(macOS)
    @MainActor
    func testFileSheetsCanBeOpenedAndCancelled() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launch()
        for id in ["photo", "motion"] {
            let button = app.buttons[id].firstMatch
            XCTAssertTrue(button.waitForExistence(timeout: 10))
            button.click()
            let sheet = app.sheets.firstMatch
            XCTAssertTrue(sheet.waitForExistence(timeout: 8))
            app.typeKey(.escape, modifierFlags: [])
            XCTAssertTrue(sheet.waitForNonExistence(timeout: 5))
            XCTAssertFalse(app.buttons["primaryAction"].firstMatch.isEnabled)
        }
    }
    #endif

    @MainActor
    func testLanguageChoices() {
        let app = XCUIApplication()
        for (locale, title) in [("en", "Choose photo"), ("fr", "Choisir une photo")] {
            app.launchArguments = ["-rig.demo.language", locale]
            app.launch()
            let photo = app.buttons["photo"].firstMatch
            XCTAssertTrue(photo.waitForExistence(timeout: 10))
            #if os(macOS)
            XCTAssertTrue([photo.title, photo.label].contains(title))
            #else
            XCTAssertEqual(photo.label, title)
            #endif
            app.terminate()
        }
    }

    @MainActor
    func testLocalVideoFlow() {
        continueAfterFailure = false
        #if os(iOS)
        XCUIDevice.shared.orientation = .portrait
        #endif
        let app = XCUIApplication()
        app.launchArguments = ["-rig.demo.language", "nl"]
        app.launch()

        let primary = app.buttons["primaryAction"].firstMatch
        let sample = app.buttons["loadSample"].firstMatch
        let consent = app.buttons["consent"].firstMatch

        func waitForAction(enabled: Bool) {
            XCTAssertTrue(primary.waitForExistence(timeout: 10))
            let state = NSPredicate(format: "isEnabled == %@", NSNumber(value: enabled))
            wait(for: [XCTNSPredicateExpectation(predicate: state, object: primary)], timeout: 15)
        }

        func press(_ button: XCUIElement) {
            XCTAssertTrue(button.waitForExistence(timeout: 10))
            let scroll = app.scrollViews.firstMatch
            for _ in 0..<3 {
                if button.isHittable || !scroll.exists { break }
                #if os(macOS)
                scroll.scroll(byDeltaX: 0, deltaY: -320)
                #else
                scroll.swipeUp()
                #endif
            }
            XCTAssertTrue(button.isHittable, "Cannot reach \(button.identifier)")
            #if os(macOS)
            button.click()
            #else
            button.tap()
            #endif
        }

        func capture(_ name: String) {
            let attachment = XCTAttachment(screenshot: app.windows.firstMatch.screenshot())
            attachment.name = name
            attachment.lifetime = .keepAlways
            add(attachment)
        }

        waitForAction(enabled: false)
        XCTAssertTrue(sample.waitForExistence(timeout: 10))
        capture("01 Start")
        press(sample)
        waitForAction(enabled: true)
        capture("02 Inputs")
        press(app.buttons["crop-photo"].firstMatch)
        press(app.buttons["applyCrop"].firstMatch)
        press(primary)

        XCTAssertTrue(app.buttons["back"].firstMatch.waitForExistence(timeout: 10))
        waitForAction(enabled: true)
        capture("03 Choose")
        press(primary)

        XCTAssertTrue(consent.waitForExistence(timeout: 10))
        waitForAction(enabled: false)
        capture("04 Confirm")
        press(consent)
        waitForAction(enabled: true)
        press(primary)

        XCTAssertTrue(app.staticTexts["resultReady"].firstMatch.waitForExistence(timeout: 20))
        waitForAction(enabled: true)
        capture("05 Result")
        press(primary)
        XCTAssertTrue(sample.waitForExistence(timeout: 10))
        waitForAction(enabled: false)
    }
}
