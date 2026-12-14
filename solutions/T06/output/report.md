# KestrelDB 2.4 事实简报

## 发布与许可

KestrelDB 2.4 于 2026-11-04 发布 [D01][D09]，采用 Apache-2.0 许可 [D01]，默认存储引擎为 Lumen [D01][D09]，客户端绑定要求 Python 3.11+ [D02][D08]。

## 部署与连接

默认端口为 8420 [D02][D09]，默认 max_connections 为 1200 [D03][D10]；旧版 2.3 文档中的 1000 已被 2.4 取代 [D07][D03]。WAL 段默认 64 MB [D10]，复制默认使用 quorum 模式 [D04][D11]，TLS 最低版本为 1.3 [D04][D11]。

## 备份与审计

使用 `kestrelctl backup --snapshot` 做快照备份 [D05][D12]，默认保留 30 天 [D05][D12]，默认 audit_sink 为 syslog（不是 sylog）[D06][D12]。
