#if os(iOS) || os(macOS)
import Foundation
import OSLog

/// The position within a timestamp distinguishes entries that have the same date.
/// OSLogStore provides no stable per-entry identifier; the cursor is session-local.
internal struct BindOSLogPosition: Comparable, Sendable {
    let date: Date
    let ordinal: Int

    static func < (lhs: Self, rhs: Self) -> Bool {
        lhs.date < rhs.date || (lhs.date == rhs.date && lhs.ordinal < rhs.ordinal)
    }
}

internal final class BindOSLogPoller: @unchecked Sendable {
    private weak var client: BindClient?
    private let subsystem: String
    private let category: String
    private let startedAt = Date()
    private let timer: DispatchSourceTimer
    private let active = BindLockedState(true)
    // Accessed only by the serial timer queue.
    private var cursor: BindOSLogPosition?

    init(client: BindClient, subsystem: String, category: String, interval: TimeInterval) {
        self.client = client
        self.subsystem = subsystem
        self.category = category
        timer = DispatchSource.makeTimerSource(queue: DispatchQueue(label: "dev.bind.oslog", qos: .utility))
        timer.schedule(deadline: .now() + interval, repeating: interval, leeway: .seconds(1))
        timer.setEventHandler { [weak self] in self?.poll() }
        timer.resume()
    }

    deinit { stop() }

    func stop() {
        active.withLock { $0 = false }
        timer.cancel()
    }

    private func poll() {
        guard let client, active.withLock({ $0 }) else { return }
        // Each store is a new snapshot. Never open a broader scope or log archive.
        let predicate = NSPredicate(format: "subsystem == %@ AND category == %@", subsystem, category)
        guard let store = try? OSLogStore(scope: .currentProcessIdentifier),
              let entries = try? store.getEntries(matching: predicate) else { return }
        let pid = ProcessInfo.processInfo.processIdentifier
        var previous: BindOSLogPosition?
        for case let entry as OSLogEntryLog in entries {
            guard active.withLock({ $0 }) else { return }
            // Enforce the selection again before reading any payload.
            guard entry.processIdentifier == pid, entry.subsystem == subsystem,
                  entry.category == category, entry.date >= startedAt else { continue }
            let ordinal = previous.map { $0.date == entry.date ? $0.ordinal + 1 : 0 } ?? 0
            let position = BindOSLogPosition(date: entry.date, ordinal: ordinal)
            previous = position
            guard cursor.map({ $0 < position }) ?? true else { continue }
            cursor = position
            guard let record = Self.record(from: entry) else { continue }
            // Stop and enqueue are mutually exclusive, including on client shutdown.
            active.withLock { isActive in
                if isActive { client.receive(record) }
            }
        }
    }

    private static func record(from entry: OSLogEntryLog) -> BindRecord? {
        let format = entry.formatString
        let components = entry.components
        guard !format.isEmpty, let trailing = components.last, trailing.placeholder.isEmpty,
              components.dropLast().allSatisfy({ !$0.placeholder.isEmpty }) else { return nil }
        let literals = components.map(\.formatSubstring)
        // The public SDK describes one component per placeholder and a trailing
        // literal. Require the metadata to account for the whole original format.
        guard components.map({ $0.formatSubstring + $0.placeholder }).joined() == format,
              literals.allSatisfy({ !$0.replacingOccurrences(of: "%%", with: "").contains("%") }) else { return nil }
        let arguments = components.dropLast()
        let publicArguments = arguments.map { Self.isPublicPlaceholder($0.placeholder) }
        let args = zip(arguments, publicArguments).map { component, isPublic in
            isPublic ? value(from: component) : .string("<redacted>")
        }
        // The store can return unredacted values, including in composedMessage.
        // Never read that message when any argument is private or unclassified.
        let body = publicArguments.allSatisfy { $0 } ? entry.composedMessage : "<redacted>"
        let time = entry.date.timeIntervalSince1970
        let seconds = time.rounded(.down)
        return BindRecord(
            ts: BindTimestamp(seconds: Int64(seconds), nanoseconds: Int32(((time - seconds) * 1_000_000_000).rounded())),
            severity: severity(from: entry.level),
            body: .string(body),
            tpl: BindTemplate(strings: literals, args: args),
            attrs: ["oslog.format_string": format, "oslog.subsystem": entry.subsystem, "oslog.category": entry.category]
        )
    }

    internal static func isPublicPlaceholder(_ placeholder: String) -> Bool {
        // Apple documents unannotated numbers as public and dynamic strings/objects
        // as private. Allow only unambiguous, single-value format conversions.
        // Unknown annotations (including masks) and formats are not public.
        let explicitPublic = placeholder.hasPrefix("%{public}")
        let specifier = explicitPublic ? "%" + placeholder.dropFirst("%{public}".count) : placeholder
        let numeric = #"\A%[-+ #0]*[0-9]*(?:\.[0-9]+)?(?:(?:hh|ll|h|l|j|z|t)?[diouxX]|[lL]?[aAeEfFgG])\z"#
        if specifier.range(of: numeric, options: .regularExpression) != nil { return true }
        let text = #"\A%[-]*[0-9]*(?:\.[0-9]+)?[s@]\z"#
        return explicitPublic && specifier.range(of: text, options: .regularExpression) != nil
    }

    private static func value(from component: OSLogMessageComponent) -> BindValue {
        // The scalar accessors are undefined when decoding fails. Check the nullable
        // accessor first; do not substitute a zero for an unavailable/redacted value.
        switch component.argumentCategory {
        case .int64:
            if component.argumentNumberValue != nil { return .int(component.argumentInt64Value) }
        case .uInt64:
            if component.argumentNumberValue != nil { return .unsigned(component.argumentUInt64Value) }
        case .double:
            if component.argumentNumberValue != nil { return .number(component.argumentDoubleValue) }
        case .string, .undefined:
            break
        case .data:
            return .null
        @unknown default:
            return .null
        }
        return component.argumentStringValue.map(BindValue.string) ?? .null
    }

    private static func severity(from level: OSLogEntryLog.Level) -> BindSeverity {
        switch level {
        case .debug: return .debug
        case .info: return .info
        case .notice: return .notice
        case .error: return .error
        case .fault: return .fatal
        case .undefined: return .unspecified
        @unknown default: return .unspecified
        }
    }
}
#endif
