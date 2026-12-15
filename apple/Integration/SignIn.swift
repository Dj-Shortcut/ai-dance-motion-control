import Foundation

// Only compiled by check-signin.sh. A private pipe to the fixture replaces
// both the browser and the network. Nothing is injected into the app target.
private struct Packet: Codable {
    let url: String
    let method: String
    var bearer: String? = nil
    var body: Data? = nil
}

private struct Reply: Decodable {
    let status: Int
    let body: Data
}

private enum Check: Error { case transport, consent, account, logout }

private func exchange(_ message: Packet) throws -> Reply {
    guard isatty(STDOUT_FILENO) == 0, isatty(STDIN_FILENO) == 0 else { throw Check.transport }
    var data = try JSONEncoder().encode(message)
    data.append(10)
    try FileHandle.standardOutput.write(contentsOf: data)
    guard let line = readLine() else { throw Check.transport }
    return try JSONDecoder().decode(Reply.self, from: Data(line.utf8))
}

private final class OfflinePipe: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        do {
            guard let url = request.url, let method = request.httpMethod else { throw Check.transport }
            var body = request.httpBody
            if body == nil, let stream = request.httpBodyStream {
                stream.open()
                defer { stream.close() }
                var buffer = [UInt8](repeating: 0, count: 2048)
                var bytes = Data()
                while true {
                    let n = stream.read(&buffer, maxLength: buffer.count)
                    guard n >= 0, bytes.count + n <= 2048 else { throw Check.transport }
                    if n == 0 { break }
                    bytes.append(contentsOf: buffer.prefix(n))
                }
                body = bytes
            }
            let response = try exchange(Packet(url: url.absoluteString, method: method,
                bearer: request.value(forHTTPHeaderField: "Authorization"), body: body))
            guard let http = HTTPURLResponse(url: url, statusCode: response.status,
                httpVersion: nil, headerFields: ["Content-Type": "application/json"]) else { throw Check.transport }
            client?.urlProtocol(self, didReceive: http, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: response.body)
            client?.urlProtocolDidFinishLoading(self)
        } catch { client?.urlProtocol(self, didFailWithError: Check.transport) }
    }
}

@main
struct SignInProbe {
    @MainActor static func run() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [OfflinePipe.self]
        let model = AccountModel(api: AccountAPI(configuration: config))
        for automatic in [true, false] {
            guard let start = model.begin(automatic: automatic) else { throw Check.consent }
            let reply = try exchange(Packet(url: start.absoluteString, method: "CONSENT"))
            guard reply.status == 200, let url = URL(string: String(decoding: reply.body, as: UTF8.self))
            else { throw Check.consent }
            if automatic {
                await model.finishBrowser(for: start, callback: url)
            } else {
                await model.connect(link: url.absoluteString)
            }
            guard model.connected, !model.pending, model.issue == nil,
                model.reference == "RIG-AAAAAAAA-1111-4222-8333-BBBBBBBBBBBB",
                model.balance == .credits(2),
                model.recent?.list.first?.state == "completed",
                model.recent?.list.first?.playable == true else { throw Check.account }
            await model.signOut()
            guard !model.connected, model.reference == nil, model.balance == nil,
                model.recent == nil, model.issue == nil else { throw Check.logout }
        }
    }

    static func main() async {
        do { try await run() }
        catch {
            let stage = (error as? Check).map { String(describing: $0) } ?? "transport"
            FileHandle.standardError.write(Data("Offline Apple check failed at \(stage)\n".utf8))
            exit(1)
        }
    }
}
