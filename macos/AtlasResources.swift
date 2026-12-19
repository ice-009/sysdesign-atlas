import Foundation
import WebKit
import CryptoKit

enum AtlasLocation {
    static let home = URL(string: "atlas://app/index.html")!
    static let website = URL(string: "https://sysdesign-atlas.vercel.app")!

    static func isLocal(_ url: URL) -> Bool {
        url.scheme == home.scheme && url.host == home.host && url.port == nil
    }
}

private struct Curriculum: Decodable {
    let index: String
    let files: [String: String]

    struct Manifest: Decodable {
        let dataFile: String
        let digest: String
    }

    struct Index: Decodable {
        struct Topic: Decodable { let file: String }
        let topics: [Topic]
        let search: String
        let cards: String
    }

    static func digest(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    var dataFile: String {
        let hash = Self.digest(Data("window.ATLAS=\(index);\n".utf8))
        return "data.\(hash.prefix(10)).js"
    }

    static func read(_ data: Data) throws -> Curriculum {
        let snapshot = try JSONDecoder().decode(Curriculum.self, from: data)
        let index = try JSONDecoder().decode(Index.self, from: Data(snapshot.index.utf8))
        let paths = index.topics.map(\.file) + [index.search, index.cards]
        guard !index.topics.isEmpty, Set(paths) == Set(snapshot.files.keys),
              paths.allSatisfy({ $0.hasSuffix(".json") || ($0.hasPrefix("topics/") && $0.hasSuffix(".html")) })
        else { throw URLError(.cannotParseResponse) }
        return snapshot
    }
}

final class AtlasResources: NSObject, WKURLSchemeHandler, WKScriptMessageHandlerWithReply {
    private let root: URL
    private let cache: URL
    private var current: Curriculum?
    private var pending: Curriculum?
    private var updating = false

    init(root: URL) {
        self.root = root
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        cache = support.appendingPathComponent(Bundle.main.bundleIdentifier ?? "AtlasTests")
            .appendingPathComponent("curriculum.json")
        if let data = try? Data(contentsOf: cache) {
            current = try? Curriculum.read(data)
        }
    }

    func userContentController(
        _ controller: WKUserContentController, didReceive message: WKScriptMessage,
        replyHandler: @escaping (Any?, String?) -> Void
    ) {
        guard message.frameInfo.isMainFrame, let url = message.frameInfo.request.url,
              AtlasLocation.isLocal(url), url.path == AtlasLocation.home.path, !updating else {
            return replyHandler(nil, "Update unavailable")
        }
        updating = true
        Task { @MainActor in
            defer { updating = false }
            do {
                let manifest = try JSONDecoder().decode(Curriculum.Manifest.self, from: await fetch("curriculum.json"))
                let bundled = FileManager.default.fileExists(atPath: root.appendingPathComponent(manifest.dataFile).path)
                if current?.dataFile == manifest.dataFile {
                    return replyHandler(false, nil)
                }
                if current == nil && bundled { return replyHandler(false, nil) }
                guard manifest.digest.count == 64, manifest.digest.allSatisfy(\.isHexDigit) else {
                    throw URLError(.cannotParseResponse)
                }
                let data = try await fetch("curriculum.\(manifest.digest).json")
                guard Curriculum.digest(data) == manifest.digest else { throw URLError(.cannotDecodeContentData) }
                let snapshot = try Curriculum.read(data)
                guard snapshot.dataFile == manifest.dataFile else { throw URLError(.cannotParseResponse) }
                try FileManager.default.createDirectory(at: cache.deletingLastPathComponent(), withIntermediateDirectories: true)
                try data.write(to: cache, options: .atomic)
                pending = snapshot
                replyHandler(true, nil)
            } catch {
                replyHandler(nil, "Couldn’t check the website for new lessons.")
            }
        }
    }

    private func fetch(_ name: String) async throws -> Data {
        let url = AtlasLocation.website.appendingPathComponent("ipad/" + name)
        let request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
        let (data, response) = try await URLSession.shared.data(for: request)
        guard response.url == url, (response as? HTTPURLResponse)?.statusCode == 200 else {
            throw URLError(.badServerResponse)
        }
        return data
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
        // Switch the whole snapshot together, only when a fresh document loads.
        if url.path == "/index.html", let pending {
            current = pending
            self.pending = nil
        }
        let path = String(url.path.dropFirst())
        var replacement = current?.files[path]
        if path.hasPrefix("data."), path.hasSuffix(".js"), let current {
            replacement = "window.ATLAS=\(current.index);"
        }
        guard file.path.hasPrefix(root.path + "/"), let type = types[file.pathExtension],
              let data = replacement.map({ Data($0.utf8) }) ?? (try? Data(contentsOf: file, options: .mappedIfSafe)),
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
              (path == "/session" && ["POST", "DELETE"].contains(method)) || (path == "/sync" && method == "POST")
                || (path == "/explain" && method == "POST"),
              // An Explain request is a short passage plus its paragraph; sync batches can be large.
              let body = fields["body"], body.utf8.count <= (path == "/explain" ? 32 * 1024 : 4 * 1024 * 1024),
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
