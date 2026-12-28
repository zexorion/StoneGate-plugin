import fs from "fs";

const pkg = JSON.parse(fs.readFileSync("package.json", "utf-8"));
const manifest = JSON.parse(fs.readFileSync("manifest.json", "utf-8"));
const versions = JSON.parse(fs.readFileSync("versions.json", "utf-8"));

const errors = [];

if (pkg.version !== manifest.version) {
  errors.push(`package.json version (${pkg.version}) does not match manifest.json version (${manifest.version}).`);
}

if (!(manifest.version in versions)) {
  errors.push(`versions.json is missing entry for manifest.json version (${manifest.version}).`);
} else if (versions[manifest.version] !== manifest.minAppVersion) {
  errors.push(
    `versions.json["${manifest.version}"] (${versions[manifest.version]}) does not match manifest.json minAppVersion (${manifest.minAppVersion}).`
  );
}

if (errors.length > 0) {
  for (const err of errors) {
    console.error(`Version check failed: ${err}`);
  }
  process.exit(1);
}

console.log(`Version check passed: ${manifest.version} (minAppVersion ${manifest.minAppVersion})`);
