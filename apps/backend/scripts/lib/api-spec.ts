export type GenerateApiSpecOptions = {
  help: boolean;
  includeInternal: boolean;
  outputFile: string;
  useProd: boolean;
};

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

const isUnknownArray = (value: unknown): value is readonly unknown[] => {
  return Array.isArray(value);
};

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
  if (!isRecord(validator)) {
    return validator;
  }

  if (validator.type === "object" && isRecord(validator.value)) {
    const sortedValue: Record<string, unknown> = {};
    for (const key of Object.keys(validator.value).sort(compareCodePoint)) {
      const field = validator.value[key];
      sortedValue[key] = isRecord(field)
        ? { ...field, fieldType: canonicalizeValidator(field.fieldType) }
        : field;
    }
    return { ...validator, value: sortedValue };
  }

  if (validator.type === "array") {
    return { ...validator, value: canonicalizeValidator(validator.value) };
  }

  if (validator.type === "union" && Array.isArray(validator.value)) {
    return { ...validator, value: validator.value.map(canonicalizeValidator) };
  }

  if (validator.type === "record") {
    return {
      ...validator,
      keys: canonicalizeValidator(validator.keys),
      values: isRecord(validator.values)
        ? {
            ...validator.values,
            fieldType: canonicalizeValidator(validator.values.fieldType),
          }
        : validator.values,
    };
  }

  if (validator.type === "function") {
    return {
      ...validator,
      ...(validator.args !== undefined
        ? { args: canonicalizeValidator(validator.args) }
        : {}),
      ...(validator.returns !== undefined
        ? { returns: canonicalizeValidator(validator.returns) }
        : {}),
    };
  }

  return validator;
};

export const canonicalizeFunctionSpec = (
  rawSpec: unknown,
): Record<string, unknown> => {
  if (!isRecord(rawSpec) || !isUnknownArray(rawSpec.functions)) {
    throw new Error(
      "Unexpected convex function-spec JSON format (missing functions array).",
    );
  }

  const canonicalFunctions = [...rawSpec.functions]
    .map((entry: unknown) => {
      if (!isRecord(entry)) {
        return entry;
      }
      return {
        ...entry,
        ...(entry.args !== undefined
          ? { args: canonicalizeValidator(entry.args) }
          : {}),
        ...(entry.returns !== undefined
          ? { returns: canonicalizeValidator(entry.returns) }
          : {}),
      };
    })
    .sort((left, right) => {
      const leftRecord = isRecord(left) ? left : {};
      const rightRecord = isRecord(right) ? right : {};
      const idCmp = compareCodePoint(
        typeof leftRecord.identifier === "string" ? leftRecord.identifier : "",
        typeof rightRecord.identifier === "string"
          ? rightRecord.identifier
          : "",
      );
      if (idCmp !== 0) {
        return idCmp;
      }
      return compareCodePoint(
        typeof leftRecord.functionType === "string"
          ? leftRecord.functionType
          : "",
        typeof rightRecord.functionType === "string"
          ? rightRecord.functionType
          : "",
      );
    });

  return {
    ...rawSpec,
    functions: canonicalFunctions,
  };
};

export const parseGenerateApiSpecArgs = (
  argv: readonly string[],
): GenerateApiSpecOptions => {
  const options: GenerateApiSpecOptions = {
    help: false,
    includeInternal: false,
    outputFile: "api-spec/api.ts",
    useProd: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) {
      continue;
    }

    if (arg === "--output-file") {
      const next = argv[index + 1];
      if (!next) {
        throw new Error("--output-file requires a non-empty path.");
      }
      options.outputFile = next;
      index += 1;
    } else if (arg.startsWith("--output-file=")) {
      const value = arg.slice("--output-file=".length);
      if (value.length === 0) {
        throw new Error("--output-file requires a non-empty path.");
      }
      options.outputFile = value;
    } else if (arg === "--prod") {
      options.useProd = true;
    } else if (arg === "--include-internal") {
      options.includeInternal = true;
    } else if (arg === "-h" || arg === "--help") {
      options.help = true;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return options;
};
