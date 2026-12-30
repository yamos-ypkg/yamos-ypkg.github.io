#!/usr/bin/env node
/* YamOS ypkg Package Registry — Ed25519 Signer & Verifier
 * Zero external dependencies (uses Node.js built-in crypto).
 *
 * Usage:
 *   node tools/sign_registry.mjs --sign --verify
 *   node tools/sign_registry.mjs --verify
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PKG_DIR = path.join(ROOT, 'packages');
const KEY_DIR = path.join(ROOT, '.keys');
const PRIV_PATH = path.join(KEY_DIR, 'registry.pem');
const PUB_ROOT = path.join(ROOT, 'registry.pub');
const PUB_PKG = path.join(PKG_DIR, 'registry.pub');

const args = new Set(process.argv.slice(2));
const doSign = args.has('--sign');
const doVerify = args.has('--verify') || !doSign;

function readUtf8(p) {
  return fs.readFileSync(p, 'utf8');
}

function writeUtf8LF(p, text) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const normalized = String(text).replace(/\r\n/g, '\n');
  fs.writeFileSync(p, Buffer.from(normalized, 'utf8'));
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function loadOrCreateKeyPair() {
  if (fs.existsSync(PRIV_PATH)) {
    const pem = fs.readFileSync(PRIV_PATH, 'utf8');
    const privateKey = crypto.createPrivateKey(pem);
    const publicKey = crypto.createPublicKey(privateKey);
    return { privateKey, publicKey, created: false };
  }
  fs.mkdirSync(KEY_DIR, { recursive: true });
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  fs.writeFileSync(PRIV_PATH, pem, { mode: 0o600 });
  return { privateKey, publicKey, created: true };
}

function rawPubHex(publicKey) {
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  if (spki.length < 32) {
    throw new Error('Unexpected Ed25519 SPKI DER length: ' + spki.length);
  }
  return spki.subarray(spki.length - 32).toString('hex').toLowerCase();
}

function publicKeyFromRawHex(hex) {
  const clean = hex.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(clean)) {
    throw new Error('Invalid Ed25519 public key hex (expected 64 hex chars)');
  }
  // RFC 8410 Ed25519 SubjectPublicKeyInfo prefix: 302a300506032b6570032100
  const prefix = Buffer.from('302a300506032b6570032100', 'hex');
  const spki = Buffer.concat([prefix, Buffer.from(clean, 'hex')]);
  return crypto.createPublicKey({ key: spki, format: 'der', type: 'spki' });
}

function parseCatalogPackages(catalogText) {
  return catalogText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => {
      const cols = l.split('\t');
      return {
        name: (cols[0] || '').trim(),
        latest: (cols[1] || '').trim(),
        versions: (cols[2] || '').split(',').map((v) => v.trim()).filter(Boolean),
      };
    })
    .filter((p) => p.name);
}

function signFile(privateKey, filePath) {
  const bytes = fs.readFileSync(filePath);
  const sig = crypto.sign(null, bytes, privateKey).toString('hex').toLowerCase();
  writeUtf8LF(filePath + '.sig', sig + '\n');
  return sig;
}

function verifyFile(publicKey, filePath) {
  const sigPath = filePath + '.sig';
  if (!fs.existsSync(filePath)) return { ok: false, reason: 'missing file: ' + path.relative(ROOT, filePath) };
  if (!fs.existsSync(sigPath)) return { ok: false, reason: 'missing sig: ' + path.relative(ROOT, sigPath) };
  const bytes = fs.readFileSync(filePath);
  const sigHex = readUtf8(sigPath).trim();
  if (!/^[0-9a-f]{128}$/.test(sigHex)) {
    return { ok: false, reason: 'malformed sig hex: ' + path.relative(ROOT, sigPath) };
  }
  const ok = crypto.verify(null, bytes, publicKey, Buffer.from(sigHex, 'hex'));
  return ok
    ? { ok: true, path: path.relative(ROOT, sigPath) }
    : { ok: false, reason: 'Ed25519 mismatch: ' + path.relative(ROOT, sigPath) };
}

function runSign() {
  const { privateKey, publicKey, created } = loadOrCreateKeyPair();
  const pubHex = rawPubHex(publicKey);
  console.log(created ? 'Generated new Ed25519 keypair in .keys/registry.pem' : 'Loaded Ed25519 keypair from .keys/registry.pem');
  console.log('Public key (64-hex): ' + pubHex);

  writeUtf8LF(PUB_ROOT, pubHex + '\n');
  writeUtf8LF(PUB_PKG, pubHex + '\n');

  const regTomlPath = path.join(PKG_DIR, 'registry.toml');
  let regToml = readUtf8(regTomlPath).replace(/\r\n/g, '\n');
  if (/^public_key\s*=\s*"[^"]*"/m.test(regToml)) {
    regToml = regToml.replace(/^public_key\s*=\s*"[^"]*"/m, `public_key = "${pubHex}"`);
  } else {
    regToml = regToml.trimEnd() + `\npublic_key = "${pubHex}"\n`;
  }
  writeUtf8LF(regTomlPath, regToml);

  const catalogPath = path.join(PKG_DIR, 'catalog.txt');
  const advisoriesPath = path.join(PKG_DIR, 'advisories.txt');
  const packages = parseCatalogPackages(readUtf8(catalogPath));

  let signedCount = 0;

  // Sign root metadata
  for (const rootFile of [regTomlPath, catalogPath, advisoriesPath]) {
    writeUtf8LF(rootFile, readUtf8(rootFile));
    signFile(privateKey, rootFile);
    signedCount++;
  }

  // Per-package hashes & signatures
  for (const pkg of packages) {
    const pkgPath = path.join(PKG_DIR, pkg.name);
    const idxPath = path.join(pkgPath, 'index.txt');
    writeUtf8LF(idxPath, readUtf8(idxPath));
    signFile(privateKey, idxPath);
    signedCount++;

    for (const ver of pkg.versions) {
      const verDir = path.join(pkgPath, ver);
      const ypkgTomlPath = path.join(verDir, 'ypkg.toml');
      const ypkgManifestPath = path.join(verDir, `${pkg.name}.ypkg`);
      const releaseTomlPath = path.join(verDir, 'release.toml');
      const shaPath = path.join(verDir, 'sha256.txt');
      const mshaPath = path.join(verDir, 'manifest.sha256');

      // Normalize LF on unsigned inputs
      writeUtf8LF(ypkgTomlPath, readUtf8(ypkgTomlPath));
      if (fs.existsSync(ypkgManifestPath)) {
        writeUtf8LF(ypkgManifestPath, readUtf8(ypkgManifestPath));
      }

      // Compute payload sha256.txt (use real payload binary for yamtool if present)
      const realPayload = path.join(PKG_DIR, 'payload', pkg.name);
      let payloadSha;
      if (fs.existsSync(realPayload)) {
        payloadSha = sha256Hex(fs.readFileSync(realPayload));
      } else if (fs.existsSync(ypkgManifestPath)) {
        payloadSha = sha256Hex(fs.readFileSync(ypkgManifestPath));
      } else {
        payloadSha = sha256Hex(fs.readFileSync(ypkgTomlPath));
      }
      writeUtf8LF(shaPath, payloadSha + '\n');

      // Compute manifest.sha256 from ypkg.toml
      const manifestSha = sha256Hex(fs.readFileSync(ypkgTomlPath));
      writeUtf8LF(mshaPath, manifestSha + '\n');

      // Keep release.toml payload_sha256 aligned
      let rel = readUtf8(releaseTomlPath).replace(/\r\n/g, '\n');
      if (/^payload_sha256\s*=\s*"[^"]*"/m.test(rel)) {
        rel = rel.replace(/^payload_sha256\s*=\s*"[^"]*"/m, `payload_sha256 = "${payloadSha}"`);
      }
      writeUtf8LF(releaseTomlPath, rel);

      for (const f of [releaseTomlPath, shaPath, mshaPath]) {
        signFile(privateKey, f);
        signedCount++;
      }
    }
  }

  console.log(`Signed ${signedCount} Ed25519 artifacts across ${packages.length} packages.`);
}

function runVerify() {
  const pubHex = readUtf8(PUB_ROOT).trim().toLowerCase();
  const pkgPubHex = readUtf8(PUB_PKG).trim().toLowerCase();
  const failures = [];

  if (pubHex !== pkgPubHex) {
    failures.push('registry.pub and packages/registry.pub do not match');
  }

  const regToml = readUtf8(path.join(PKG_DIR, 'registry.toml'));
  const m = regToml.match(/^public_key\s*=\s*"([^"]*)"/m);
  if (!m || m[1].trim().toLowerCase() !== pubHex) {
    failures.push('packages/registry.toml public_key does not match registry.pub');
  }

  const publicKey = publicKeyFromRawHex(pubHex);
  const catalogPath = path.join(PKG_DIR, 'catalog.txt');
  const packages = parseCatalogPackages(readUtf8(catalogPath));

  const filesToCheck = [
    path.join(PKG_DIR, 'registry.toml'),
    catalogPath,
    path.join(PKG_DIR, 'advisories.txt'),
  ];

  for (const pkg of packages) {
    const pkgPath = path.join(PKG_DIR, pkg.name);
    const idxPath = path.join(pkgPath, 'index.txt');
    if (!fs.existsSync(idxPath)) {
      failures.push(`missing package index: packages/${pkg.name}/index.txt`);
      continue;
    }
    const idxVersions = readUtf8(idxPath)
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));

    for (const v of pkg.versions) {
      if (!idxVersions.includes(v)) {
        failures.push(`version ${v} missing in packages/${pkg.name}/index.txt`);
      }
    }

    filesToCheck.push(idxPath);
    for (const v of pkg.versions) {
      const verDir = path.join(pkgPath, v);
      for (const rel of ['release.toml', 'sha256.txt', 'manifest.sha256']) {
        filesToCheck.push(path.join(verDir, rel));
      }
      if (!fs.existsSync(path.join(verDir, 'ypkg.toml'))) {
        failures.push(`missing manifest: packages/${pkg.name}/${v}/ypkg.toml`);
      }
    }
  }

  let verified = 0;
  for (const f of filesToCheck) {
    const res = verifyFile(publicKey, f);
    if (res.ok) {
      verified++;
    } else {
      failures.push(res.reason);
    }
  }

  if (failures.length > 0) {
    console.error(`VERIFICATION FAILED (${failures.length} error(s)):`);
    for (const err of failures) console.error('  - ' + err);
    process.exit(1);
  }

  console.log(`VERIFIED OK: ${verified}/${filesToCheck.length} Ed25519 signatures valid across ${packages.length} packages.`);
}

if (doSign) runSign();
if (doVerify) runVerify();
