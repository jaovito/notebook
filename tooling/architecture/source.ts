import {
  type Argument,
  type Expression,
  parseSync,
  type Statement,
  Visitor,
} from "oxc-parser";

export interface ImportReference {
  specifier: string;
  start: number;
}

function literalName(expression: Argument | undefined) {
  if (expression?.type === "Literal" && typeof expression.value === "string") {
    return expression.value;
  }
  if (expression?.type === "TemplateLiteral" && expression.expressions.length === 0) {
    return expression.quasis[0]?.value.cooked;
  }
}

function callsUnsafeMethod(callee: Expression) {
  if (callee.type !== "MemberExpression") {
    return false;
  }
  return callee.computed
    ? literalName(callee.property) === "unsafe"
    : callee.property.type === "Identifier" && callee.property.name === "unsafe";
}

function isTypeOnly(statement: Statement): boolean {
  switch (statement.type) {
    case "TSInterfaceDeclaration":
    case "TSTypeAliasDeclaration":
      return true;
    case "ImportDeclaration":
      return (
        statement.importKind === "type" ||
        (statement.specifiers.length > 0 &&
          statement.specifiers.every(
            (item) => item.type === "ImportSpecifier" && item.importKind === "type",
          ))
      );
    case "ExportNamedDeclaration":
      return statement.declaration
        ? isTypeOnly(statement.declaration)
        : statement.exportKind === "type" ||
            (statement.specifiers.length > 0 &&
              statement.specifiers.every((item) => item.exportKind === "type"));
    case "ExportAllDeclaration":
      return statement.exportKind === "type";
    default:
      return false;
  }
}

export function inspectSource(file: string, text: string) {
  const parsed = parseSync(file, text);
  if (parsed.errors.length) {
    throw new Error(`${file}: ${parsed.errors[0]?.message}`);
  }

  const imports: ImportReference[] = [];
  const unsafeCalls: number[] = [];
  const sqlStatements: number[] = [];
  function add(specifier: string | null | undefined, start: number) {
    if (specifier == null) {
      throw new Error(
        `${file}: Use a literal module specifier so import boundaries can be checked.`,
      );
    }
    imports.push({ specifier, start });
  }

  new Visitor({
    TaggedTemplateExpression({ quasi, start }) {
      const firstPart = quasi.quasis[0]?.value.raw ?? "";
      if (
        /^\s*(?:select|with|insert\s+into|update|delete\s+from|notify|listen)\b/i.test(
          firstPart,
        )
      ) {
        sqlStatements.push(start);
      }
    },
    ImportDeclaration({ source }) {
      add(source.value, source.start);
    },
    ExportAllDeclaration({ source }) {
      add(source.value, source.start);
    },
    ExportNamedDeclaration({ source }) {
      if (source) {
        add(source.value, source.start);
      }
    },
    ImportExpression({ source }) {
      add(literalName(source), source.start);
    },
    TSImportType({ source }) {
      add(source.value, source.start);
    },
    TSExternalModuleReference({ expression }) {
      add(expression.value, expression.start);
    },
    CallExpression({ callee, arguments: args, start }) {
      if (callee.type === "Identifier" && callee.name === "require") {
        add(literalName(args[0]), start);
      }
      if (callsUnsafeMethod(callee)) {
        unsafeCalls.push(start);
      }
    },
  }).visit(parsed.program);

  const implementationInPort =
    /^apps\/api\/src\/modules\/[^/]+\/application\/ports\//.test(file) &&
    !file.endsWith(".unit.test.ts")
      ? parsed.program.body.find((statement) => !isTypeOnly(statement))?.start
      : undefined;

  return { imports, unsafeCalls, sqlStatements, implementationInPort };
}
