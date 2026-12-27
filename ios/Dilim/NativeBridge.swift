import AuthenticationServices
import UIKit
import UserNotifications
import WebKit

/// Receives messages from web/src/lib/native.ts. Keep the two files in step.
final class NativeBridge: NSObject, WKScriptMessageHandlerWithReply {
    private weak var presenter: UIViewController?
    private var signIn: ASWebAuthenticationSession?

    init(presenter: UIViewController) { self.presenter = presenter }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor (Any?, String?) -> Void) {
        guard message.frameInfo.securityOrigin.protocol == BundleSchemeHandler.scheme,
              let body = message.body as? [String: Any], let type = body["type"] as? String else {
            return replyHandler(nil, "bad message")
        }
        switch type {
        case "haptic":
            let strong = (body["ms"] as? Int ?? 0) > 20
            UIImpactFeedbackGenerator(style: strong ? .medium : .light).impactOccurred()
            replyHandler(true, nil)
        case "persist":
            ProgressMirror.save(body["json"] as? String)
            replyHandler(true, nil)
        case "share":
            replyHandler(share(png: body["png"] as? String, text: body["text"] as? String), nil)
        case "notifyRequest":
            UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { granted, _ in
                DispatchQueue.main.async { replyHandler(granted, nil) }
            }
        case "notifySchedule":
            Reminders.schedule(body)
            replyHandler(true, nil)
        case "notifyCancel":
            Reminders.cancel()
            replyHandler(true, nil)
        case "authorize":
            authorize(body["url"] as? String, reply: replyHandler)
        default:
            replyHandler(nil, "unknown message")
        }
    }

    /// Google refuses to sign in inside a web view, so the page hands its sign-in address to the
    /// system browser sheet and gets back `dilim://auth?...`, or null when the learner cancels.
    private func authorize(_ address: String?, reply: @escaping @MainActor (Any?, String?) -> Void) {
        guard signIn == nil, let address, let url = URL(string: address), Self.isAllowedSignIn(url) else {
            return reply(nil, "bad sign-in request")
        }
        let session = ASWebAuthenticationSession(url: url, callbackURLScheme: BundleSchemeHandler.scheme) { [weak self] callback, error in
            DispatchQueue.main.async {
                self?.signIn = nil
                if let callback { return reply(callback.absoluteString, nil) }
                let cancelled = (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin
                reply(nil, cancelled ? nil : "sign-in failed")
            }
        }
        session.presentationContextProvider = self
        signIn = session
        if !session.start() {
            signIn = nil
            reply(nil, "sign-in could not start")
        }
    }

    static func isAllowedSignIn(_ url: URL) -> Bool {
        #if DEBUG
        if url.scheme == "http", ["127.0.0.1", "localhost"].contains(url.host) { return true } // local Supabase
        #endif
        return url.scheme == "https"
    }

    private func share(png: String?, text: String?) -> Bool {
        guard let presenter, let png, let data = Data(base64Encoded: png), let image = UIImage(data: data) else { return false }
        let sheet = UIActivityViewController(activityItems: [image, text ?? ""], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = presenter.view
        presenter.present(sheet, animated: true)
        return true
    }
}

extension NativeBridge: ASWebAuthenticationPresentationContextProviding {
    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        presenter?.view.window ?? ASPresentationAnchor()
    }
}

/// Second copy of the progress blob: WebKit may evict localStorage, UserDefaults stays.
enum ProgressMirror {
    private static let key = "dilim.progress.v1"

    static func save(_ json: String?) {
        if let json { UserDefaults.standard.set(json, forKey: key) } else { UserDefaults.standard.removeObject(forKey: key) }
    }

    static func restoreScript() -> String? {
        guard let json = UserDefaults.standard.string(forKey: key),
              let encoded = try? JSONEncoder().encode(json), let literal = String(data: encoded, encoding: .utf8) else { return nil }
        // Once per launch: after an in-app erase and reload the old copy must not return.
        return "try{if(!localStorage.getItem('\(key)')&&!sessionStorage.getItem('restored'))localStorage.setItem('\(key)',\(literal));sessionStorage.setItem('restored','1')}catch(e){}"
    }
}

/// One local notification a day for the next week. The web app re-plans on every change,
/// so a learner who stops opening the app gets at most seven reminders, not endless ones.
enum Reminders {
    private static let days = 7
    private static let ids = (0..<days).map { "dilim.daily.\($0)" }

    static func cancel() {
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: ids)
    }

    static func schedule(_ plan: [String: Any], now: Date = Date(), calendar: Calendar = .current) {
        guard let hour = plan["hour"] as? Int, let title = plan["title"] as? String,
              let first = plan["first"] as? String, let rest = plan["rest"] as? String else { return }
        cancel()
        let dates = fireDates(hour: hour, skipToday: plan["skipToday"] as? Bool ?? false, now: now, calendar: calendar)
        for (i, date) in dates.enumerated() {
            let content = UNMutableNotificationContent()
            content.title = title
            // Today's state is only true today.
            content.body = i == 0 && calendar.isDate(date, inSameDayAs: now) ? first : rest
            content.sound = .default
            let parts = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: date)
            let trigger = UNCalendarNotificationTrigger(dateMatching: parts, repeats: false)
            UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: ids[i], content: content, trigger: trigger))
        }
    }

    static func fireDates(hour: Int, skipToday: Bool, now: Date, calendar: Calendar) -> [Date] {
        let today = calendar.startOfDay(for: now)
        return (0...days).compactMap { offset -> Date? in
            guard let day = calendar.date(byAdding: .day, value: offset, to: today),
                  let date = calendar.date(bySettingHour: hour, minute: 0, second: 0, of: day),
                  date > now, !(skipToday && offset == 0) else { return nil }
            return date
        }.prefix(days).map { $0 }
    }
}
