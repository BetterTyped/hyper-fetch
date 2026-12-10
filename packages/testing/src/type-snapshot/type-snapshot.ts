/**
 * Prints the types a fixture file exports the way a user meets them, so a spec can keep them in a snapshot. Every
 * request is printed with its hover text, the options `send()` takes (and whether it may be called without them), the
 * response and error of the call, and the arguments of its setters. Objects are walked down to their requests.
 *
 * It loads the TypeScript compiler, so it is not exported from the package index: import it from this file.
 */
import { spawnSync } from "node:child_process";
import { dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

export type TypeSnapshotOptions = {
  /** The tsconfig the fixture is checked with, usually the package's `__tests__/tsconfig.json` */
  tsconfig: string;
  /** The file whose exports are printed */
  fixture: string;
  /** Keys that are not walked, like `$configure` of an SDK */
  skipKeys?: string[];
  /** Functions printed like `send()`, with their options and response, like `submit` of `useSubmit` */
  sendLike?: string[];
};

const FORMAT =
  ts.TypeFormatFlags.NoTruncation |
  ts.TypeFormatFlags.WriteArrayAsGenericType |
  ts.TypeFormatFlags.AllowUniqueESSymbolType;

/** Setters whose arguments decide what a request can be sent with */
const SETTERS = ["setPayload", "setParams", "setQueryParams"];

/** Options of `send()` whose types are printed in full. The others are listed by name. */
const DATA_OPTIONS = new Set(["payload", "params", "queryParams"]);

const MAX_DEPTH = 12;

const loadProgram = ({ tsconfig, fixture }: TypeSnapshotOptions) => {
  const parsed = ts.getParsedCommandLineOfConfigFile(
    tsconfig,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
      },
    },
  );
  if (!parsed) {
    throw new Error(`${tsconfig} can't be read`);
  }
  // With declarations, an export whose type can't be named in a `.d.ts` file is an error, like in a published library.
  // The global types of the tests (vitest, the matchers, Node.js) are not loaded: a fixture uses none of them, and
  // they are half of the files of the program.
  return ts.createProgram({
    rootNames: [fixture],
    options: { ...parsed.options, noEmit: true, declaration: true, types: [] },
  });
};

const printInThisProcess = (options: TypeSnapshotOptions): string => {
  const program = loadProgram(options);
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(options.fixture);
  if (!source) {
    throw new Error(`${options.fixture} is not a part of the program`);
  }
  const skip = new Set(options.skipKeys);
  const sendLike = new Set(options.sendLike);
  const lines: string[] = [];

  /** Module paths differ between machines, so `import("/abs/path").Name` is printed as `Name` */
  const clean = (text: string) => text.replaceAll(/import\("[^"]+"\)\./g, "");
  const print = (type: ts.Type) => clean(checker.typeToString(type, source, FORMAT));

  // A fixture that doesn't type check prints `any` where the types should be, so it fails instead
  const diagnostics = ts.getPreEmitDiagnostics(program, source);
  if (diagnostics.length > 0) {
    const messages = diagnostics.map((diagnostic) => {
      const { line } = diagnostic.file?.getLineAndCharacterOfPosition(diagnostic.start ?? 0) ?? { line: 0 };
      return `line ${line + 1}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`;
    });
    throw new Error(`${options.fixture} has type errors:\n${messages.join("\n")}`);
  }

  const isRequest = (type: ts.Type) =>
    type.getSymbol()?.getName() === "Request" && !!checker.getPropertyOfType(type, "send");

  const memberType = (type: ts.Type, name: string) => {
    const symbol = checker.getPropertyOfType(type, name);
    return symbol ? checker.getTypeOfSymbolAtLocation(symbol, source) : undefined;
  };

  const printSignature = (indent: string, name: string, type: ts.Type) => {
    for (const signature of type.getCallSignatures()) {
      const typeParams = (signature.getTypeParameters() ?? []).map((param) => {
        const constraint = param.getConstraint();
        return constraint ? `${print(param)} extends ${print(constraint)}` : print(param);
      });
      const generics = typeParams.length > 0 ? `<${typeParams.join(", ")}>` : "";
      const params = signature.getParameters().map((param) => {
        const declaration = param.valueDeclaration as ts.ParameterDeclaration | undefined;
        const optional = !!declaration && checker.isOptionalParameter(declaration);
        return `${param.getName()}${optional ? "?" : ""}: ${print(checker.getTypeOfSymbolAtLocation(param, source))}`;
      });
      lines.push(`${indent}${name}${generics}(${params.join(", ")})`);
    }
  };

  const printSend = (indent: string, name: string, send: ts.Type) => {
    for (const signature of send.getCallSignatures()) {
      const [optionsParam] = signature.getParameters();
      if (optionsParam) {
        const declaration = optionsParam.valueDeclaration as ts.ParameterDeclaration | undefined;
        const optional = !!declaration && checker.isOptionalParameter(declaration);
        const optionsType = checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(optionsParam, source));
        lines.push(`${indent}${name}(options${optional ? "?" : ""})`);
        const names: string[] = [];
        for (const property of checker.getPropertiesOfType(optionsType)) {
          const optionName = property.getName();
          const isOptional = (property.getFlags() & ts.SymbolFlags.Optional) !== 0;
          if (DATA_OPTIONS.has(optionName)) {
            const propertyType = checker.getTypeOfSymbolAtLocation(property, source);
            lines.push(`${indent}  ${optionName}${isOptional ? "?" : ""}: ${print(propertyType)}`);
          } else {
            names.push(`${optionName}${isOptional ? "?" : ""}`);
          }
        }
        // Sorted, as the order of the options follows the ids the checker gave the types, not the code
        lines.push(`${indent}  other options: ${names.toSorted().join(", ")}`);
      }
      const response = checker.getAwaitedType(signature.getReturnType());
      if (response) {
        for (const key of ["data", "error"]) {
          const value = memberType(response, key);
          if (value) {
            lines.push(`${indent}  -> ${key}: ${print(value)}`);
          }
        }
      }
    }
  };

  const walk = (path: string, type: ts.Type, depth: number) => {
    if (isRequest(type)) {
      lines.push(`${path}: ${print(type)}`);
      const send = memberType(type, "send");
      if (send) {
        printSend("  ", "send", send);
      }
      for (const setter of SETTERS) {
        const setterType = memberType(type, setter);
        if (setterType) {
          printSignature("  ", setter, setterType);
        }
      }
      return;
    }
    const key = path.slice(path.lastIndexOf(".") + 1);
    if (sendLike.has(key) && type.getCallSignatures().length > 0) {
      lines.push(`${path}:`);
      printSend("  ", key, type);
      return;
    }
    const properties = checker.getPropertiesOfType(type);
    const isObject = (type.getFlags() & ts.TypeFlags.Object) !== 0 || type.isIntersection();
    if (!isObject || properties.length === 0 || type.getCallSignatures().length > 0 || depth >= MAX_DEPTH) {
      lines.push(`${path}: ${print(type)}`);
      return;
    }
    // The hover of a nested schema level lists its keys only when it is one object, not an intersection of them
    if (depth > 0 && type.isIntersection()) {
      lines.push(`${path}: (intersection)`);
    }
    for (const property of properties) {
      const name = property.getName();
      if (!skip.has(name)) {
        walk(`${path}.${name}`, checker.getTypeOfSymbolAtLocation(property, source), depth + 1);
      }
    }
  };

  const moduleSymbol = checker.getSymbolAtLocation(source);
  for (const exported of moduleSymbol ? checker.getExportsOfModule(moduleSymbol) : []) {
    const declaration = exported.valueDeclaration ?? exported.declarations?.[0];
    const type = exported.valueDeclaration
      ? checker.getTypeOfSymbolAtLocation(exported, source)
      : checker.getDeclaredTypeOfSymbol(exported);
    lines.push(
      `# ${exported.getName()} (${relative(dirname(options.fixture), declaration?.getSourceFile().fileName ?? "")})`,
    );
    walk(exported.getName(), type, 0);
    lines.push("");
  }

  return `${lines.join("\n")}\n`;
};

// `import.meta.filename` is missing from the Node.js types the packages check their tests with
// oxlint-disable-next-line unicorn/prefer-import-meta-properties
const thisFile = fileURLToPath(import.meta.url);

/**
 * Prints the snapshot in a child process. The compiler is the heaviest code a spec runs, and with coverage on, vitest
 * instruments every function that runs in its workers, which made the compiler three times slower there. In a process
 * of its own it runs at its normal speed. Node.js runs this file as it is, without a build.
 */
export const printTypeSnapshot = (options: TypeSnapshotOptions): string => {
  const child = spawnSync(process.execPath, [thisFile, JSON.stringify(options)], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (child.status !== 0) {
    throw new Error(
      child.stderr || `The type snapshot of ${options.fixture} ended with ${child.status ?? child.signal}`,
    );
  }
  return child.stdout;
};

if (process.argv[1] === thisFile) {
  const options = JSON.parse(process.argv[2] ?? "{}") as TypeSnapshotOptions;
  process.stdout.write(printInThisProcess(options));
}
