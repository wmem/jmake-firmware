{% section id="jmake-firmware:use:format" title="Boot/APP 线格式" %}

本包版本和 JavaScript API 名称独立于旧 Lua 接口；线字段仍使用 `dat_size/type_arg` 等名称。以下是生成器与被验证 Boot 共用的字节约定，不代表未提供样本的其它部署版本兼容。

## 头、CRC 和 APP

除 bsdiff 控制值外，整数均为小端 uint32；bsdiff 使用八字节小端 sign/magnitude。

| 固定头 | 字节数 | 特定约束 |
| --- | --- | --- |
| run | 44 | 在 1 KiB 边界定位，预留容量必须显式给出 |
| upgrade | **64** | `type_arg` 偏移 **40** |
| diff | 72 | 记录旧 APP 与目标验证字段 |
| outer | 28 | 包含嵌套 upgrade 或 diff |

头 CRC 从 12 字节 magic 前缀之后算到可变头尾。平台字段长度包含最终 NUL；identifier 固定占 16 字节，最多 15 个 UTF-8 字节。平台列表由非空项以分号连接。填运行头只改变预留区域，并检查 APP 大小、地址对齐和 Thumb reset vector。

## RAW、LZ4 与旧 encrypt 类型

RAW upgrade 为 `dat_type=0/type_arg=0`。LZ4 使用标准 raw block、`dat_type=1`；`maxDistance` 是 0..65535 的距离承诺，与镜像大小无关，0 表示只输出 literal。未知算法、低报距离、错误长度、缺 NUL、坏 CRC 与无效嵌套均拒绝。

压缩参数接受 `raw/none/lz4`。Upgrade 默认 RAW，diff 默认外层 LZ4。旧线类型 `encrypt` 且 `dat_crypto=0` 表示 LZ4 内含一个 diff 或 upgrade 包；没有增加加密算法。

## 差分和产品信息

bsdiff 输出为原始交错的 control/diff/extra 流，没有 BSDIFF40/43 容器或 bzip2。`applyDiffImage` 检查基线地址、版本、大小、CRC，应用补丁后再验证目标 APP 和 CRC。

没有基线时，inspection 只能检查差分结构与载荷 CRC，并返回 `baselineRequired`。需要还原验证时传 `inspectBytes(packet, {baseline:oldBytes})`，或命令加 `--old`。

产品键按 UTF-8 字节排序，记录为 `key=value\0`，使用既定 product header/CRC。无效 key、重复项、截断和内嵌 NUL 均拒绝。

{% /section %}
