import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { checkProtoText } from "./proto_check";

const CLEAN_PROTO = `syntax = "proto3";

package test.v1;

enum Color {
  COLOR_UNSPECIFIED = 0;
  COLOR_RED = 1;
}

message Point {
  float x = 1;
  float y = 2;
  uint32 id = 3;
  oneof extra {
    string label = 4;
  }
}
`;

describe("proto_check", () => {
  test("clean proto3 passes and reports messages, enums and counts", () => {
    const result = checkProtoText(CLEAN_PROTO);
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
    expect(result.syntax).toBe("proto3");
    expect(result.messages.map((message) => [message.name, message.count])).toEqual([["Point", 4]]);
    expect(result.enums.map((entry) => [entry.name, entry.count])).toEqual([["Color", 2]]);
    expect(result.messageCount).toBe(1);
    expect(result.enumCount).toBe(1);
    expect(result.fieldCount).toBe(4);
    expect(result.enumValueCount).toBe(2);
  });

  test("comments and reserved declarations do not confuse parsing", () => {
    const result = checkProtoText(`syntax = "proto3";
// message fake { string nope = 1; }
/* enum AlsoFake { A = 0; } */
message Real {
  reserved 2, 15 to 20, 19000;
  string text = 1;
}
`);
    expect(result.ok).toBe(true);
    expect(result.messages.map((message) => message.name)).toEqual(["Real"]);
    expect(result.enums).toEqual([]);
    expect(result.fieldCount).toBe(1);
  });

  test("missing proto3 header fails", () => {
    const missing = checkProtoText(`message Foo { string a = 1; }`);
    expect(missing.ok).toBe(false);
    expect(missing.syntax).toBeNull();
    expect(missing.violations.some((violation) => violation.kind === "syntax")).toBe(true);

    const proto2 = checkProtoText(`syntax = "proto2";
message Foo { optional string a = 1; }
`);
    expect(proto2.ok).toBe(false);
    expect(proto2.syntax).toBe("proto2");
    expect(proto2.violations.some((violation) => violation.kind === "syntax")).toBe(true);
  });

  test("duplicate field number in a message fails", () => {
    const result = checkProtoText(`syntax = "proto3";
message Dup {
  string a = 1;
  string b = 1;
}
`);
    expect(result.ok).toBe(false);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0].kind).toBe("duplicate-field-number");
    expect(result.violations[0].line).toBe(4);
    expect(result.violations[0].message).toContain("duplicate field number 1");
  });

  test("duplicate across oneof and outer message fields fails", () => {
    const result = checkProtoText(`syntax = "proto3";
message DupOneof {
  string a = 1;
  oneof pick {
    string b = 1;
  }
}
`);
    expect(result.ok).toBe(false);
    expect(result.violations.some((violation) => violation.kind === "duplicate-field-number")).toBe(true);
  });

  test("duplicate enum value fails while enum zero is allowed", () => {
    const result = checkProtoText(`syntax = "proto3";
enum Bad {
  BAD_UNSPECIFIED = 0;
  BAD_OTHER = 0;
}
`);
    expect(result.ok).toBe(false);
    expect(result.violations.some((violation) => violation.kind === "duplicate-field-number")).toBe(true);
  });

  test("field number 0 in a message fails", () => {
    const result = checkProtoText(`syntax = "proto3";
message Zero {
  string a = 0;
}
`);
    expect(result.ok).toBe(false);
    expect(result.violations.some((violation) => violation.kind === "zero-field-number")).toBe(true);
  });

  test("reserved field number 19000 and 19999 fail", () => {
    for (const number of [19000, 19500, 19999]) {
      const result = checkProtoText(`syntax = "proto3";
message Reserved {
  string a = ${number};
}
`);
      expect(result.ok).toBe(false);
      expect(result.violations.some((violation) => violation.kind === "reserved-field-number")).toBe(true);
    }
  });

  test("excluded N40 tokens fail case-insensitively", () => {
    for (const token of ["ListenBrainz", "LAST.FM", "lastfm", "discord_rpc", "Discord-RPC"]) {
      const result = checkProtoText(`syntax = "proto3";
// ${token}
message M { string a = 1; }
`);
      expect(result.ok).toBe(false);
      expect(result.violations.some((violation) => violation.kind === "excluded-token")).toBe(true);
    }
  });

  test("actual proto/preet_ipc.proto passes", async () => {
    const text = await readFile(join(import.meta.dir, "..", "proto", "preet_ipc.proto"), "utf8");
    const result = checkProtoText(text);
    expect(result.violations).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.syntax).toBe("proto3");
    expect(result.messageCount).toBe(12);
    expect(result.enumCount).toBe(3);
    expect(result.messages.map((message) => message.name)).toContain("CommandEnvelope");
    expect(result.messages.map((message) => message.name)).toContain("EventEnvelope");
    expect(result.enums.map((entry) => entry.name)).toEqual(["ClientKind", "PlayerStatus", "RepeatMode"]);
    expect(result.fieldCount).toBe(91);
    expect(result.enumValueCount).toBe(14);
  });
});
