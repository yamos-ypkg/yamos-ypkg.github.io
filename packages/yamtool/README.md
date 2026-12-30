# yamtool

Reference YamOS diagnostic utility verifying the signed ypkg HTTPS install pipeline and persistent FAT32 execution.

## Overview

Reference binary shipped with YamOS (`packages/payload/yamtool`) to verify TLS 1.3 download, constant-time SHA-256 verification, and ECDSA P-256 detached signature validation.

## Quick Install

```bash
ypkg update
ypkg install yamtool
yamtool
```

## Package Details

| Field | Value |
| --- | --- |
| Latest Version | `1.0.0` |
| Install Path | `/usr/local/bin/yamtool` |
| Targets | `x86_64, aarch64, riscv64` |
| License | `MIT` |
| YamOS Requirement | `>=1.0.0` |
| Source Repository | [needyamin/YamOS](https://github.com/needyamin/YamOS) |
