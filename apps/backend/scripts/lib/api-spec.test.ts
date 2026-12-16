import { describe, expect, it } from "vitest";

import {
  canonicalizeFunctionSpec,
  canonicalizeValidator,
  parseGenerateApiSpecArgs,
} from "./api-spec.ts";

describe("canonicalizeFunctionSpec", () => {
  it("produces identical output regardless of module and function ordering", () => {
    const postgresOrderSpec = {
      functions: [
        {
          args: { type: "object", value: {} },
          functionType: "Query",
          identifier: "health.js:check",
          returns: {
            type: "object",
            value: {
              status: {
                fieldType: { type: "literal", value: "ok" },
                optional: false,
              },
            },
          },
          visibility: { kind: "public" },
        },
        {
          args: { type: "object", value: {} },
          functionType: "Mutation",
          identifier: "testingFunctions.js:clearAll",
          returns: { type: "null" },
          visibility: { kind: "public" },
        },
        {
          args: {
            type: "object",
            value: Object.fromEntries([
              ["status", { fieldType: { type: "string" }, optional: true }],
              [
                "id",
                {
                  fieldType: { tableName: "leads", type: "id" },
                  optional: false,
                },
              ],
            ]),
          },
          functionType: "Mutation",
          identifier: "leads.js:update",
          returns: { type: "null" },
          visibility: { kind: "public" },
        },
        {
          args: { type: "object", value: {} },
          functionType: "Query",
          identifier: "leads.js:get",
          returns: { type: "null" },
          visibility: { kind: "public" },
        },
      ],
      url: "https://example.invalid",
    };

    const sqliteOrderSpec = {
      functions: [
        postgresOrderSpec.functions[3],
        postgresOrderSpec.functions[2],
        postgresOrderSpec.functions[0],
        postgresOrderSpec.functions[1],
      ],
      url: "https://example.invalid",
    };

    const fromPostgres = canonicalizeFunctionSpec(postgresOrderSpec);
    const fromSqlite = canonicalizeFunctionSpec(sqliteOrderSpec);

    expect(JSON.stringify(fromPostgres)).toBe(JSON.stringify(fromSqlite));
    expect(
      (fromPostgres.functions as Array<{ identifier: string }>).map(
        (fn) => fn.identifier,
      ),
    ).toEqual([
      "health.js:check",
      "leads.js:get",
      "leads.js:update",
      "testingFunctions.js:clearAll",
    ]);
  });

  it("canonicalizes nested object, array, record, union, and function validators while preserving union order", () => {
    const validator = {
      type: "object",
      value: Object.fromEntries([
        [
          "zItems",
          {
            fieldType: {
              type: "array",
              value: {
                type: "union",
                value: [
                  {
                    type: "object",
                    value: Object.fromEntries([
                      ["b", { fieldType: { type: "string" }, optional: false }],
                      ["a", { fieldType: { type: "number" }, optional: true }],
                    ]),
                  },
                  { type: "literal", value: "fallback" },
                ],
              },
            },
            optional: false,
          },
        ],
        [
          "aMap",
          {
            fieldType: {
              keys: { type: "string" },
              type: "record",
              values: {
                fieldType: {
                  type: "object",
                  value: Object.fromEntries([
                    ["y", { fieldType: { type: "boolean" }, optional: false }],
                    ["x", { fieldType: { type: "string" }, optional: false }],
                  ]),
                },
                optional: false,
              },
            },
            optional: true,
          },
        ],
      ]),
    };

    const canonical = canonicalizeValidator(validator) as {
      value: Record<string, unknown>;
    };

    expect(Object.keys(canonical.value)).toEqual(["aMap", "zItems"]);
    expect(JSON.stringify(canonical)).toBe(
      JSON.stringify({
        type: "object",
        value: {
          aMap: {
            fieldType: {
              keys: { type: "string" },
              type: "record",
              values: {
                fieldType: {
                  type: "object",
                  value: {
                    x: { fieldType: { type: "string" }, optional: false },
                    y: { fieldType: { type: "boolean" }, optional: false },
                  },
                },
                optional: false,
              },
            },
            optional: true,
          },
          zItems: {
            fieldType: {
              type: "array",
              value: {
                type: "union",
                value: [
                  {
                    type: "object",
                    value: {
                      a: { fieldType: { type: "number" }, optional: true },
                      b: { fieldType: { type: "string" }, optional: false },
                    },
                  },
                  { type: "literal", value: "fallback" },
                ],
              },
            },
            optional: false,
          },
        },
      }),
    );
  });

  it("handles HttpAction entries without args or returns", () => {
    const result = canonicalizeFunctionSpec({
      functions: [
        {
          functionType: "HttpAction",
          method: "GET",
          path: "/health",
        },
      ],
      url: "https://example.invalid",
    });

    expect(result.functions).toEqual([
      {
        functionType: "HttpAction",
        method: "GET",
        path: "/health",
      },
    ]);
  });

  it("throws when the functions array is missing", () => {
    expect(() =>
      canonicalizeFunctionSpec({ url: "https://example.invalid" }),
    ).toThrow("Unexpected convex function-spec JSON format");
  });
});

describe("parseGenerateApiSpecArgs", () => {
  it("parses default and explicit CLI flags", () => {
    expect(parseGenerateApiSpecArgs([])).toEqual({
      help: false,
      includeInternal: false,
      outputFile: "api-spec/api.ts",
      useProd: false,
    });

    expect(
      parseGenerateApiSpecArgs([
        "--output-file",
        "/tmp/spec.ts",
        "--prod",
        "--include-internal",
      ]),
    ).toEqual({
      help: false,
      includeInternal: true,
      outputFile: "/tmp/spec.ts",
      useProd: true,
    });

    expect(
      parseGenerateApiSpecArgs(["--output-file=custom/api.ts", "--help"]),
    ).toEqual({
      help: true,
      includeInternal: false,
      outputFile: "custom/api.ts",
      useProd: false,
    });
  });

  it("rejects missing output path or unknown flags", () => {
    expect(() => parseGenerateApiSpecArgs(["--output-file"])).toThrow(
      /--output-file.*argument missing/,
    );
    expect(() => parseGenerateApiSpecArgs(["--output-file="])).toThrow(
      "--output-file requires a non-empty path.",
    );
    expect(() => parseGenerateApiSpecArgs(["--output-file", ""])).toThrow(
      "--output-file requires a non-empty path.",
    );
    expect(() => parseGenerateApiSpecArgs(["--bogus"])).toThrow(
      "Unknown option '--bogus'",
    );
    expect(() => parseGenerateApiSpecArgs(["positional"])).toThrow(
      /Unexpected argument 'positional'/,
    );
  });
});
