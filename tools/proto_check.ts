#!/usr/bin/env bun
import { readFile } from "node:fs/promises";
import { EXCLUDED_TOKENS } from "./check_no_excluded";

export { EXCLUDED_TOKENS };

const IGNORED_STATEMENTS = new Set([
  "option",
  "reserved",
  "extensions",
  "syntax",
  "package",
  "import",
  "edition",
]);
const RESERVED_MIN = 19000;
const RESERVED_MAX = 19999;
const MAX_FIELD_NUMBER = 536_870_911;

export type ViolationKind =
  | "syntax"
  | "duplicate-field-number"
  | "invalid-field-number"
  | "zero-field-number"
  | "reserved-field-number"
  | "excluded-token";

export interface ProtoViolation {
  line: number;
  kind: ViolationKind;
  message: string;
}

export interface ProtoBlockInfo {
  name: string;
  line: number;
  count: number;
}

export interface ProtoCheckResult {
  ok: boolean;
  syntax: string | null;
  messages: ProtoBlockInfo[];
  enums: ProtoBlockInfo[];
  messageCount: number;
  enumCount: number;
  fieldCount: number;
  enumValueCount: number;
  violations: ProtoViolation[];
}

interface Token {
  value: string;
  kind: "ident" | "number" | "string" | "punct";
  line: number;
}

interface MessageScope {
  kind: "message";
  name: string;
  line: number;
  numbers: Map<number, number>;
  fieldCount: number;
}

interface EnumScope {
  kind: "enum";
  name: string;
  line: number;
  numbers: Map<number, number>;
  valueCount: number;
}

interface OneofScope {
  kind: "oneof";
  name: string;
  owner: MessageScope | null;
}

interface OtherScope {
  kind: "other";
  keyword: string;
}

type Scope = MessageScope | EnumScope | OneofScope | OtherScope;

function cleanProto(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      out += ch;
      i++;
      while (i < text.length) {
        const c = text[i];
        out += c;
        i++;
        if (c === "\\" && i < text.length) {
          out += text[i];
          i++;
        } else if (c === quote) {
          break;
        }
      }
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") {
        out += " ";
        i++;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) {
        out += text[i] === "\n" ? "\n" : " ";
        i++;
      }
      if (i < text.length) {
        out += "  ";
        i += 2;
      }
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function lineAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text[i] === "\n") line += 1;
  }
  return line;
}

function tokenize(code: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  while (i < code.length) {
    const ch = code[i];
    if (ch === "\n") {
      line += 1;
      i += 1;
      continue;
    }
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const startLine = line;
      let value = ch;
      i += 1;
      while (i < code.length) {
        const c = code[i];
        value += c;
        if (c === "\n") line += 1;
        i += 1;
        if (c === "\\" && i < code.length) {
          value += code[i];
          if (code[i] === "\n") line += 1;
          i += 1;
          continue;
        }
        if (c === quote) break;
      }
      tokens.push({ value, kind: "string", line: startLine });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      while (i < code.length && /[A-Za-z0-9_]/.test(code[i])) i += 1;
      tokens.push({ value: code.slice(start, i), kind: "ident", line });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === "-" && /[0-9]/.test(code[i + 1] ?? ""))) {
      const start = i;
      i += 1;
      while (i < code.length && /[0-9]/.test(code[i])) i += 1;
      tokens.push({ value: code.slice(start, i), kind: "number", line });
      continue;
    }
    tokens.push({ value: ch, kind: "punct", line });
    i += 1;
  }
  return tokens;
}

function processMessageField(tokens: Token[], scope: MessageScope, violations: ProtoViolation[]): boolean {
  if (tokens.length === 0) return false;
  const first = tokens[0];
  if (first.kind === "ident" && IGNORED_STATEMENTS.has(first.value)) return false;
  const eqIndex = tokens.findIndex((token) => token.kind === "punct" && token.value === "=");
  if (eqIndex < 2) return false;
  const nameToken = tokens[eqIndex - 1];
  const numberToken = tokens[eqIndex + 1];
  if (nameToken.kind !== "ident" || numberToken?.kind !== "number") return false;
  const number = Number(numberToken.value);
  if (!Number.isInteger(number)) return false;

  scope.fieldCount += 1;
  if (number === 0) {
    violations.push({
      line: numberToken.line,
      kind: "zero-field-number",
      message: `field number 0 is not allowed in message ${scope.name} (field '${nameToken.value}')`,
    });
  } else if (number < 1 || number > MAX_FIELD_NUMBER) {
    violations.push({
      line: numberToken.line,
      kind: "invalid-field-number",
      message: `invalid field number ${number} in message ${scope.name} (field '${nameToken.value}')`,
    });
  } else if (number >= RESERVED_MIN && number <= RESERVED_MAX) {
    violations.push({
      line: numberToken.line,
      kind: "reserved-field-number",
      message: `reserved field number ${number} in message ${scope.name} (field '${nameToken.value}')`,
    });
  }

  const firstLine = scope.numbers.get(number);
  if (firstLine !== undefined) {
    violations.push({
      line: numberToken.line,
      kind: "duplicate-field-number",
      message: `duplicate field number ${number} in message ${scope.name} (first used on line ${firstLine})`,
    });
  } else {
    scope.numbers.set(number, numberToken.line);
  }
  return true;
}

function processEnumValue(tokens: Token[], scope: EnumScope, violations: ProtoViolation[]): boolean {
  if (tokens.length === 0) return false;
  const first = tokens[0];
  if (first.kind === "ident" && IGNORED_STATEMENTS.has(first.value)) return false;
  if (first.kind !== "ident") return false;
  const eqIndex = tokens.findIndex((token) => token.kind === "punct" && token.value === "=");
  if (eqIndex !== 1) return false;
  const numberToken = tokens[2];
  if (!numberToken || numberToken.kind !== "number") return false;
  const number = Number(numberToken.value);
  if (!Number.isInteger(number)) return false;

  scope.valueCount += 1;
  const firstLine = scope.numbers.get(number);
  if (firstLine !== undefined) {
    violations.push({
      line: numberToken.line,
      kind: "duplicate-field-number",
      message: `duplicate enum value ${number} in enum ${scope.name} (first used on line ${firstLine})`,
    });
  } else {
    scope.numbers.set(number, numberToken.line);
  }
  return true;
}

function parseStructure(
  tokens: Token[],
  violations: ProtoViolation[],
): { messages: ProtoBlockInfo[]; enums: ProtoBlockInfo[]; fieldCount: number; enumValueCount: number } {
  const messages: ProtoBlockInfo[] = [];
  const enums: ProtoBlockInfo[] = [];
  const stack: Scope[] = [];
  let pending: Token[] = [];
  let fieldCount = 0;
  let enumValueCount = 0;

  const processStatement = (statement: Token[]): void => {
    if (statement.length === 0) return;
    const top = stack[stack.length - 1];
    if (!top) return;
    let messageScope: MessageScope | null = null;
    let enumScope: EnumScope | null = null;
    if (top.kind === "message") messageScope = top;
    else if (top.kind === "oneof") messageScope = top.owner;
    else if (top.kind === "enum") enumScope = top;
    if (messageScope) {
      if (processMessageField(statement, messageScope, violations)) fieldCount += 1;
    } else if (enumScope) {
      if (processEnumValue(statement, enumScope, violations)) enumValueCount += 1;
    }
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token.kind === "punct" && token.value === "{") {
      const keyword = pending[0]?.value;
      const nameToken = pending[1];
      const name = nameToken?.kind === "ident" ? nameToken.value : "<anonymous>";
      const line = pending[0]?.line ?? token.line;
      if (keyword === "message") {
        stack.push({ kind: "message", name, line, numbers: new Map(), fieldCount: 0 });
      } else if (keyword === "enum") {
        stack.push({ kind: "enum", name, line, numbers: new Map(), valueCount: 0 });
      } else if (keyword === "oneof") {
        let owner: MessageScope | null = null;
        for (let s = stack.length - 1; s >= 0; s -= 1) {
          const candidate = stack[s];
          if (candidate.kind === "message") {
            owner = candidate;
            break;
          }
        }
        stack.push({ kind: "oneof", name, owner });
      } else {
        stack.push({ kind: "other", keyword: keyword ?? "<block>" });
      }
      pending = [];
      continue;
    }
    if (token.kind === "punct" && token.value === "}") {
      const popped = stack.pop();
      if (popped?.kind === "message") {
        messages.push({ name: popped.name, line: popped.line, count: popped.fieldCount });
      } else if (popped?.kind === "enum") {
        enums.push({ name: popped.name, line: popped.line, count: popped.valueCount });
      }
      pending = [];
      continue;
    }
    if (token.kind === "punct" && token.value === ";") {
      processStatement(pending);
      pending = [];
      continue;
    }
    pending.push(token);
  }

  return { messages, enums, fieldCount, enumValueCount };
}

function findExcludedTokens(text: string): ProtoViolation[] {
  const violations: ProtoViolation[] = [];
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const lower = lines[index].toLowerCase();
    for (const token of EXCLUDED_TOKENS) {
      let from = 0;
      while (true) {
        const at = lower.indexOf(token, from);
        if (at === -1) break;
        violations.push({
          line: index + 1,
          kind: "excluded-token",
          message: `excluded N40 integration token "${token}"`,
        });
        from = at + token.length;
      }
    }
  }
  return violations;
}

export function checkProtoText(text: string): ProtoCheckResult {
  const violations: ProtoViolation[] = [];
  let syntax: string | null = null;

  const cleaned = cleanProto(text).replace(/^\uFEFF/, "");
  const firstIndex = cleaned.search(/\S/);
  const header = firstIndex === -1 ? null : /^syntax\s*=\s*(["'])proto3\1\s*;/.exec(cleaned.slice(firstIndex));
  if (header) {
    syntax = "proto3";
  } else {
    const declared = /\bsyntax\s*=\s*(["'])([^"']*)\1\s*;/.exec(cleaned);
    if (declared) {
      syntax = declared[2];
      const declaredLine = lineAt(cleaned, declared.index);
      if (firstIndex === -1 || declared.index === firstIndex) {
        violations.push({
          line: declaredLine,
          kind: "syntax",
          message: `expected 'syntax = "proto3";' header, found "${declared[2]}"`,
        });
      } else {
        violations.push({
          line: declaredLine,
          kind: "syntax",
          message: `'syntax = "proto3";' must be the first statement`,
        });
      }
    } else {
      violations.push({
        line: 1,
        kind: "syntax",
        message: `missing required 'syntax = "proto3";' header`,
      });
    }
  }

  const structural = parseStructure(tokenize(cleaned), violations);
  violations.push(...findExcludedTokens(text));
  violations.sort((a, b) => a.line - b.line);

  return {
    ok: violations.length === 0,
    syntax,
    messages: structural.messages,
    enums: structural.enums,
    messageCount: structural.messages.length,
    enumCount: structural.enums.length,
    fieldCount: structural.fieldCount,
    enumValueCount: structural.enumValueCount,
    violations,
  };
}

function formatResult(path: string, result: ProtoCheckResult): string {
  const lines = [`proto_check: ${result.ok ? "PASS" : "FAIL"} ${path}`];
  lines.push(`  syntax: ${result.syntax ?? "<missing>"}`);
  lines.push(`  messages: ${result.messageCount} (${result.fieldCount} fields)`);
  for (const message of result.messages) lines.push(`    - ${message.name} (${message.count} fields, line ${message.line})`);
  lines.push(`  enums: ${result.enumCount} (${result.enumValueCount} values)`);
  for (const enumInfo of result.enums) lines.push(`    - ${enumInfo.name} (${enumInfo.count} values, line ${enumInfo.line})`);
  lines.push(`  violations: ${result.violations.length}`);
  for (const violation of result.violations) {
    lines.push(`    - line ${violation.line} [${violation.kind}]: ${violation.message}`);
  }
  return lines.join("\n");
}

if (import.meta.main) {
  const target = process.argv[2] ?? "proto/preet_ipc.proto";
  try {
    const text = await readFile(target, "utf8");
    const result = checkProtoText(text);
    const output = formatResult(target, result);
    if (result.ok) console.log(output);
    else console.error(output);
    process.exit(result.ok ? 0 : 1);
  } catch (error) {
    console.error(`proto_check: failed to read ${target}: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
