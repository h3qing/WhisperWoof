#!/usr/bin/env node
// Run on Apple Silicon against the exact artifact destined for download.
// No user profile, microphone, model downloads or running inference servers.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const asar = require("@electron/asar");
const { installedBinaryNames } = require("./download-sherpa-onnx");

function verifyArchive(resources, info, version) {
  const archive = path.join(resources, "app.asar");
  const header = asar.getRawHeader(archive).headerString;
  const integrity = info.ElectronAsarIntegrity?.["Resources/app.asar"];
  assert.equal(integrity?.algorithm, "SHA256", "missing Electron ASAR integrity metadata");
  assert.equal(createHash("sha256").update(header).digest("hex"), integrity.hash, "ASAR hash");
  const read = (file) => {
    const bytes = asar.extractFile(archive, file);
    assert.ok(bytes.length, `Empty ASAR entry: ${file}`);
    return bytes;
  };
  const pkg = JSON.parse(read("package.json").toString());
  assert.equal(pkg.version, version, "package.json version");
  assert.equal(pkg.main, "main.js");
  read(pkg.main);
  read("preload.js");
  const html = read("src/dist/index.html").toString();
  const assets = [...html.matchAll(/(?:src|href)="\.\/(assets\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(
    assets.some((file) => file.endsWith(".js")),
    "missing renderer script"
  );
  for (const asset of assets) read("src/dist/" + asset);
}

function verifyEngines(bin, env, run = execFileSync) {
  const groups = [
    [["llama-server-darwin-arm64"], false],
    [["whisper-server-darwin-arm64"], env.ALLOW_MISSING_WHISPER === "1"],
    [installedBinaryNames("darwin-arm64"), env.ALLOW_MISSING_SHERPA === "1"],
  ];
  for (const [names, optional] of groups) {
    for (const name of names) {
      const file = path.join(bin, name);
      // Only a failed optional download can justify absence. A binary that
      // was bundled but can't run (e.g. missing dylib) always fails the gate.
      if (optional && !fs.existsSync(file)) {
        console.warn(`No ${name} bundled, using runtime fallback`);
        continue;
      }
      fs.accessSync(file, fs.constants.X_OK);
      run(file, ["--help"], { timeout: 15000, killSignal: "SIGKILL", stdio: "pipe" });
      console.log(`OK ${name}`);
    }
  }
}

function verifyApp(app, version) {
  execFileSync("codesign", ["--verify", "--deep", "--strict", app]);
  if (process.env.HAS_SIGNING === "true") {
    execFileSync("spctl", ["--assess", "--type", "execute", app]);
  }
  const contents = path.join(app, "Contents");
  const info = JSON.parse(
    execFileSync("plutil", ["-convert", "json", "-o", "-", path.join(contents, "Info.plist")])
  );
  assert.equal(info.CFBundleIdentifier, "com.whisperwoof.app");
  assert.equal(info.CFBundleShortVersionString, version, "Info.plist version");
  execFileSync("lipo", [path.join(contents, "MacOS", "WhisperWoof"), "-verify_arch", "arm64"]);
  const resources = path.join(contents, "Resources");
  verifyArchive(resources, info, version);
  verifyEngines(path.join(resources, "bin"), process.env);

  // Use the packaged N-API binding, never the build machine's node_modules.
  const Database = require(
    path.join(resources, "app.asar.unpacked", "node_modules", "better-sqlite3-multiple-ciphers")
  );
  const db = new Database(":memory:");
  try {
    db.exec("CREATE TABLE smoke(value TEXT)");
    db.prepare("INSERT INTO smoke VALUES (?)").run(version);
    assert.equal(db.prepare("SELECT value FROM smoke").get().value, version);
  } finally {
    db.close();
  }
}

if (require.main === module) {
  assert.equal(process.platform, "darwin");
  assert.equal(process.arch, "arm64");
  assert.equal(process.argv.length, 3, "Expected one macOS arm64 ZIP");
  const zip = path.resolve(process.argv[2]);
  const version = fs.readFileSync(path.join(__dirname, "..", "VERSION"), "utf8").trim();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "whisperwoof-smoke-"));
  try {
    execFileSync("ditto", ["-x", "-k", zip, dir], { timeout: 120000 });
    verifyApp(path.join(dir, "WhisperWoof.app"), version);
    console.log(`Verified WhisperWoof ${version}: ${path.basename(zip)}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { verifyApp, verifyEngines };
