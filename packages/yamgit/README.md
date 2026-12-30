# yamgit

Native YamOS Git client over TLS 1.3 and YamSSH supporting shallow --depth clone, fetch, commit, pull, and push.

## Overview

Pure native Git protocol client built with C11, YamCrypto, and YamNet — no Linux compatibility layer or glibc/musl required. v1.1.0 adds shallow `--depth` fetches for fast repository sync.

## Quick Install

```bash
ypkg3 install yamgit
git clone --depth 1 https://github.com/needyamin/spid3r_web.git
git pull
```

## Package Details

| Field | Value |
| --- | --- |
| Latest Version | `1.1.0` |
| Install Path | `/bin/yamgit` |
| Targets | `x86_64, aarch64, riscv64` |
| License | `MIT` |
| YamOS Requirement | `>=1.0.0` |
| Source Repository | [needyamin/YamOS](https://github.com/needyamin/YamOS) |
