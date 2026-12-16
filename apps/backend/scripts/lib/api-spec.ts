import { parseArgs } from "node:util";
import { z } from "zod";

export type GenerateApiSpecOptions = {
  help: boolean;
  includeInternal: boolean;
  outputFile: string;
  useProd: boolean;
};

const recordSchema = z.record(z.string(), z.unknown());

const functionSpecSchema = z.looseObject({
  functions: z.array(z.unknown()),
});

const functionEntrySortKeySchema = z
  .object({
    functionType: z.string().catch(""),
    identifier: z.string().catch(""),
  })
  .catch({ functionType: "", identifier: "" });

const compareCodePoint = (a: string, b: string): number => {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
};

export const canonicalizeValidator = (validator: unknown): unknown => {
  const parsed = recordSchema.safeParse(validator);
  if (!parsed.success) {
    return validator;
  }

  const record = parsed.data;

  if (record.type === "object") {
    const parsedValue = recordSchema.safeParse(record.value);
    if (parsedValue.success) {
      const sortedValue: Record<string, unknown> = {};
      for (const key of Object.keys(parsedValue.data).sort(compareCodePoint)) {
        const field = parsedValue.data[key];
        const parsedField = recordSchema.safeParse(field);
        sortedValue[key] = parsedField.success
          ? {
              ...parsedField.data,
              fieldType: canonicalizeValidator(parsedField.data.fieldType),
            }
          : field;
      }
      return { ...record, value: sortedValue };
    }
  }

  if (record.type === "array") {
    return { ...record, value: canonicalizeValidator(record.value) };
  }

  if (record.type === "union" && Array.isArray(record.value)) {
    return { ...record, value: record.value.map(canonicalizeValidator) };
  }

  if (record.type === "record") {
    const parsedValues = recordSchema.safeParse(record.values);
    return {
      ...record,
      keys: canonicalizeValidator(record.keys),
      values: parsedValues.success
        ? {
            ...parsedValues.data,
            fieldType: canonicalizeValidator(parsedValues.data.fieldType),
          }
        : record.values,
    };
  }

  if (record.type === "function") {
    return {
      ...record,
      ...(record.args !== undefined
        ? { args: canonicalizeValidator(record.args) }
        : {}),
      ...(record.returns !== undefined
        ? { returns: canonicalizeValidator(record.returns) }
        : {}),
    };
  }

  return record;
};

export const canonicalizeFunctionSpec = (
  rawSpec: unknown,
): Record<string, unknown> => {
  const parsedSpec = functionSpecSchema.safeParse(rawSpec);
  if (!parsedSpec.success) {
    throw new Error(
      "Unexpected convex function-spec JSON format (missing functions array).",
    );
  }

  const canonicalFunctions = parsedSpec.data.functions
    .map((entry: unknown) => {
      const parsedEntry = recordSchema.safeParse(entry);
      if (!parsedEntry.success) {
        return entry;
      }
      return {
        ...parsedEntry.data,
        ...(parsedEntry.data.args !== undefined
          ? { args: canonicalizeValidator(parsedEntry.data.args) }
          : {}),
        ...(parsedEntry.data.returns !== undefined
          ? { returns: canonicalizeValidator(parsedEntry.data.returns) }
          : {}),
      };
    })
    .sort((left, right) => {
      const leftKey = functionEntrySortKeySchema.parse(left);
      const rightKey = functionEntrySortKeySchema.parse(right);
      const idCmp = compareCodePoint(leftKey.identifier, rightKey.identifier);
      if (idCmp !== 0) {
        return idCmp;
      }
      return compareCodePoint(leftKey.functionType, rightKey.functionType);
    });

  return {
    ...parsedSpec.data,
    functions: canonicalFunctions,
  };
};

export const parseGenerateApiSpecArgs = (
  argv: readonly string[],
): GenerateApiSpecOptions => {
  const { values } = parseArgs({
    allowPositionals: false,
    args: [...argv],
    options: {
      help: { short: "h", type: "boolean" },
      "include-internal": { type: "boolean" },
      "output-file": { type: "string" },
      prod: { type: "boolean" },
    },
  });

  if (
    values["output-file"] !== undefined &&
    values["output-file"].length === 0
  ) {
    throw new Error("--output-file requires a non-empty path.");
  }

  return {
    help: values.help ?? false,
    includeInternal: values["include-internal"] ?? false,
    outputFile: values["output-file"] ?? "api-spec/api.ts",
    useProd: values.prod ?? false,
  };
};
