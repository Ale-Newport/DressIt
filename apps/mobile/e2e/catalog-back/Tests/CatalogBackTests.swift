import XCTest

// Run on a signed-in DressIt QA simulator in Spanish with the staging API.
final class CatalogBackTests: XCTestCase {
  @MainActor func testBackAfterClosingNikeOffer() throws {
    continueAfterFailure = false
    let app = XCUIApplication(bundleIdentifier: "com.dressit.app")
    app.launchArguments = ["-AppleLanguages", "(es)", "-AppleLocale", "es_ES"]
    app.launch()
    func element(_ id: String) -> XCUIElement {
      app.descendants(matching: .any).matching(identifier: id).firstMatch
    }
    let store = element("tab-descubrir")
    let nike = element("shop-brand-Nike")
    XCTAssertTrue(store.waitForExistence(timeout: 15))
    XCTAssertTrue(element("tab-home").waitForExistence(timeout: 10))
    store.tap()
    XCTAssertTrue(nike.waitForExistence(timeout: 12))
    for run in 1...5 {
      nike.tap()
      let offer = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'offer-'")).firstMatch
      XCTAssertTrue(offer.waitForExistence(timeout: 20))
      // First visit includes cold images. Repeat the two filter changes from DRESSIT-1.
      sleep(run == 1 ? 7 : 2)
      let filter = element("shop-new-only")
      filter.tap()
      sleep(2)
      filter.tap()
      XCTAssertTrue(offer.waitForExistence(timeout: 15))
      sleep(2)
      offer.tap()
      let available = app.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] 'Disponible'")).firstMatch
      XCTAssertTrue(available.waitForExistence(timeout: 18))
      app.buttons["Cerrar"].firstMatch.tap()
      sleep(1)
      let back = app.navigationBars.buttons.firstMatch
      XCTAssertTrue(back.isHittable)
      // Include XCTest's wait for the UI to become responsive in the budget.
      let start = ProcessInfo.processInfo.systemUptime
      back.tap()
      XCTAssertTrue(nike.waitForExistence(timeout: 4))
      XCTAssertTrue(nike.isHittable)
      let elapsed = ProcessInfo.processInfo.systemUptime - start
      print("CATALOG_BACK_SECONDS", run, elapsed)
      XCTAssertLessThan(elapsed, 5)
    }
  }
}
