import SwiftCompilerPlugin
import SwiftSyntax
import SwiftSyntaxBuilder
import SwiftSyntaxMacros

public struct LogMacro: ExpressionMacro {
    public static func expansion(
        of node: some FreestandingMacroExpansionSyntax,
        in context: some MacroExpansionContext
    ) throws -> ExprSyntax {
        guard let literal = node.arguments.first?.expression.as(StringLiteralExprSyntax.self) else {
            throw MacroExpansionErrorMessage("#log requires a string literal; use Bind.log.info for a prebuilt message")
        }
        var elements: [DictionaryElementSyntax] = []
        for segment in literal.segments {
            guard let hole = segment.as(ExpressionSegmentSyntax.self) else { continue }
            guard hole.expressions.count == 1, let argument = hole.expressions.first else {
                throw MacroExpansionErrorMessage("#log requires exactly one expression per interpolation")
            }
            let key = "bind.swift.interpolation.\(elements.count)"
            let source = argument.expression.trimmedDescription
            elements.append(DictionaryElementSyntax(
                key: StringLiteralExprSyntax(content: key),
                value: StringLiteralExprSyntax(content: source),
                trailingComma: .commaToken()
            ))
        }

        let attrs: ExprSyntax = elements.isEmpty
            ? "nil"
            : ExprSyntax(DictionaryExprSyntax(content: .elements(DictionaryElementListSyntax(elements))))
        return "BindMacros._BindMacroRuntime.log(\(literal), attrs: \(attrs), file: #fileID, line: #line, function: #function)"
    }
}

@main
struct BindMacroPlugin: CompilerPlugin {
    let providingMacros: [Macro.Type] = [LogMacro.self]
}
