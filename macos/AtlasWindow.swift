import AppKit
import WebKit

final class AtlasWindow: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    let window: NSWindow
    let webView: WKWebView
    private var downloads: [ObjectIdentifier: URL] = [:]

    init(resources: URL) {
        let config = WKWebViewConfiguration()
        let content = AtlasResources(root: resources)
        config.setURLSchemeHandler(content, forURLScheme: "atlas")
        config.userContentController.addScriptMessageHandler(content, contentWorld: .page, name: "curriculum")
        config.userContentController.addScriptMessageHandler(AtlasSync(), contentWorld: .page, name: "atlasSync")
        config.userContentController.addUserScript(WKUserScript(
            source: "Object.defineProperty(window, 'ATLAS_PLATFORM', { value: 'macOS' });",
            injectionTime: .atDocumentStart, forMainFrameOnly: true
        ))
        webView = WKWebView(frame: .zero, configuration: config)
        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1200, height: 800),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered, defer: false
        )
        super.init()
        window.title = "SysDesign Atlas"
        window.contentMinSize = NSSize(width: 480, height: 420)
        window.isReleasedWhenClosed = false
        window.tabbingMode = .disallowed
        window.contentView = webView
        window.center()
        window.setFrameAutosaveName("AtlasReader")
        window.initialFirstResponder = webView
        webView.navigationDelegate = self
        webView.uiDelegate = self
        loadHome()
    }

    func loadHome() {
        webView.load(URLRequest(url: AtlasLocation.home))
    }

    func webView(
        _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        if action.shouldPerformDownload && url.absoluteString.hasPrefix("blob:atlas://app/") {
            return decisionHandler(.download)
        }
        if AtlasLocation.isLocal(url) && url.path == AtlasLocation.home.path {
            return decisionHandler(.allow)
        }
        if action.navigationType == .linkActivated || action.targetFrame == nil {
            if AtlasLocation.isLocal(url), url.path == "/signup" {
                NSWorkspace.shared.open(AtlasLocation.website.appendingPathComponent("signup"))
            } else if ["https", "http", "mailto"].contains(url.scheme ?? "") {
                NSWorkspace.shared.open(url)
            }
        }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        loadHome()
    }

    func webView(
        _ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void
    ) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.beginSheetModal(for: window) { result in
            completionHandler(result == .OK ? panel.urls : nil)
        }
    }

    func webView(
        _ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void
    ) {
        alert(message).beginSheetModal(for: window) { _ in completionHandler() }
    }

    func webView(
        _ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void
    ) {
        let dialog = alert(message)
        dialog.addButton(withTitle: "Cancel")
        dialog.beginSheetModal(for: window) { result in
            completionHandler(result == .alertFirstButtonReturn)
        }
    }

    func download(
        _ download: WKDownload, decideDestinationUsing response: URLResponse,
        suggestedFilename: String, completionHandler: @escaping (URL?) -> Void
    ) {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
            let name = URL(fileURLWithPath: suggestedFilename).lastPathComponent
            let file = folder.appendingPathComponent(name.isEmpty || name == "." || name == ".." ? "Atlas Export" : name)
            downloads[ObjectIdentifier(download)] = file
            completionHandler(file)
        } catch {
            completionHandler(nil)
            alert("Couldn’t prepare the export.").beginSheetModal(for: window)
        }
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let file = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = file.lastPathComponent
        panel.canCreateDirectories = true
        panel.beginSheetModal(for: window) { [self] result in
            defer { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
            guard result == .OK, let destination = panel.url else { return }
            do {
                try Data(contentsOf: file).write(to: destination, options: .atomic)
            } catch {
                alert("Couldn’t save the export.").beginSheetModal(for: window)
            }
        }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        guard let file = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
        alert("Couldn’t export the file.").beginSheetModal(for: window)
    }

    private func alert(_ message: String) -> NSAlert {
        let dialog = NSAlert()
        dialog.messageText = "SysDesign Atlas"
        dialog.informativeText = message
        dialog.addButton(withTitle: "OK")
        return dialog
    }
}
