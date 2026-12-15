import Foundation
import XCTest
@testable import RIGStudio

// Entirely in memory: even the success case uses a bundled RIG example.
private final class MovieProtocol: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        guard let url = request.url, url.host == "rig.invalid" else {
            client?.urlProtocol(self, didFailWithError: URLError(.badURL))
            return
        }
        let scenario = url.lastPathComponent
        let status = scenario == "expired" ? 401 : scenario == "forbidden" ? 403 : 200
        var headers = ["Content-Type": "video/mp4"]
        var payload = Data("#EXTM3U\n#EXTINF:8,\nexternal.ts\n".utf8)
        switch scenario {
        case "oversize": headers["Content-Length"] = String(150 * 1024 * 1024 + 1)
        case "wrongtype": headers["Content-Type"] = "text/html"
        case "broken": payload = Data([0, 0, 0, 16]) + Data("ftypisom0000".utf8)
        case "movie":
            do {
                payload = try Data(contentsOf: LocalFile.sample("Beweging", "mp4").url)
                headers["Content-Length"] = String(payload.count)
            } catch {
                client?.urlProtocol(self, didFailWithError: error)
                return
            }
        default: break
        }
        guard let response = HTTPURLResponse(url: url, statusCode: status,
                                             httpVersion: nil, headerFields: headers) else {
            client?.urlProtocol(self, didFailWithError: URLError(.badServerResponse))
            return
        }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: payload)
        client?.urlProtocolDidFinishLoading(self)
    }
}

final class AccountMovieTests: XCTestCase {
    private func fetch(_ scenario: String) async throws -> AccountMovie {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [MovieProtocol.self]
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }
        let url = try XCTUnwrap(URL(string: "https://rig.invalid/" + scenario))
        return try await AccountMovie.fetch(URLRequest(url: url), session: session)
    }

    func testMovieIsPrivateCompleteAndRemovedAfterClosing() async throws {
        var movie: AccountMovie? = try await fetch("movie")
        let path = try XCTUnwrap(movie?.url)
        XCTAssertTrue(path.isFileURL)
        let attrs = try FileManager.default.attributesOfItem(atPath: path.path)
        XCTAssertEqual(attrs[.posixPermissions] as? Int, 0o600)
        XCTAssertEqual(try Data(contentsOf: path), try Data(contentsOf: LocalFile.sample("Beweging", "mp4").url))
        movie = nil
        XCTAssertFalse(FileManager.default.fileExists(atPath: path.path))
    }

    func testOnlyUnauthorizedExpiresSession() async {
        do {
            _ = try await fetch("expired")
            XCTFail("Accepted 401")
        } catch AccountIssue.expired { }
        catch { XCTFail("Expected an expired session") }
    }

    func testRejectsForbiddenOversizePlaylistAndInvalidContent() async throws {
        let temp = FileManager.default.temporaryDirectory
        func movies() throws -> Set<String> {
            Set(try FileManager.default.contentsOfDirectory(atPath: temp.path).filter { $0.hasPrefix("rig-watch-") })
        }
        let before = try movies()
        for scenario in ["forbidden", "oversize", "wrongtype", "playlist", "broken"] {
            do {
                _ = try await fetch(scenario)
                XCTFail("Accepted " + scenario)
            } catch AccountIssue.video { }
            catch { XCTFail("Expected a video error for " + scenario) }
        }
        XCTAssertEqual(try movies(), before)
    }
}
