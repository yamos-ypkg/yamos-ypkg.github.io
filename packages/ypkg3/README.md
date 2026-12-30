# ypkg3

SAT-solving package manager with Ed25519 manifest verification and atomic YamFS A/B boot environment management.

## Overview

Unifies SemVer constraint resolution, detached Ed25519 signature checks against the kernel anchor, and atomic YamFS boot snapshots.

## Quick Install

```bash
ypkg3 list
ypkg3 install yamgit
ypkg3 verify
```

## Package Details

| Field | Value |
| --- | --- |
| Latest Version | `1.1.0` |
| Install Path | `/bin/ypkg3` |
| Targets | `x86_64, aarch64, riscv64` |
| License | `MIT` |
| YamOS Requirement | `>=1.0.0` |
| Source Repository | [needyamin/YamOS](https://github.com/needyamin/YamOS) |
