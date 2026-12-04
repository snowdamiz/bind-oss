import Bind

/// Logs an info-level string literal and the source text of its written interpolation
/// expressions. Use only for expressions whose source, as well as their values, is safe to send.
@freestanding(expression)
public macro log(_ message: BindMessage) -> Void =
    #externalMacro(module: "BindMacroPlugin", type: "LogMacro")

/// Implementation entry point for the compiler expansion.
public enum _BindMacroRuntime {
    public static func log(
        _ message: BindMessage,
        attrs: [String: String]?,
        file: String,
        line: UInt,
        function: String
    ) {
        Bind.log.info(message, attrs: attrs, file: file, line: line, function: function)
    }
}
