# Publishing a Package to YamOS `ypkg`

Anyone can submit a native YamOS Ring-3 ELF64 package via Pull Request — **you do not need any private signing keys.**

## Requirements

1. A real, stripped, little-endian **ELF64** binary targeting YamOS (`x86_64`, `aarch64`, or `riscv64`), **≤ 512 KiB**.
2. `install_path` strictly under `/usr/local/bin/<name>` or `/opt/yamos/packages/<name>`.
3. HTTPS URLs only (plaintext `http://` is rejected).
4. Published versions are **immutable** — always bump the SemVer version for updates.
5. Updates to an existing package must come from a GitHub account listed in `packages/<name>/owners.toml`.
6. Never commit private keys (`.pem`, `.key`, `.seed`, `.keys/`).

## Step-by-Step Contributor Workflow

```bash
# 1. Fork & clone the registry repository
git clone https://github.com/<your-user>/yamos-ypkg.github.io.git
cd yamos-ypkg.github.io

# 2. Generate the package entry from your compiled YamOS ELF64 binary
node tools/publish_package.mjs --pr-draft \
  --name mytool \
  --version 1.0.0 \
  --elf /path/to/mytool.elf \
  --desc "Concise description of my YamOS tool" \
  --owner <your-github-user> \
  --repo <your-github-user>/mytool \
  --install-path /usr/local/bin/mytool \
  --license MIT \
  --categories cli

# 3. Validate locally before opening your Pull Request
node tools/validate_submission.mjs --pr-base origin/main --pr-author <your-github-user>

# 4. Commit, push, and open a PR against yamos-ypkg/yamos-ypkg.github.io
git checkout -b add-mytool-1.0.0
git add packages/
git commit -m "pkg: add mytool 1.0.0"
git push -u origin add-mytool-1.0.0
```

## What Happens After You Open a PR

1. The automated **`Validate Package PR`** GitHub Action verifies:
   - ELF64 magic, class, endianness, architecture, and 512 KiB size limit
   - SHA-256 consistency across `packages/payload/<name>`, `sha256.txt`, and `release.toml`
   - Valid `install_path`, HTTPS URLs, `owners.toml`, and SemVer
   - Zero modifications to previously published versions (immutability)
   - PR author authorization in `owners.toml` for updates to existing packages
   - Zero committed private keys
2. A registry maintainer reviews, merges, and dual-signs the release (`YAMOSYPKG3` ECDSA P-256 + Ed25519 + thin-index `.sig` files).
3. GitHub Pages publishes it live to `https://yamos-ypkg.github.io/packages/index.txt`.
4. YamOS users install it immediately with:
   ```bash
   ypkg update
   ypkg install mytool
   ```
