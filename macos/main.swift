import AppKit
import WebKit

final class AtlasApp: NSObject, NSApplicationDelegate {
    private var reader: AtlasWindow!

    func applicationDidFinishLaunching(_ notification: Notification) {
        let resources = Bundle.main.resourceURL!.appendingPathComponent("Atlas")
        reader = AtlasWindow(resources: resources)
        makeMenus()
        showReader()
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldHandleReopen(_ app: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showReader()
        return true
    }

    @objc private func showReader() {
        reader.window.makeKeyAndOrderFront(nil)
    }

    @objc private func openSettings() {
        showReader()
        reader.webView.evaluateJavaScript("window.Atlas?.go('#/settings')")
    }

    private func makeMenus() {
        let bar = NSMenu()
        let app = addMenu("SysDesign Atlas", to: bar)
        app.addItem(withTitle: "About SysDesign Atlas", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(withTitle: "Settings…", action: #selector(openSettings), keyEquivalent: ",").target = self
        app.addItem(.separator())
        app.addItem(withTitle: "Hide SysDesign Atlas", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h").keyEquivalentModifierMask = [.command, .option]
        app.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(withTitle: "Quit SysDesign Atlas", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

        let edit = addMenu("Edit", to: bar)
        for (title, action, key) in [
            ("Undo", "undo:", "z"), ("Redo", "redo:", "Z"),
            ("Cut", "cut:", "x"), ("Copy", "copy:", "c"), ("Paste", "paste:", "v"),
            ("Select All", "selectAll:", "a"),
        ] {
            edit.addItem(withTitle: title, action: Selector(action), keyEquivalent: key)
        }

        let window = addMenu("Window", to: bar)
        window.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        window.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        window.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        window.addItem(.separator())
        window.addItem(withTitle: "Show Reader", action: #selector(showReader), keyEquivalent: "0").target = self
        NSApp.windowsMenu = window
        NSApp.mainMenu = bar
    }

    private func addMenu(_ name: String, to bar: NSMenu) -> NSMenu {
        let menu = NSMenu(title: name)
        let item = NSMenuItem()
        item.submenu = menu
        bar.addItem(item)
        return menu
    }
}

let app = NSApplication.shared
let delegate = AtlasApp()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
