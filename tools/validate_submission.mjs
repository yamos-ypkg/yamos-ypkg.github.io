#!/usr/bin/env node
/* YamOS ypkg Registry — Package & Community PR Validator
 * Zero external dependencies (Node.js built-ins only).
 *
 * Modes:
 *   node tools/validate_submission.mjs --strict-signed
 *   node tools/validate_submission.mjs --pr-base origin/main --pr-author <github-user>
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
const ALLOWED_INSTALL_PREFIXES = ['/usr/local/bin/', '/opt/yamos/packages/'];
const ALLOWED_ARCHS = new Map([
  [62, 'x86_64'],
  [183, 'aarch64'],
  [243, 'riscv64'],
]);
const SECRET_RE = /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/;

function parseArgs(argv) {
  const opts = { strictSigned: false, prBase: '', prAuthor: '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--strict-signed') opts.strictSigned = true;
    else if (a === '--pr-base' && i + 1 < argv.length) opts.prBase = argv[++i];
    else if (a === '--pr-author' && i + 1 < argv.length) opts.prAuthor = argv[++i];
  }
  if (!opts.prBase && !opts.strictSigned) opts.strictSigned = true;
  return opts;
}

function readText(p) {
  return fs.readFileSync(p, 'utf8');
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();
}

function parseTomlKV(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('[')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const k = line.slice(0, eq).trim();
    let v = line.slice(eq + 1).trim();
    if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) {
      v = v.slice(1, -1);
    }
    out[k] = v;
  }
  return out;
}

function parseOwners(text) {
  const m = text.match(/github_users\s*=\s*\[([^\]]*)\]/);
  if (!m) return [];
  return m[1]
    .split(',')
    .map((s) => s.trim().replace(/^["']|["']$/g, '').toLowerCase())
    .filter(Boolean);
}

function parseCatalog(text) {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => {
      const c = l.split('\t');
      return {
        name: (c[0] || '').trim(),
        latest: (c[1] || '').trim(),
        versions: (c[2] || '').split(',').map((v) => v.trim()).filter(Boolean),
        description: (c[3] || '').trim(),
        categories: (c[4] || '').trim(),
        targets: (c[5] || '').trim(),
        license: (c[6] || '').trim(),
      };
    });
}

function parseIndexTxt(text) {
  const rows = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split('|');
    if (parts.length !== 4) continue;
    rows.push({
      name: parts[0].trim(),
      version: parts[1].trim(),
      manifestUrl: parts[2].trim(),
      installPath: parts[3].trim(),
    });
  }
  return rows;
}

function parseYpkgManifest(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return null;
  const magic = lines[0];
  const kv = {};
  for (let i = 1; i < lines.length; i++) {
    const eq = lines[i].indexOf('=');
    if (eq <= 0) return null;
    kv[lines[i].slice(0, eq).trim()] = lines[i].slice(eq + 1).trim();
  }
  return { magic, ...kv };
}

function validateInstallPath(p) {
  if (!p || !p.startsWith('/')) return 'must be absolute';
  if (p.includes('..') || p.includes('\\') || p.includes('//')) return 'contains forbidden traversal sequence';
  if (!ALLOWED_INSTALL_PREFIXES.some((pfx) => p.startsWith(pfx))) {
    return `must start with ${ALLOWED_INSTALL_PREFIXES.join(' or ')}`;
  }
  const base = p.split('/').pop();
  if (!base || !/^[a-zA-Z0-9._-]+$/.test(base)) return 'invalid filename component';
  return '';
}

function validateElf64(buf) {
  if (buf.length < 64) return 'file smaller than ELF64 header (64 bytes)';
  if (buf.length > MAX_ELF_BYTES) return `exceeds ${MAX_ELF_BYTES} byte ypkg payload limit`;
  if (buf[0] !== 0x7f || buf[1] !== 0x45 || buf[2] !== 0x4c || buf[3] !== 0x46) {
    return 'not an ELF binary (missing \\x7fELF magic)';
  }
  if (buf[4] !== 2) return 'must be ELF64 (EI_CLASS=2)';
  if (buf[5] !== 1) return 'must be little-endian (EI_DATA=1)';
  const eType = buf.readUInt16LE(16);
  if (eType !== 2 && eType !== 3) return `unsupported ELF e_type=${eType} (expected ET_EXEC=2 or ET_DYN=3)`;
  const eMachine = buf.readUInt16LE(18);
  if (!ALLOWED_ARCHS.has(eMachine)) return `unsupported ELF e_machine=${eMachine}`;
  return '';
}

function scanSecrets(dir, errors) {
  const skip = new Set(['.git', 'node_modules']);
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skip.has(ent.name)) continue;
    const full = path.join(dir, ent.name);
    const rel = path.relative(ROOT, full).replace(/\\/g, '/');
    if (rel === '.keys' || rel.startsWith('.keys/')) continue; // local gitignored dir
    if (ent.isDirectory()) {
      scanSecrets(full, errors);
      continue;
    }
    if (ent.name.endsWith('.pem') || ent.name.endsWith('.key') || ent.name.endsWith('.seed')) {
      errors.push(`forbidden key material file tracked/present: ${rel}`);
      continue;
    }
    const st = fs.statSync(full);
    if (st.size > 1024 * 1024) continue;
    const buf = fs.readFileSync(full);
    if (buf.includes(0)) continue; // binary
    if (SECRET_RE.test(buf.toString('utf8'))) {
      errors.push(`private key material detected in: ${rel}`);
    }
  }
}

function git(args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
}

function checkPrRules(prBase, prAuthor, errors) {
  let trackedKeys = '';
  try {
    trackedKeys = git(['ls-files', '.keys']);
  } catch {
    trackedKeys = '';
  }
  if (trackedKeys) errors.push('forbidden .keys/ directory committed in git');

  let baseRef = prBase;
  try {
    git(['rev-parse', '--verify', baseRef]);
  } catch {
    errors.push(`cannot resolve --pr-base ref: ${baseRef}`);
    return new Set();
  }

  const changedRaw = git(['diff', '--name-status', baseRef]);
  const touchedPkgs = new Set();
  const baseCatalogText = (() => {
    try {
      return git(['show', `${baseRef}:packages/catalog.txt`]);
    } catch {
      return '';
    }
  })();
  const basePkgs = new Map(parseCatalog(baseCatalogText).map((p) => [p.name, p]));

  for (const line of changedRaw.split(/\r?\n/).filter(Boolean)) {
    const parts = line.split('\t');
    const status = parts[0];
    const file = (parts[1] || '').replace(/\\/g, '/');
    if (file.startsWith('.keys/')) {
      errors.push(`PR must not touch .keys/: ${file}`);
    }
    const m = file.match(/^packages\/([^/]+)\/([^/]+)\//);
    if (m) {
      const [, pkgName, ver] = m;
      touchedPkgs.add(pkgName);
      const bp = basePkgs.get(pkgName);
      if (bp && bp.versions.includes(ver) && status !== 'A') {
        errors.push(`immutability violation: modifying already-published ${pkgName}@${ver} (${file})`);
      }
      if (bp && bp.versions.includes(ver) && status === 'A') {
        errors.push(`immutability violation: adding file into already-published ${pkgName}@${ver} (${file})`);
      }
    }
    const mOwner = file.match(/^packages\/([^/]+)\/(owners\.toml|README\.md|index\.txt)$/);
    if (mOwner) touchedPkgs.add(mOwner[1]);
    const mPayload = file.match(/^packages\/payload\/([^/]+)$/);
    if (mPayload) touchedPkgs.add(mPayload[1]);
  }

  if (prAuthor) {
    const authorLower = prAuthor.toLowerCase();
    for (const pkgName of touchedPkgs) {
      if (!basePkgs.has(pkgName)) continue; // new package submission
      let baseOwners = '';
      try {
        baseOwners = git(['show', `${baseRef}:packages/${pkgName}/owners.toml`]);
      } catch {
        continue;
      }
      const allowed = parseOwners(baseOwners);
      if (!allowed.includes(authorLower)) {
        errors.push(`ownership violation: @${prAuthor} is not in packages/${pkgName}/owners.toml (${allowed.join(', ')})`);
      }
    }
  }

  return touchedPkgs;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const errors = [];
  let baseCatalogPkgs = new Set();

  if (opts.prBase) {
    checkPrRules(opts.prBase, opts.prAuthor, errors);
    try {
      const bc = git(['show', `${opts.prBase}:packages/catalog.txt`]);
      baseCatalogPkgs = new Set(parseCatalog(bc).map((p) => p.name));
    } catch {
      baseCatalogPkgs = new Set();
    }
  }

  // Check git does not track .keys/
  try {
    const trackedKeys = git(['ls-files', '.keys']);
    if (trackedKeys) errors.push('forbidden .keys/ files are tracked by git');
  } catch {
    // non-git temp dir allowed
  }

  scanSecrets(ROOT, errors);

  const catalogPath = path.join(PKG_DIR, 'catalog.txt');
  const indexPath = path.join(PKG_DIR, 'index.txt');
  if (!fs.existsSync(catalogPath)) errors.push('missing packages/catalog.txt');
  if (!fs.existsSync(indexPath)) errors.push('missing packages/index.txt');

  const catalog = fs.existsSync(catalogPath) ? parseCatalog(readText(catalogPath)) : [];
  const indexRows = fs.existsSync(indexPath) ? parseIndexTxt(readText(indexPath)) : [];
  const indexMap = new Map(indexRows.map((r) => [r.name, r]));

  if (!catalog.length) errors.push('packages/catalog.txt has no package rows');

  for (const pkg of catalog) {
    if (!/^[a-z][a-z0-9_-]{0,63}$/.test(pkg.name)) {
      errors.push(`invalid package name in catalog.txt: ${pkg.name}`);
      continue;
    }
    if (!/^\d+\.\d+\.\d+$/.test(pkg.latest)) {
      errors.push(`${pkg.name}: latest version is not SemVer (${pkg.latest})`);
    }
    if (!pkg.versions.includes(pkg.latest)) {
      errors.push(`${pkg.name}: latest (${pkg.latest}) missing from versions list`);
    }
    if (!pkg.license) {
      errors.push(`${pkg.name}: missing license`);
    }

    const pkgDir = path.join(PKG_DIR, pkg.name);
    const ownersPath = path.join(pkgDir, 'owners.toml');
    const readmePath = path.join(pkgDir, 'README.md');
    const pkgIdxPath = path.join(pkgDir, 'index.txt');

    if (!fs.existsSync(ownersPath)) {
      errors.push(`${pkg.name}: missing owners.toml`);
    } else {
      const owners = parseOwners(readText(ownersPath));
      if (!owners.length) errors.push(`${pkg.name}: owners.toml must list at least one github_users entry`);
    }
    if (!fs.existsSync(readmePath)) errors.push(`${pkg.name}: missing README.md`);
    if (!fs.existsSync(pkgIdxPath)) errors.push(`${pkg.name}: missing index.txt`);

    const payloadPath = path.join(PKG_DIR, 'payload', pkg.name);
    let payloadSha = '';
    if (!fs.existsSync(payloadPath)) {
      errors.push(`${pkg.name}: missing ELF64 payload packages/payload/${pkg.name}`);
    } else {
      const elfBuf = fs.readFileSync(payloadPath);
      const elfErr = validateElf64(elfBuf);
      if (elfErr) errors.push(`${pkg.name}: payload invalid: ${elfErr}`);
      payloadSha = sha256Hex(elfBuf);
    }

    const verDir = path.join(pkgDir, pkg.latest);
    const ypkgTomlPath = path.join(verDir, 'ypkg.toml');
    const relTomlPath = path.join(verDir, 'release.toml');
    const shaTxtPath = path.join(verDir, 'sha256.txt');
    const mshaTxtPath = path.join(verDir, 'manifest.sha256');

    let installPath = '';
    if (!fs.existsSync(ypkgTomlPath)) {
      errors.push(`${pkg.name}@${pkg.latest}: missing ypkg.toml`);
    } else {
      const yt = parseTomlKV(readText(ypkgTomlPath));
      if (yt.name !== pkg.name) errors.push(`${pkg.name}@${pkg.latest}: ypkg.toml name mismatch`);
      if (yt.version !== pkg.latest) errors.push(`${pkg.name}@${pkg.latest}: ypkg.toml version mismatch`);
      installPath = yt.install_path || '';
      const ipErr = validateInstallPath(installPath);
      if (ipErr) errors.push(`${pkg.name}@${pkg.latest}: install_path '${installPath}' ${ipErr}`);
      if (!yt.repository || !yt.repository.startsWith('https://')) {
        errors.push(`${pkg.name}@${pkg.latest}: repository must use https://`);
      }
      if (fs.existsSync(mshaTxtPath)) {
        const wantMsha = readText(mshaTxtPath).trim().toLowerCase();
        const gotMsha = sha256Hex(fs.readFileSync(ypkgTomlPath));
        if (wantMsha !== gotMsha) errors.push(`${pkg.name}@${pkg.latest}: manifest.sha256 mismatch`);
      } else {
        errors.push(`${pkg.name}@${pkg.latest}: missing manifest.sha256`);
      }
    }

    if (!fs.existsSync(shaTxtPath)) {
      errors.push(`${pkg.name}@${pkg.latest}: missing sha256.txt`);
    } else if (payloadSha) {
      const wantSha = readText(shaTxtPath).trim().toLowerCase();
      if (wantSha !== payloadSha) {
        errors.push(`${pkg.name}@${pkg.latest}: sha256.txt (${wantSha.slice(0, 12)}) != payload (${payloadSha.slice(0, 12)})`);
      }
    }

    if (!fs.existsSync(relTomlPath)) {
      errors.push(`${pkg.name}@${pkg.latest}: missing release.toml`);
    } else {
      const rt = parseTomlKV(readText(relTomlPath));
      if (!rt.payload_url || !rt.payload_url.startsWith('https://')) {
        errors.push(`${pkg.name}@${pkg.latest}: release.toml payload_url must use https://`);
      }
      if (payloadSha && rt.payload_sha256 && rt.payload_sha256.toLowerCase() !== payloadSha) {
        errors.push(`${pkg.name}@${pkg.latest}: release.toml payload_sha256 mismatch`);
      }
    }

    // Strict-signed checks (required on main; skipped only for brand-new PR drafts)
    const isExistingOrStrict = opts.strictSigned || baseCatalogPkgs.has(pkg.name);
    if (isExistingOrStrict) {
      const topManifest = path.join(PKG_DIR, `${pkg.name}.ypkg`);
      if (!fs.existsSync(topManifest)) {
        errors.push(`${pkg.name}: missing signed manifest packages/${pkg.name}.ypkg`);
      } else {
        const mf = parseYpkgManifest(readText(topManifest));
        if (!mf || mf.magic !== 'YAMOSYPKG3') {
          errors.push(`${pkg.name}: packages/${pkg.name}.ypkg must be YAMOSYPKG3`);
        } else {
          if (mf.name !== pkg.name) errors.push(`${pkg.name}: manifest name mismatch`);
          if (!mf.payload_url || !mf.payload_url.startsWith('https://')) {
            errors.push(`${pkg.name}: manifest payload_url must use https://`);
          }
          if (payloadSha && mf.payload_sha256 !== payloadSha) {
            errors.push(`${pkg.name}: manifest payload_sha256 mismatch`);
          }
          if (!/^[0-9a-f]{128}$/i.test(mf.payload_ed25519 || '')) {
            errors.push(`${pkg.name}: manifest missing valid 128-hex payload_ed25519`);
          }
          if (!/^[0-9a-f]{120,160}$/i.test(mf.payload_sig || '')) {
            errors.push(`${pkg.name}: manifest missing valid DER ECDSA payload_sig`);
          }
        }
      }

      const row = indexMap.get(pkg.name);
      if (!row) {
        errors.push(`${pkg.name}: missing entry in packages/index.txt`);
      } else {
        if (row.version !== pkg.latest) {
          errors.push(`${pkg.name}: index.txt version (${row.version}) != catalog latest (${pkg.latest})`);
        }
        const wantUrl = `${REGISTRY_ORIGIN}/${pkg.name}.ypkg`;
        if (row.manifestUrl !== wantUrl) {
          errors.push(`${pkg.name}: index.txt manifest URL (${row.manifestUrl}) != ${wantUrl}`);
        }
        if (installPath && row.installPath !== installPath) {
          errors.push(`${pkg.name}: index.txt install_path (${row.installPath}) != ypkg.toml (${installPath})`);
        }
      }
    }
  }

  // Ensure index.txt has no orphan entries absent from catalog.txt
  const catNames = new Set(catalog.map((p) => p.name));
  for (const row of indexRows) {
    if (!catNames.has(row.name)) {
      errors.push(`orphan entry in packages/index.txt not in catalog.txt: ${row.name}`);
    }
  }

  if (errors.length) {
    console.error(`FAIL: ${errors.length} validation error(s):`);
    for (const e of errors) console.error('  - ' + e);
    process.exit(1);
  }
  const mode = opts.prBase ? `pr-base=${opts.prBase}` : 'strict-signed';
  console.log(`PASS: ${catalog.length} package(s) validated (${mode}, 0 errors)`);
}

main();
