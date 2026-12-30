# YamOS `ypkg` Package Registry

Official static, GitHub Pages package registry for **YamOS** (`ypkg` and `ypkg3`).

> Note: `ypkg` is the **YamOS OS package manager** (native Ring-3 ELF64 binaries, CLI tools, and daemons installed to `/usr/local/bin/` or `/opt/yamos/packages/`). It is completely separate from the Spid3r language package manager (`spkg`/`spkm`).

- **Live Portal**: https://yamos-ypkg.github.io/
- **Default `ypkg` Index**: `https://yamos-ypkg.github.io/packages/index.txt`
- **Registry Root**: `https://yamos-ypkg.github.io/packages`
- **Repository**: https://github.com/yamos-ypkg/yamos-ypkg.github.io

## Published Packages

Every package in this registry is a real, compiled YamOS Ring-3 ELF64 binary dual-signed with **ECDSA P-256 + Ed25519** (`YAMOSYPKG3`):

| Package | Version | Install Path | Description |
|---|---|---|---|
| `yamtool` | `1.0.0` | `/usr/local/bin/yamtool` | Reference YamOS diagnostic utility |
| `ypkghello` | `1.0.0` | `/usr/local/bin/ypkghello` | Minimal native Ring-3 ELF64 test package |

## Quick Start on YamOS

```bash
ypkg update
ypkg list
ypkg install ypkghello
/usr/local/bin/ypkghello
```

## Publishing a Package (Community PRs)

Contributors do **not** need private signing keys. See [CONTRIBUTING.md](CONTRIBUTING.md) for the full Pull Request workflow:

```bash
node tools/publish_package.mjs --pr-draft \
  --name mytool --version 1.0.0 --elf /path/to/mytool.elf \
  --desc "My YamOS tool" --owner <github-user> --repo <owner/repo> \
  --install-path /usr/local/bin/mytool

node tools/validate_submission.mjs --pr-base origin/main --pr-author <github-user>
```

## Maintainer Signing & Verification

Private signing keys live locally in gitignored `.keys/registry.pem` (and YamOS build keys for `YAMOSYPKG3`):

```bash
node tools/sign_registry.mjs --sign --verify
node tools/validate_submission.mjs --strict-signed
```

## Local Preview

```bash
python -m http.server 8090
# Open http://127.0.0.1:8090/html/index.html
```
