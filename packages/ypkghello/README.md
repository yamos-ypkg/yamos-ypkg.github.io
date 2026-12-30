# ypkghello

Minimal native YamOS Ring-3 ELF64 test package built and dual-signed with ECDSA P-256 + Ed25519 to verify ypkg and ypkg3 end to end.

## Overview

Stripped 39,832-byte freestanding C11 ELF64 binary linked with `src/os/apps/user.ld`. Signed via `tools/ypkg/make-package.sh` into a `YAMOSYPKG3` manifest with both detached ECDSA P-256 (`payload_sig`) and Ed25519 (`payload_ed25519`) signatures.

## Quick Install

```bash
ypkg update
ypkg install ypkghello
ypkghello
```

## Package Details

| Field | Value |
| --- | --- |
| Latest Version | `1.0.0` |
| Install Path | `/usr/local/bin/ypkghello` |
| Payload Size | `39832 bytes` |
| Targets | `x86_64` |
| License | `MIT` |
| YamOS Requirement | `>=1.0.0` |
