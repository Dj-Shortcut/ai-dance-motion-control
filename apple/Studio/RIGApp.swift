import SwiftUI

@main
struct RIGApp: App {
    var body: some Scene {
        #if os(macOS)
        Window("RIG Motion Studio", id: "studio") {
            StudioView()
                .frame(minWidth: 510, minHeight: 540)
        }
        .defaultSize(width: 710, height: 740)
        .windowResizability(.contentMinSize)
        #else
        WindowGroup {
            StudioView()
        }
        #endif
    }
}
