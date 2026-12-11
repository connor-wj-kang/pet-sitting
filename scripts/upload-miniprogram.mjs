import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const loadMiniprogramCi = () => {
  const ciDir = process.env.MINIPROGRAM_CI_DIR?.trim();
  const basePath = ciDir
    ? path.join(path.resolve(ciDir), "package.json")
    : import.meta.url;
  const requireFromBase = createRequire(basePath);
  const packageName = ["miniprogram", "ci"].join("-");

  return requireFromBase(packageName);
};

const main = async () => {
  const repoRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
  );
  const projectPath = path.join(repoRoot, "apps", "miniprogram", "miniprogram");
  const projectConfig = JSON.parse(
    fs.readFileSync(path.join(projectPath, "project.config.json"), "utf8"),
  );

  const appid = process.env.WECHAT_APPID?.trim() || projectConfig.appid;
  const privateKey = process.env.WECHAT_MINIPROGRAM_PRIVATE_KEY?.trim();
  const version =
    process.env.MINIPROGRAM_VERSION?.trim() ||
    new Date()
      .toISOString()
      .replace(/[-:TZ.]/g, "")
      .slice(0, 14);
  const desc = process.env.MINIPROGRAM_DESC?.trim() || "ci upload";
  const robot = Number(process.env.MINIPROGRAM_ROBOT || "1");

  if (!appid) {
    throw new Error("missing WECHAT_APPID / project.config.json appid");
  }

  if (!/^[a-zA-Z0-9_-]+$/.test(appid)) {
    throw new Error("WECHAT_APPID contains invalid characters");
  }

  if (!privateKey) {
    throw new Error("missing WECHAT_MINIPROGRAM_PRIVATE_KEY");
  }

  if (!Number.isInteger(robot) || robot < 1 || robot > 30) {
    throw new Error("MINIPROGRAM_ROBOT must be an integer between 1 and 30");
  }

  const ci = loadMiniprogramCi();
  const keyDir = fs.mkdtempSync(path.join(os.tmpdir(), "miniprogram-key-"));
  const keyPath = path.join(keyDir, "private.key");

  try {
    fs.writeFileSync(keyPath, privateKey.replace(/\\n/g, "\n"), {
      mode: 0o600,
    });

    const setting = projectConfig.setting ?? {};
    const project = new ci.Project({
      appid,
      ignores: ["node_modules/**/*", "**/.*"],
      privateKeyPath: keyPath,
      projectPath,
      type: "miniProgram",
    });

    const result = await ci.upload({
      desc,
      onProgressUpdate: (info) => {
        process.stdout.write(`${JSON.stringify(info)}\n`);
      },
      project,
      robot,
      setting: {
        autoPrefixWXSS: setting.postcss !== false,
        codeProtect: false,
        es6: setting.es6 !== false,
        es7: true,
        minify: setting.minified !== false,
        minifyJS: setting.minified !== false,
        minifyWXML: setting.minifyWXML !== false,
        minifyWXSS: setting.minifyWXSS !== false,
        useProjectConfig: true,
      },
      version,
    });
    process.stdout.write(
      `${JSON.stringify({ appid, desc, result, robot, version }, null, 2)}\n`,
    );
  } finally {
    fs.rmSync(keyDir, { force: true, recursive: true });
  }
};

await main();
