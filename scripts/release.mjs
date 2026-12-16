// Run only after collecting complete builds from all three platforms.
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createPublicKey, createHash, verify } from "node:crypto";
import { join } from "node:path";
import assert from "node:assert/strict";

const { version } = JSON.parse(readFileSync("package.json"));
const config = JSON.parse(readFileSync("src-tauri/tauri.conf.json"));
assert.equal(config.version, version);
assert.match(version, /^\d+\.\d+\.\d+$/);
assert.ok(
  readFileSync("src-tauri/Cargo.toml", "utf8").includes(
    'version = "' + version + '"',
  ),
);
if (process.env.GITHUB_REF_TYPE === "tag")
  assert.equal(process.env.GITHUB_REF_NAME, "v" + version);
const root = join("Release", version);
const platforms = {
  "darwin-universal": "DarkBurn.app.tar.gz",
  "windows-x86_64": "darkburn.exe",
  "linux-x86_64-deb": "DarkBurn-Mint-amd64.deb",
  "linux-x86_64": "DarkBurn-Linux-x64",
};
const artifacts = [
  ...Object.values(platforms),
  "DarkBurn-Windows-x64-portable.zip",
  "DarkBurn-macOS-Universal.zip",
  "DarkBurn-Setup-x64.exe",
  "DarkBurn-Linux-x64.tar.gz",
];
const decode = (s) => Buffer.from(s, "base64");
const key = decode(
  decode(config.plugins.updater.pubkey).toString().split("\n")[1],
);
const publicKey = createPublicKey({
  key: Buffer.concat([
    Buffer.from("302a300506032b6570032100", "hex"),
    key.subarray(10),
  ]),
  format: "der",
  type: "spki",
});
function checkSignature(data, signed, name, expectedVersion = version) {
  const [, raw, trusted, seal] = decode(signed)
    .toString()
    .trim()
    .split(/\r?\n/);
  const packet = decode(raw);
  const sig = packet.subarray(10);
  assert.equal(packet.subarray(0, 2).toString(), "ED");
  assert.deepEqual(packet.subarray(2, 10), key.subarray(2, 10));
  assert.ok(trusted.startsWith("trusted comment: "));
  const comment = trusted.slice(17);
  assert.ok(comment.split("\t").includes("version:" + expectedVersion));
  assert.ok(comment.split("\t").includes("file:" + name));
  assert.ok(
    verify(
      null,
      createHash("blake2b512").update(data).digest(),
      publicKey,
      sig,
    ),
  );
  assert.ok(
    verify(
      null,
      Buffer.concat([sig, Buffer.from(comment)]),
      publicKey,
      decode(seal),
    ),
  );
}
if (process.argv[2] === "--verify-mint") {
  const published = JSON.parse(readFileSync("latest.json"));
  const name = platforms["linux-x86_64-deb"];
  const payload = published.platforms["linux-x86_64-deb"];
  assert.match(published.version, /^\d+\.\d+\.\d+$/);
  assert.equal(
    payload.url,
    "https://github.com/katherinebytes/DarkBurn/releases/download/v" +
      published.version +
      "/" +
      name,
  );
  checkSignature(
    readFileSync(name),
    payload.signature,
    name,
    published.version,
  );
  console.log("Signed Mint package", published.version);
  process.exit(0);
}
const manifest = { version, pub_date: new Date().toISOString(), platforms: {} };
for (const [target, asset] of Object.entries(platforms)) {
  const file = join(root, asset);
  execFileSync(
    "node_modules/.bin/tauri",
    ["signer", "sign", "--app-version", version, file],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
  const signature = readFileSync(file + ".sig", "utf8").trim();
  checkSignature(readFileSync(file), signature, asset);
  manifest.platforms[target] = {
    signature,
    url:
      "https://github.com/katherinebytes/DarkBurn/releases/download/v" +
      version +
      "/" +
      asset,
  };
  console.log("Verified", target, asset);
}
writeFileSync(
  join(root, "latest.json"),
  JSON.stringify(manifest, null, 2) + "\n",
);
artifacts.push("latest.json");
writeFileSync(
  join(root, "SHA256SUMS"),
  artifacts
    .sort()
    .map(
      (file) =>
        createHash("sha256")
          .update(readFileSync(join(root, file)))
          .digest("hex") +
        "  " +
        file +
        "\n",
    )
    .join(""),
);
