import Bind
import Logging

/// Sends SwiftLog events to an existing Bind sink (normally a BindClient).
/// Logger copies share the sink, but have independent metadata and log levels.
public struct BindLogHandler: LogHandler {
    private let label: String
    private let logger: BindLogger

    public var logLevel: Logger.Level
    public var metadata: Logger.Metadata = [:]
    public var metadataProvider: Logger.MetadataProvider?

    public init(
        label: String,
        sink: any BindRecordSink,
        logLevel: Logger.Level = .info,
        metadataProvider: Logger.MetadataProvider? = nil
    ) {
        self.label = label
        self.logger = BindLogger(sink: sink)
        self.logLevel = logLevel
        self.metadataProvider = metadataProvider
    }

    public subscript(metadataKey key: String) -> Logger.Metadata.Value? {
        get { metadata[key] }
        set { metadata[key] = newValue }
    }

    public func log(event: LogEvent) {
        guard event.level >= logLevel else { return }

        var merged = metadata
        if let provided = metadataProvider?.get() {
            merged.merge(provided) { _, new in new }
        }
        if let explicit = event.metadata {
            merged.merge(explicit) { _, new in new }
        }

        var attrs = merged.mapValues { $0.description }
        attrs["swift-log.label"] = label
        attrs["swift-log.source"] = event.source
        if let error = event.error {
            attrs["error.message"] = String(describing: error)
            attrs["error.type"] = String(reflecting: type(of: error))
        }

        // SwiftLog supplies an already rendered message, not typed interpolation.
        logger.log(
            severity: Self.severity(event.level),
            body: .string(event.message.description),
            attrs: attrs,
            file: event.file,
            line: event.line,
            function: event.function
        )
    }

    // Preserve source for older LogHandler callers that still use this entry point.
    @available(*, deprecated, renamed: "log(event:)")
    public func log(
        level: Logger.Level,
        message: Logger.Message,
        metadata: Logger.Metadata?,
        source: String,
        file: String,
        function: String,
        line: UInt
    ) {
        log(event: LogEvent(
            level: level, message: message, metadata: metadata,
            source: source, file: file, function: function, line: line
        ))
    }

    private static func severity(_ level: Logger.Level) -> BindSeverity {
        switch level {
        case .trace: .trace
        case .debug: .debug
        case .info: .info
        case .notice: .notice
        case .warning: .warn
        case .error: .error
        case .critical: .fatal
        }
    }
}
