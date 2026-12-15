import XCTest

final class AccountUITests: XCTestCase {
    @MainActor
    func testOpeningAccountDoesNotStartSignInOrDiscardLocalDemo() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-rig.demo.language", "nl"]
        app.launch()
        func press(_ id: String) {
            let item = app.buttons[id].firstMatch
            XCTAssertTrue(item.waitForExistence(timeout: 12))
            #if os(macOS)
            item.click()
            #else
            item.tap()
            #endif
        }
        press("loadSample")
        XCTAssertTrue(app.buttons["crop-photo"].firstMatch.waitForExistence(timeout: 15))
        press("account")
        let login = app.buttons["startAccount"].firstMatch
        XCTAssertTrue(login.waitForExistence(timeout: 10))
        XCTAssertTrue(login.isEnabled)
        XCTAssertTrue(login.isHittable)
        let shot = XCTAttachment(screenshot: app.windows.firstMatch.screenshot())
        shot.name = "06 Account"
        shot.lifetime = .keepAlways
        add(shot)
        press("closeAccount")
        XCTAssertTrue(login.waitForNonExistence(timeout: 5))
        XCTAssertTrue(app.buttons["primaryAction"].firstMatch.isEnabled)
        XCTAssertTrue(app.buttons["crop-motion"].firstMatch.exists)
    }

    @MainActor
    func testManualReturnFieldRejectsWrongLinkAndAllowsRetry() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-rig.demo.language", "nl", "-rig-test-return-form"]
        app.launch()
        func press(_ item: XCUIElement) {
            XCTAssertTrue(item.waitForExistence(timeout: 10))
            let ready = NSPredicate(format: "isHittable == true")
            wait(for: [XCTNSPredicateExpectation(predicate: ready, object: item)], timeout: 5)
            #if os(macOS)
            item.click()
            #else
            item.tap()
            #endif
        }
        press(app.buttons["account"].firstMatch)
        press(app.buttons["startAccount"].firstMatch)
        let field = app.secureTextFields["returnAddress"].firstMatch
        let finish = app.buttons["finishSignIn"].firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        XCTAssertTrue(field.isHittable)
        XCTAssertFalse(finish.isEnabled)
        let shot = XCTAttachment(screenshot: app.windows.firstMatch.screenshot())
        shot.name = "07 Return link"
        shot.lifetime = .keepAlways
        add(shot)
        press(field)
        field.typeText("invalid")
        XCTAssertTrue(finish.isEnabled)
        #if os(iOS)
        if !finish.isHittable {
            app.scrollViews.firstMatch.swipeUp()
        }
        #endif
        press(finish)
        XCTAssertTrue(app.descendants(matching: .any)["accountIssue"].firstMatch.waitForExistence(timeout: 5))
        XCTAssertFalse(finish.isEnabled)
        XCTAssertTrue(field.exists)
        press(field)
        field.typeText("retry")
        XCTAssertTrue(finish.isEnabled)
        press(app.buttons["closeAccount"].firstMatch)
        XCTAssertTrue(field.waitForNonExistence(timeout: 5))
        press(app.buttons["account"].firstMatch)
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        XCTAssertFalse(finish.isEnabled)
    }
}
