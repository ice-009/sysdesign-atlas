import Foundation
import WebKit

enum AtlasLocation {
    static let home = URL(string: "atlas://app/index.html")!
    static let website = URL(string: "https://sysdesign-atlas.vercel.app")!

    static func isLocal(_ url: URL) -> Bool {
        url.scheme == home.scheme && url.host == home.host && url.port == nil
    }
}

final class AtlasResources: NSObject, WKURLSchemeHandler {
    private let root: URL

    init(root: URL) {
        self.root = root
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, AtlasLocation.isLocal(url),
              task.request.httpMethod == "GET",
              let response = resource(for: url) else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        task.didReceive(response.0)
        task.didReceive(response.1)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}

    private func resource(for url: URL) -> (HTTPURLResponse, Data)? {
        let file = root.appendingPathComponent(url.path).standardizedFileURL
        let types = [
            "html": "text/html; charset=utf-8",
            "js": "text/javascript; charset=utf-8",
            "css": "text/css; charset=utf-8",
            "json": "application/json",
            "png": "image/png",
            "webmanifest": "application/manifest+json",
        ]
        guard file.path.hasPrefix(root.path + "/"), let type = types[file.pathExtension],
              let data = try? Data(contentsOf: file, options: .mappedIfSafe),
              let response = HTTPURLResponse(
                url: url, statusCode: 200, httpVersion: nil, headerFields: [
                    "Content-Type": type,
                    "Content-Length": String(data.count),
                    "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; object-src 'none'; base-uri 'none'",
                ]
              ) else { return nil }
        return (response, data)
    }
}

final class AtlasSync: NSObject, WKScriptMessageHandlerWithReply, URLSessionTaskDelegate {
    private lazy var session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.timeoutIntervalForRequest = 30
        config.timeoutIntervalForResource = 35
        return URLSession(configuration: config, delegate: self, delegateQueue: nil)
    }()

    func userContentController(
        _ controller: WKUserContentController, didReceive message: WKScriptMessage,
        replyHandler: @escaping (Any?, String?) -> Void
    ) {
        guard message.frameInfo.isMainFrame, let origin = message.frameInfo.request.url,
              AtlasLocation.isLocal(origin), origin.path == AtlasLocation.home.path,
              let fields = message.body as? [String: String],
              let path = fields["path"], let method = fields["method"],
              (path == "/session" && ["POST", "DELETE"].contains(method)) || (path == "/sync" && method == "POST"),
              let body = fields["body"], body.utf8.count <= 4 * 1024 * 1024,
              let authorization = fields["authorization"], authorization.utf8.count <= 1024,
              !authorization.contains(where: { $0.isNewline }) else {
            replyHandler(nil, "Invalid Atlas sync request.")
            return
        }

        var request = URLRequest(url: AtlasLocation.website.appendingPathComponent("api/ipad" + path))
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if !authorization.isEmpty { request.setValue(authorization, forHTTPHeaderField: "Authorization") }
        if method == "POST" { request.httpBody = Data(body.utf8) }
        session.dataTask(with: request) { data, response, _ in
            DispatchQueue.main.async {
                guard let response = response as? HTTPURLResponse, (200..<600).contains(response.statusCode),
                      !(300..<400).contains(response.statusCode), let data,
                      let body = String(data: data, encoding: .utf8) else {
                    replyHandler(nil, "Couldn’t reach your Atlas account. Try again when you’re online.")
                    return
                }
                replyHandler(["status": response.statusCode, "body": body], nil)
            }
        }.resume()
    }

    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
    ) {
        completionHandler(nil)
    }
}
