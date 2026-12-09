export type GenerateApiSpecOptions = {
  help: boolean;
  includeInternal: boolean;
  outputFile: string;
  useProd: boolean;
};

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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

const canonicalizeObjectFields = (
  value: Record<string, unknown>,
): Record<string, unknown> => {
  const sortedValue: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort(compareCodePoint)) {
    const field = value[key];
    sortedValue[key] = isRecord(field)
      ? { ...field, fieldType: canonicalizeValidator(field.fieldType) }
      : field;
  }
  return sortedValue;
};

const canonicalizeRecordValidator = (
  validator: Record<string, unknown>,
): Record<string, unknown> => {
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
};

const canonicalizeFunctionValidator = (
  validator: Record<string, unknown>,
): Record<string, unknown> => {
  return {
    ...validator,
    ...(validator.args !== undefined
      ? { args: canonicalizeValidator(validator.args) }
      : {}),
    ...(validator.returns !== undefined
      ? { returns: canonicalizeValidator(validator.returns) }
      : {}),
  };
};

export const canonicalizeValidator = (validator: unknown): unknown => {
  if (!isRecord(validator)) {
    return validator;
  }

  switch (validator.type) {
    case "array":
      return { ...validator, value: canonicalizeValidator(validator.value) };
    case "function":
      return canonicalizeFunctionValidator(validator);
    case "object":
      return isRecord(validator.value)
        ? { ...validator, value: canonicalizeObjectFields(validator.value) }
        : validator;
    case "record":
      return canonicalizeRecordValidator(validator);
    case "union":
      return Array.isArray(validator.value)
        ? { ...validator, value: validator.value.map(canonicalizeValidator) }
        : validator;
    default:
      return validator;
  }
};

export const canonicalizeFunctionSpec = (
  rawSpec: unknown,
): Record<string, unknown> => {
  if (!isRecord(rawSpec) || !Array.isArray(rawSpec.functions)) {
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

const requireNonEmptyOptionValue = (
  flag: string,
  value: string | undefined,
): string => {
  if (!value) {
    throw new Error(`${flag} requires a non-empty path.`);
  }
  return value;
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
      options.outputFile = requireNonEmptyOptionValue(
        "--output-file",
        argv[index + 1],
      );
      index += 1;
    } else if (arg.startsWith("--output-file=")) {
      options.outputFile = requireNonEmptyOptionValue(
        "--output-file",
        arg.slice("--output-file=".length),
      );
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
