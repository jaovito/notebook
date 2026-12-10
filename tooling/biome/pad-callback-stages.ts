// Callback declaration checks adapted from jaovito/bigas-video-studio@b10f6e71520c24445630058e0bda6482ac3da849.
import {
  type AnyJsAstNode,
  type AnyJsExpression,
  ast,
  defineRule,
  registerDiagnostic,
  type TriviaPiece,
} from "@biomejs/runtime/plugin";

function callsBlockCallback(expression: AnyJsExpression | undefined): boolean {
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
}

function hasBlockCallback(statement: AnyJsAstNode): boolean {
  if (statement.kind === "JS_EXPRESSION_STATEMENT") {
    return callsBlockCallback(statement.expression);
  }
  if (statement.kind === "JS_VARIABLE_STATEMENT") {
    return (
      statement.declaration?.declarators.some((declarator) =>
        callsBlockCallback(declarator.initializer?.expression),
      ) === true
    );
  }
  return false;
}

function multiline(statement: AnyJsAstNode): boolean {
  if (!statement.text.trim().includes("\n")) {
    return false;
  }
  // Count breaks between syntax tokens, not inside template literals or comments.
  const pending = [...statement.childrenWithTokens()].reverse();
  let firstToken = true;
  while (pending.length) {
    const next = pending.pop();
    if (!next) {
      break;
    }
    if ("childrenWithTokens" in next) {
      pending.push(...[...next.childrenWithTokens()].reverse());
    } else {
      if (!firstToken && next.leadingTrivia().some((piece) => piece.kind === "newline")) {
        return true;
      }
      firstToken = false;
    }
  }
  return false;
}

function callStatement(statement: AnyJsAstNode): boolean {
  return (
    statement.kind === "JS_EXPRESSION_STATEMENT" &&
    statement.expression?.kind === "JS_CALL_EXPRESSION"
  );
}

function assigned(statement: AnyJsAstNode): boolean {
  return (
    statement.kind === "JS_EXPRESSION_STATEMENT" &&
    statement.expression?.kind === "JS_ASSIGNMENT_EXPRESSION"
  );
}

function setupBranch(statement: AnyJsAstNode): boolean {
  if (
    statement.kind !== "JS_IF_STATEMENT" ||
    statement.consequent?.kind !== "JS_BLOCK_STATEMENT"
  ) {
    return false;
  }
  return statement.consequent.statements.at(-1)?.kind === "JS_EXPRESSION_STATEMENT";
}

function declarationsNeedSpace(previous: AnyJsAstNode, current: AnyJsAstNode): boolean {
  if (
    previous.kind !== "JS_VARIABLE_STATEMENT" ||
    current.kind !== "JS_VARIABLE_STATEMENT"
  ) {
    return false;
  }
  if (multiline(previous)) {
    return true;
  }
  return (
    previous.declaration?.kindToken === "const" &&
    current.declaration?.kindToken === "let" &&
    current.declaration.declarators.every((binding) => !binding.initializer)
  );
}

function startsNewStage(previous: AnyJsAstNode, current: AnyJsAstNode): boolean {
  if (declarationsNeedSpace(previous, current)) {
    return true;
  }
  if (
    current.kind === "JS_TRY_STATEMENT" ||
    current.kind === "JS_TRY_FINALLY_STATEMENT"
  ) {
    return previous.kind === "JS_VARIABLE_STATEMENT";
  }
  if (current.kind === "JS_IF_STATEMENT") {
    return setupBranch(current) && callStatement(previous) && multiline(previous);
  }
  if (callStatement(current)) {
    return setupBranch(previous) || (assigned(previous) && multiline(previous));
  }
  if (current.kind === "JS_RETURN_STATEMENT") {
    return callStatement(previous) && multiline(current);
  }
  return (
    assigned(previous) &&
    current.kind === "JS_VARIABLE_STATEMENT" &&
    current.declaration?.declarators.some(
      (binding) => binding.initializer?.expression?.kind === "JS_NEW_EXPRESSION",
    ) === true
  );
}

function needsCallbackSpacing(previous: AnyJsAstNode, current: AnyJsAstNode): boolean {
  return (
    (previous.kind === "JS_VARIABLE_STATEMENT" && hasBlockCallback(current)) ||
    (current.kind === "JS_VARIABLE_STATEMENT" && hasBlockCallback(previous))
  );
}

function hasBlankLine(trivia: readonly TriviaPiece[]): boolean {
  let previousLineBreak = false;
  for (const piece of trivia) {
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
      if (!previous || !current) {
        continue;
      }
      const trivia = current.leadingTrivia();
      if (hasBlankLine(trivia)) {
        continue;
      }
      const callback = needsCallbackSpacing(previous, current);
      if (callback || startsNewStage(previous, current)) {
        // Padding belongs before comments documenting the following statement.
        const start = trivia.find((piece) => piece.isComment()) ?? current;
        registerDiagnostic(
          start,
          "error",
          callback
            ? "Statement spacing: Separate a block-callback declaration or call from adjacent declarations with a blank line."
            : "Statement spacing: Separate these statements with a blank line.",
        );
      }
    }
  },
});
