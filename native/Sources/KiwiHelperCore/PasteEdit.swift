import Foundation

/// L23: where a paste landed in the field, so an edit right after it can be read back as "this is what the person
/// put in place of what Kiwi pasted". Only the pasted stretch: the text before and after it must stay as it was, or
/// the edit isn't about the dictation and nothing is reported.
public struct PastedRegion: Equatable, Sendable {
    public let prefix: String
    public let pasted: String
    public let suffix: String

    public init(prefix: String, pasted: String, suffix: String) {
        self.prefix = prefix
        self.pasted = pasted
        self.suffix = suffix
    }

    /// The field before and right after the ⌘V. The paste is where the two first differ; it must be exactly the
    /// pasted text (a leading space Kiwi added counts).
    public static func locate(before: String, after: String, pasted: String) -> PastedRegion? {
        guard !pasted.isEmpty, after.count == before.count + pasted.count else { return nil }
        let start = zip(before, after).prefix { $0 == $1 }.count
        let a = Array(after)
        guard start + pasted.count <= a.count, String(a[start..<(start + pasted.count)]) == pasted else { return nil }
        let prefix = String(a[0..<start])
        let suffix = String(a[(start + pasted.count)...])
        guard before == prefix + suffix else { return nil }
        return PastedRegion(prefix: prefix, pasted: pasted, suffix: suffix)
    }

    /// Why `locate` found nothing, for the log (issue #1): only a reason and counts, never the text.
    /// `count(+N/M)`: the field grew by N characters for M pasted; `moved`: the change isn't the pasted text where the
    /// field first differs; `around`: the text around the paste isn't what was there before.
    public static func whyNotLocated(before: String, after: String, pasted: String) -> String {
        if pasted.isEmpty { return "empty" }
        let grew = after.count - before.count
        guard grew == pasted.count else { return "count(\(grew >= 0 ? "+" : "")\(grew)/\(pasted.count))" }
        let start = zip(before, after).prefix { $0 == $1 }.count
        let a = Array(after)
        guard start + pasted.count <= a.count, String(a[start..<(start + pasted.count)]) == pasted else { return "moved" }
        return "around"
    }

    /// The pasted stretch as it reads now, or nil when it didn't change or the text around it did.
    public func edited(_ now: String) -> String? {
        guard now.hasPrefix(prefix), now.hasSuffix(suffix), now.count >= prefix.count + suffix.count else { return nil }
        let chars = Array(now)
        let middle = String(chars[prefix.count..<(chars.count - suffix.count)])
        return middle == pasted ? nil : middle
    }
}

/// Issue #1: after a confirmed paste, whether the field is watched for an edit. The region, or why not, for the log:
/// `unreadable_before`, `focus_left`, `element_changed`, `unreadable`, or a `PastedRegion.whyNotLocated` reason.
public enum PasteEditStart: Equatable, Sendable {
    case watch(PastedRegion)
    case skip(String)

    /// `before`: the field before the ⌘V; `now`: the focused field read once the paste was confirmed (nil: no field).
    public static func decide(before: PasteSnapshot, now: PasteSnapshot?, pasted: String) -> PasteEditStart {
        guard let beforeValue = before.value else { return .skip("unreadable_before") }
        guard let now else { return .skip("focus_left") }
        guard now.element == before.element else { return .skip("element_changed") }
        guard let afterValue = now.value else { return .skip("unreadable") }
        guard let region = PastedRegion.locate(before: beforeValue, after: afterValue, pasted: pasted) else {
            return .skip(PastedRegion.whyNotLocated(before: beforeValue, after: afterValue, pasted: pasted))
        }
        return .watch(region)
    }
}

/// When to report an edit: once it has stopped changing for a moment, inside a short window after the paste.
///
/// Spec #71: the card comes up less than 0.5 s after the person stops typing. The loop ticks every `tick`, but only
/// reads the field (Accessibility, the costly part) every `tick` while the person types or clicks, or the stretch
/// changed a moment ago; otherwise every `idleInterval`, as before. Between reads, only the last key or click is
/// checked (no Accessibility). The last key, the read that sees it (≤ 0.1 s) and the settle (0.3 s): ≤ 0.4 s.
public enum PasteEditWatch {
    /// How long after the paste an edit still counts as correcting it.
    public static let window: TimeInterval = 20
    /// The loop's step, and how often the field is read while the person types or the stretch just changed.
    public static let tick: TimeInterval = 0.1
    /// How often the field is read when nothing is happening (the old pace, so an idle watch costs the same).
    public static let idleInterval: TimeInterval = 0.7
    /// A key or click less than this ago, or a change of the stretch, reads the field at every `tick`.
    public static let hotFor: TimeInterval = 1
    /// The edit is reported after it stayed the same this long (the person stopped typing).
    public static let settle: TimeInterval = 0.3
}

/// L23 and issue #1: the decision of the watch after a paste, one field read at a time, so a test can drive it with
/// fake reads. `wait` keeps reading; `report` sends the edited stretch and keeps reading; `stop` ends and says why.
///
/// Spec #71: every version of the stretch that settles is reported, once, and the watch goes on. Before, it ended at the
/// first report: a pause in the middle of a correction ("Kl", then "io") sent the half-typed word, which the app refuses
/// (`different`, `words`), and the finished one never came. A second correction of the same word updates the card.
public struct PasteEditWatcher {
    /// One read of the focused field: its element and text, or nothing (no focused text field).
    public enum Read: Equatable, Sendable {
        case field(element: Int, value: String?)
        case none
    }

    public enum Step: Equatable, Sendable {
        case wait
        /// A version of the stretch that settled; the watch goes on.
        case report(String)
        /// The last version, not reported yet, as the watch ends (the field was left or sent): report it, then stop.
        case reportThenStop(String, reason: String)
        /// Why it ended: `superseded` (a new paste), `focus_left`, `element_changed`, `unreadable`,
        /// `around_changed` (the text before or after the paste changed), `emptied` (the stretch was cleared, as when
        /// a message is sent), `window` (the time ran out).
        case stop(String)
    }

    public let region: PastedRegion
    public let element: Int
    public private(set) var reads = 0
    /// How many different versions of the stretch were seen, the original included only once.
    public private(set) var changes = 0
    /// How many versions were reported.
    public private(set) var reports = 0
    private var last: String?
    private var changedAt: TimeInterval
    private var stable = 0
    /// Whether `last` was already reported.
    private var reportedLast = false

    public init(region: PastedRegion, element: Int, start: TimeInterval) {
        self.region = region
        self.element = element
        changedAt = start
    }

    /// One read, taken at `now`. `current` is false when a newer paste took over.
    public mutating func read(_ read: Read, at now: TimeInterval, current: Bool = true) -> Step {
        guard current else { return .stop("superseded") }
        reads += 1
        guard case let .field(element, value) = read else { return end("focus_left") }
        guard element == self.element else { return end("element_changed") }
        guard let value else { return end("unreadable") }
        guard value.hasPrefix(region.prefix), value.hasSuffix(region.suffix) else { return end("around_changed") }
        guard value.count > region.prefix.count + region.suffix.count else { return end("emptied") }
        let edited = region.edited(value)
        if edited != last {
            if edited != nil { changes += 1 }
            last = edited
            changedAt = now
            stable = 1
            reportedLast = false
            return .wait
        }
        stable += 1
        if let edited, !reportedLast, now - changedAt >= PasteEditWatch.settle {
            reportedLast = true
            reports += 1
            return .report(edited)
        }
        return .wait
    }

    /// Whether the loop reads the field at this tick: at every tick with a key or click less than `hotFor` ago
    /// (`sinceInput`) or a change of the stretch that recent; otherwise once `idleInterval` passed since `lastRead`.
    public func wantsRead(at now: TimeInterval, lastRead: TimeInterval, sinceInput: TimeInterval) -> Bool {
        if sinceInput < PasteEditWatch.hotFor || (changes > 0 && now - changedAt < PasteEditWatch.hotFor) { return true }
        return now - lastRead >= PasteEditWatch.idleInterval - PasteEditWatch.tick / 2
    }

    /// The watch ended (the window ran out, or a read ended it): the stretch as it last read, if it wasn't reported yet
    /// and was seen in two reads in a row, or the reason.
    public mutating func end(_ reason: String) -> Step {
        if let last, stable >= 2, !reportedLast {
            reportedLast = true
            reports += 1
            return .reportThenStop(last, reason: reason)
        }
        return .stop(reason)
    }
}

extension PasteEditWatcher {
    /// The watch loop after a paste (spec #71), with the clock, the sleep, the field and the last key or click given, so
    /// `swift test` drives it with a fake clock. Reads until the window runs out or a read ends it; `report` gets each
    /// settled version (the watch goes on), `ended` the reason once it stops. Returns the watcher, for the counts.
    @discardableResult
    public static func run(
        region: PastedRegion, element: Int,
        clock: () -> TimeInterval, sleep: (TimeInterval) -> Void,
        read: () -> Read, sinceInput: () -> TimeInterval, current: () -> Bool,
        report: (String, PasteEditWatcher) -> Void, ended: (String, PasteEditWatcher) -> Void
    ) -> PasteEditWatcher {
        let start = clock()
        var watcher = PasteEditWatcher(region: region, element: element, start: start)
        func last(_ step: Step) -> PasteEditWatcher {
            switch step {
            case let .reportThenStop(edited, reason):
                report(edited, watcher)
                ended(reason, watcher)
            case let .stop(reason):
                ended(reason, watcher)
            case .wait, .report: break
            }
            return watcher
        }
        var lastRead = start
        while clock() - start < PasteEditWatch.window {
            sleep(PasteEditWatch.tick)
            let now = clock()
            guard watcher.wantsRead(at: now, lastRead: lastRead, sinceInput: sinceInput()) else { continue }
            lastRead = now
            let isCurrent = current()
            let step = watcher.read(isCurrent ? read() : .none, at: clock(), current: isCurrent)
            switch step {
            case .wait: continue
            case let .report(edited): report(edited, watcher)
            case .reportThenStop, .stop: return last(step)
            }
        }
        return last(watcher.end("window"))
    }
}
