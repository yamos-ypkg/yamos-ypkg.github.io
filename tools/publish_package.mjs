#!/usr/bin/env node
/* YamOS ypkg Registry — Package Submission & Maintainer Publish Tool
 * Zero external dependencies (Node.js built-ins only).
 *
 * Community contributor (no private keys needed):
 *   node tools/publish_package.mjs --pr-draft \
 *     --name mytool --version 1.0.0 --elf path/to/mytool.elf \
 *     --desc "My YamOS utility" --owner github-user --repo owner/repo \
 *     --install-path /usr/local/bin/mytool [--license MIT] [--categories cli]
 *
 * Maintainer (signs thin-index and optionally YAMOSYPKG3):
 *   node tools/publish_package.mjs --sign \
 *     --name mytool --version 1.0.0 --elf path/to/mytool.elf \
 *     --desc "My YamOS utility" --owner github-user --repo owner/repo \
 *     --install-path /usr/local/bin/mytool \
 *     [--ecdsa-key path/to/ecdsa.pem --ed25519-seed path/to/ed25519.seed]
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PKG_DIR = path.join(ROOT, 'packages');
const REGISTRY_ORIGIN = 'https://yamos-ypkg.github.io/packages';
const MAX_ELF_BYTES = 512 * 1024;
const ARCH_MAP = new Map([
  [62, 'x86_64'],
  [183, 'aarch64'],
  [243, 'riscv64'],
]);

function parseArgs(argv) {
  const o = {
    prDraft: false,
    sign: false,
    name: '',
    version: '',
    elf: '',
    desc: '',
    owner: '',
    repo: '',
    installPath: '',
    license: 'MIT',
    categories: 'cli',
    ecdsaKey: '',
    ed25519Seed: '',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--pr-draft') o.prDraft = true;
    else if (a === '--sign') o.sign = true;
    else if (a === '--name' && i + 1 < argv.length) o.name = argv[++i];
    else if (a === '--version' && i + 1 < argv.length) o.version = argv[++i];
    else if (a === '--elf' && i + 1 < argv.length) o.elf = argv[++i];
    else if (a === '--desc' && i + 1 < argv.length) o.desc = argv[++i];
    else if (a === '--owner' && i + 1 < argv.length) o.owner = argv[++i];
    else if (a === '--repo' && i + 1 < argv.length) o.repo = argv[++i];
    else if (a === '--install-path' && i + 1 < argv.length) o.installPath = argv[++i];
    else if (a === '--license' && i + 1 < argv.length) o.license = argv[++i];
    else if (a === '--categories' && i + 1 < argv.length) o.categories = argv[++i];
    else if (a === '--ecdsa-key' && i + 1 < argv.length) o.ecdsaKey = argv[++i];
    else if (a === '--ed25519-seed' && i + 1 < argv.length) o.ed25519Seed = argv[++i];
  }
  return o;
}

function fail(msg) {
  console.error('ERROR: ' + msg);
  process.exit(1);
}

function writeLF(p, text) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, Buffer.from(String(text).replace(/\r\n/g, '\n'), 'utf8'));
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();
}

function ed25519FromSeed(seedBytes) {
  // RFC 8410 PKCS#8 Ed25519 private key prefix
  const pkcs8Prefix = Buffer.from('302e020100300506032b657004220420', 'hex');
  return crypto.createPrivateKey({
    key: Buffer.concat([pkcs8Prefix, seedBytes]),
    format: 'der',
    type: 'pkcs8',
  });
}

function main() {
  const o = parseArgs(process.argv.slice(2));
  if (!o.prDraft && !o.sign) o.prDraft = true;
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(o.name)) fail('invalid --name (expected ^[a-z][a-z0-9_-]{0,63}$)');
  if (!/^\d+\.\d+\.\d+$/.test(o.version)) fail('invalid --version (expected SemVer like 1.0.0)');
  if (!o.elf || !fs.existsSync(o.elf)) fail('missing or unreadable --elf file');
  if (!o.desc) fail('--desc is required');
  if (!o.owner || !/^[a-zA-Z0-9-]+$/.test(o.owner)) fail('invalid --owner GitHub handle');
  if (!o.repo || !/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(o.repo)) fail('invalid --repo (expected owner/repo)');
  if (!o.installPath) o.installPath = `/usr/local/bin/${o.name}`;
  if (!o.installPath.startsWith('/usr/local/bin/') && !o.installPath.startsWith('/opt/yamos/packages/')) {
    fail('--install-path must be under /usr/local/bin/ or /opt/yamos/packages/');
  }
  if (o.installPath.includes('..') || o.installPath.includes('//')) fail('--install-path must not contain traversal');

  const elfBuf = fs.readFileSync(o.elf);
  if (elfBuf.length < 64 || elfBuf.length > MAX_ELF_BYTES) fail(`ELF size ${elfBuf.length} outside 64..${MAX_ELF_BYTES} bytes`);
  if (elfBuf[0] !== 0x7f || elfBuf[1] !== 0x45 || elfBuf[2] !== 0x4c || elfBuf[3] !== 0x46) fail('not an ELF binary');
  if (elfBuf[4] !== 2 || elfBuf[5] !== 1) fail('must be little-endian ELF64');
  const eMachine = elfBuf.readUInt16LE(18);
  const arch = ARCH_MAP.get(eMachine);
  if (!arch) fail(`unsupported ELF architecture e_machine=${eMachine}`);

  const verDir = path.join(PKG_DIR, o.name, o.version);
  if (fs.existsSync(verDir)) {
    fail(`version ${o.name}@${o.version} already exists (published versions are immutable)`);
  }

  const payloadDst = path.join(PKG_DIR, 'payload', o.name);
  fs.mkdirSync(path.dirname(payloadDst), { recursive: true });
  fs.writeFileSync(payloadDst, elfBuf);

  const sha = sha256Hex(elfBuf);
  const cats = o.categories.split(',').map((s) => s.trim()).filter(Boolean);
  const ypkgToml =
    `[package]\n` +
    `name = "${o.name}"\n` +
    `version = "${o.version}"\n` +
    `install_path = "${o.installPath}"\n` +
    `description = "${o.desc.replace(/"/g, '\\"')}"\n` +
    `license = "${o.license}"\n` +
    `yamos = ">=1.0.0"\n` +
    `repository = "https://github.com/${o.repo}"\n` +
    `categories = [${cats.map((c) => `"${c}"`).join(', ')}]\n` +
    `targets = ["${arch}"]\n`;
  writeLF(path.join(verDir, 'ypkg.toml'), ypkgToml);

  const msha = sha256Hex(Buffer.from(ypkgToml, 'utf8'));
  writeLF(path.join(verDir, 'manifest.sha256'), msha + '\n');
  writeLF(path.join(verDir, 'sha256.txt'), sha + '\n');

  const today = new Date().toISOString().slice(0, 10);
  const releaseToml =
    `# Release metadata for ${o.name} v${o.version}\n` +
    `name = "${o.name}"\n` +
    `version = "${o.version}"\n` +
    `payload_url = "${REGISTRY_ORIGIN}/payload/${o.name}"\n` +
    `payload_sha256 = "${sha}"\n` +
    `source_repo = "https://github.com/${o.repo}"\n` +
    `source_tag = "v${o.version}"\n` +
    `published_by = "${o.owner}"\n` +
    `published_at = "${today}"\n`;
  writeLF(path.join(verDir, 'release.toml'), releaseToml);

  const pkgDir = path.join(PKG_DIR, o.name);
  const ownersPath = path.join(pkgDir, 'owners.toml');
  if (!fs.existsSync(ownersPath)) {
    writeLF(
      ownersPath,
      `# Authorized publishers for ${o.name}\ngithub_users = ["${o.owner}"]\nrepository = "https://github.com/${o.repo}"\n`,
    );
  }
  const readmePath = path.join(pkgDir, 'README.md');
  if (!fs.existsSync(readmePath)) {
    writeLF(
      readmePath,
      `# ${o.name}\n\n${o.desc}\n\n## Install on YamOS\n\n\`\`\`bash\nypkg update\nypkg install ${o.name}\n${o.installPath}\n\`\`\`\n`,
    );
  }

  const pkgIdxPath = path.join(pkgDir, 'index.txt');
  const existingVers = fs.existsSync(pkgIdxPath)
    ? fs.readFileSync(pkgIdxPath, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    : [];
  if (!existingVers.includes(o.version)) existingVers.push(o.version);
  writeLF(pkgIdxPath, existingVers.join('\n') + '\n');

  // Update catalog.txt
  const catPath = path.join(PKG_DIR, 'catalog.txt');
  const catLines = fs.readFileSync(catPath, 'utf8').replace(/\r\n/g, '\n').split('\n').filter((l) => l !== '');
  const header = catLines.filter((l) => l.startsWith('#'));
  const rows = catLines.filter((l) => !l.startsWith('#'));
  const cleanDesc = o.desc.replace(/[\t\r\n]+/g, ' ').trim();
  const newRow = `${o.name}\t${o.version}\t${existingVers.join(',')}\t${cleanDesc}\t${cats.join(',')}\t${arch}\t${o.license}\t`;
  let replaced = false;
  const outRows = rows.map((r) => {
    if (r.split('\t')[0].trim() === o.name) {
      replaced = true;
      return newRow;
    }
    return r;
  });
  if (!replaced) outRows.push(newRow);
  writeLF(catPath, [...header, ...outRows].join('\n') + '\n');

  if (o.sign) {
    if (o.ecdsaKey && o.ed25519Seed) {
      const ecdsaPriv = crypto.createPrivateKey(fs.readFileSync(o.ecdsaKey, 'utf8'));
      const ecdsaSig = crypto.sign('sha256', elfBuf, ecdsaPriv).toString('hex').toLowerCase();
      const seedBytes = Buffer.from(fs.readFileSync(o.ed25519Seed, 'utf8').trim(), 'hex');
      const edPriv = ed25519FromSeed(seedBytes);
      const edSig = crypto.sign(null, Buffer.from(sha, 'hex'), edPriv).toString('hex').toLowerCase();
      const ypkgManifest =
        `YAMOSYPKG3\n` +
        `name=${o.name}\n` +
        `version=${o.version}\n` +
        `payload_url=${REGISTRY_ORIGIN}/payload/${o.name}\n` +
        `payload_sha256=${sha}\n` +
        `payload_sig=${ecdsaSig}\n` +
        `payload_ed25519=${edSig}\n` +
        `signer=${o.owner}\n`;
      writeLF(path.join(PKG_DIR, `${o.name}.ypkg`), ypkgManifest);
      writeLF(path.join(verDir, `${o.name}.ypkg`), ypkgManifest);

      const idxPath = path.join(PKG_DIR, 'index.txt');
      const idxLines = fs.readFileSync(idxPath, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const rowStr = `${o.name}|${o.version}|${REGISTRY_ORIGIN}/${o.name}.ypkg|${o.installPath}`;
      let found = false;
      const outIdx = idxLines.map((l) => {
        if (l.split('|')[0] === o.name) {
          found = true;
          return rowStr;
        }
        return l;
      });
      if (!found) outIdx.push(rowStr);
      writeLF(idxPath, outIdx.join('\n') + '\n');
    }
    execFileSync(process.execPath, [path.join(__dirname, 'sign_registry.mjs'), '--sign', '--verify'], {
      cwd: ROOT,
      stdio: 'inherit',
    });
    execFileSync(process.execPath, [path.join(__dirname, 'validate_submission.mjs'), '--strict-signed'], {
      cwd: ROOT,
      stdio: 'inherit',
    });
  } else {
    console.log(`Staged PR draft for ${o.name}@${o.version} (${elfBuf.length} bytes, sha256=${sha.slice(0, 16)}...)`);
    console.log('Next: run `node tools/validate_submission.mjs --pr-base origin/main --pr-author ' + o.owner + '` and open a Pull Request.');
  }
}

main();
