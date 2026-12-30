# YamOS `ypkg` Package Registry

Static, GitHub Pages-ready package registry portal for **YamOS** (`ypkg` and `ypkg3`).

- **Live Portal**: https://yamos-ypkg.github.io/
- **Registry Root**: `https://yamos-ypkg.github.io/packages`
- **Repository**: https://github.com/yamos-ypkg/yamos-ypkg.github.io

- **Strict CSP**: `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none';`
- **Zero external dependencies**: No CDNs, no inline scripts, no inline styles, and `textContent`-only DOM rendering.
- **Live WebCrypto Ed25519 verification**: Every portal page cryptographically verifies `registry.toml.sig`, `catalog.txt.sig`, `advisories.txt.sig`, and each package's 4-artifact release chain (`sha256.txt.sig`, `manifest.sha256.sig`, `release.toml.sig`, `index.txt.sig`) right in the browser.
- **Dual index compatibility**: Ships both the thin-index layout (`packages/registry.toml`, `packages/catalog.txt`, `packages/advisories.txt`, per-package `index.txt`, `release.toml`, `sha256.txt`, `manifest.sha256`) and YamOS's native pipe-separated index (`packages/index.txt`) with `YAMOSYPKG2`/`YAMOSYPKG3` manifests.

## Local Preview

WebCrypto Ed25519 requires a secure context (`https://`, `http://localhost`, or `http://127.0.0.1`):

```bash
python -m http.server 8090
# Open http://127.0.0.1:8090/html/index.html
```

## Signing & Verifying

Private signing keys are stored locally under `.keys/registry.pem` (gitignored) and are never committed.

```bash
node tools/sign_registry.mjs --sign --verify
```

To verify without regenerating or modifying signatures:

```bash
node tools/sign_registry.mjs --verify
```

## Layout

```text
index.html                  # Root gateway preserving hash routes (#pkg/<name>/<ver>)
html/
  index.html                # Overview + live KPIs + featured packages
  packages.html             # Searchable/filterable catalog (grid & list views)
  package.html              # Package detail, install commands & 4-artifact Ed25519 chain
  publish.html              # Interactive manifest & signing snippet generator
  docs.html                 # ypkg, ypkg3, manifest & thin-index wire protocol docs
  security.html             # Trust model, public key pinning & live advisories
assets/
  css/registry.css          # Portal stylesheet
  js/*.js                   # Modular zero-dependency client scripts
  yamos.png                 # YamOS app icon
packages/
  registry.toml(.sig)       # Registry descriptor
  catalog.txt(.sig)         # 8-column TSV package catalog
  advisories.txt(.sig)      # Security advisories TSV
  index.txt                 # Native YamOS ypkg pipe-separated index
  registry.pub              # 64-hex Ed25519 public key
  payload/yamtool           # Reference payload binary
  yamtool.ypkg              # Reference YAMOSYPKG2 manifest
  <pkg>/                    # README.md, index.txt(.sig), owners.toml, <ver>/...
tools/
  sign_registry.mjs         # Node.js built-in crypto Ed25519 signer & verifier
```

..
