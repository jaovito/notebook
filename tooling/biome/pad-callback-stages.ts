// Adapted from jaovito/bigas-video-studio@b10f6e71520c24445630058e0bda6482ac3da849.
import {
  ast,
  defineRule,
  type JsAstToken,
  type JsVariableStatement,
  registerDiagnostic,
} from "@biomejs/runtime/plugin";

function callsBlockCallback(statement: JsVariableStatement): boolean {
  return (
    statement.declaration?.declarators.some(({ initializer }) => {
      const expression = initializer?.expression;
      const call =
        expression?.kind === "JS_AWAIT_EXPRESSION" ? expression.argument : expression;

      return (
        call?.kind === "JS_CALL_EXPRESSION" &&
        call.arguments?.args.some(
          (argument) =>
            (argument.kind === "JS_ARROW_FUNCTION_EXPRESSION" ||
              argument.kind === "JS_FUNCTION_EXPRESSION") &&
            argument.body?.kind === "JS_FUNCTION_BODY",
        ) === true
      );
    }) ?? false
  );
}

function hasBlankLine(token: JsAstToken): boolean {
  let previousLineBreak = false;
  for (const piece of token.leadingTrivia()) {
    if (piece.isComment()) {
      previousLineBreak = false;
    }
    if (piece.kind !== "newline") {
      continue;
    }
    if (previousLineBreak) {
      return true;
    }
    previousLineBreak = true;
  }
  return false;
}

export const padCallbackStages = defineRule({
  query: ast("JS_MODULE_ITEM_LIST", "JS_STATEMENT_LIST"),
  run(list) {
    const statements = list.children();
    for (let index = 1; index < statements.length; index++) {
      const previous = statements[index - 1];
      const current = statements[index];
      if (
        previous?.kind !== "JS_VARIABLE_STATEMENT" ||
        current?.kind !== "JS_VARIABLE_STATEMENT"
      ) {
        continue;
      }
      if (!callsBlockCallback(previous) && !callsBlockCallback(current)) {
        continue;
      }

      const token = current.declaration?.token("kindToken");
      if (token && !hasBlankLine(token)) {
        registerDiagnostic(
          token,
          "error",
          "Separate a block-callback declaration from adjacent declarations with a blank line.",
        );
      }
    }
  },
});
