import AppKit
import KiwiHelperCore

// Spec #71 B (T601): the small app in `Kiwi Notes.app/Contents/Helpers/` that serves the macOS Service "Adicionar ao
// dicionário do Kiwi" (the `NSServices` in its own Info.plist, only in the release build). The proof (T326, #591):
// macOS hands a Service only to the app whose Info.plist declares it, so the loose `kiwi-helper` can't serve it, and
// turning the helper into an app would change its identity (and the permissions the person gave it).
//
// - It takes the selected word, asks the Kiwi app over `service.sock` (the app opens the card through the helper) and
//   gives the right word back, which replaces the selection.
// - With the Kiwi closed (no socket), nothing to ask: the selection stays as it was, at once. It never starts the
//   Kiwi or the helper, and never shows anything itself.
// - No window, no Dock icon, no permission. It quits a few seconds after the last request.

setvbuf(stdout, nil, _IOLBF, 0)

/// The `NSPortName` in the Info.plist.
let portName = "KiwiNotesService"
/// Quits this long after the last request (the system starts it again for the next one).
let idleQuit: TimeInterval = 10

final class ServiceProvider: NSObject {
    private var quit: DispatchWorkItem?

    /// The `NSMessage` in the Info.plist: `addToDictionary`.
    @objc func addToDictionary(_ pboard: NSPasteboard, userData: String?, error: AutoreleasingUnsafeMutablePointer<NSString?>) {
        defer { scheduleQuit() }
        guard let word = ServiceLearn.selection(pboard.string(forType: .string)),
              let path = ServiceLearn.socketPath(environment: ProcessInfo.processInfo.environment, home: NSHomeDirectory()),
              let right = ServiceLearnClient.ask(word, path: path)
        else {
            // Untouched: an error makes the asking app keep its selection as it is (formatting too), instead of
            // replacing it with the same plain text.
            error.pointee = "kept" as NSString
            return
        }
        pboard.clearContents()
        pboard.setString(right, forType: .string)
    }

    func scheduleQuit() {
        quit?.cancel()
        let work = DispatchWorkItem { exit(0) }
        quit = work
        DispatchQueue.main.asyncAfter(deadline: .now() + idleQuit, execute: work)
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let provider = ServiceProvider()
app.servicesProvider = provider
NSRegisterServicesProvider(provider, portName)
// Started by hand (or by the system without a request coming): it doesn't linger.
provider.scheduleQuit()
app.run()
