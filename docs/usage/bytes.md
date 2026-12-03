{% section id="jmake-firmware:use:bytes" title="纯字节 API：签名和返回值" %}

这些函数从 `@wmem/jmake-firmware` 的公开入口导出，适合普通 Node 程序和自定义处理流程。它们不读写文件、不启动构建；需要处理文件或声明构建依赖时，使用[文件 API 与 Rule](api.md)。

下文 `bytes` 接受 Buffer 或 Uint8Array，偏移和长度均以字节计。同步调用遇到格式、范围、CRC 或基线错误时抛出异常，调用者负责处理；返回类型按函数区分。

## APP、升级包和差分包

| 签名 | 返回值与规则 |
| --- | --- |
| `fillRunImage(bytes, info, options)` | Buffer；info 为 `{version, addr, identifier, platform}`，options.headerCapacity 必填；可给 headerOffset |
| `makeUpgradeImage(bytes, options = {})` | Buffer；输入须为有效 APP，compression 默认 raw；LZ4 可给 maxDistance，info 可覆盖平台信息 |
| `makeDiffImage(oldBytes, newBytes, options = {})` | Buffer；compression 默认 lz4；options.old/new 分别定位新旧 APP，info 可覆盖平台信息 |
| `addHeaderImage(payload, info, options = {})` | Buffer；info.kind 为 upgrade/diff/encrypt，所需字段见[线格式](format.md)，会验证生成包 |
| `applyDiffImage(oldBytes, packet, options = {})` | 还原后的 APP Buffer；核对基线和目标身份，options.old/new 控制运行头定位 |
| `locateRun(bytes, options = {}, filled = true)` | `{offset, header}`；filled=false 时只返回 `{offset}`，不验证已填写的头内容 |
| `inspectBytes(bytes, options = {})` | 检查对象，包含 kind、size 及按格式提供的 header/values/inner；不是 Buffer |
| `unwrap(packet)` | Buffer；校验载荷，encrypt/dat_crypto=0 时解压得到内部 upgrade/diff，否则返回对应包字节 |

定位选项 `headerOffset` 必须是 1 KiB 对齐的非负整数；省略时要求唯一候选。`inspectBytes` 的 `options.baseline` 接受旧 APP 字节；无基线的差分检查只验证结构和载荷 CRC，并返回 `baselineRequired:true`。`old/new` 定位选项可与 baseline 一同使用。

## 压缩和原始补丁

| 签名 | 返回值与默认值 |
| --- | --- |
| `compressLz4(bytes, limit = 65535)` | LZ4 raw block Buffer |
| `decompressLz4(bytes, size, limit = 65535)` | 精确 size 字节的 Buffer；size 必填，检查长度与距离 |
| `maxDistance(value = 65535)` | 校验并返回整数 value，范围 0..65535 |
| `diffBsdiff(oldBytes, newBytes)` | 原始 control/diff/extra 补丁 Buffer，不是 BSDIFF40/43 容器 |
| `patchBsdiff(oldBytes, patch, size)` | 精确 size 字节的新数据 Buffer；size 必填 |
| `offtout(value)` | 将安全整数编码为 8 字节 sign/magnitude Buffer |
| `offtin(bytes, offset = 0)` | 从 8 字节 sign/magnitude 值解码得到 number，拒绝超出安全整数范围 |

LZ4 的 limit 是允许的最大回溯距离，不是输出大小。原始压缩和补丁不自带完整 APP 的身份信息；需要地址、版本和 CRC 保护时使用升级包、差分包接口。

## 头、产品信息、CRC 和整数

| 签名 | 返回值 |
| --- | --- |
| `layout(kind)` | `{magic, fixedSize}` 对象；kind 为 run/upgrade/diff/encrypt |
| `encodeHeader(kind, info)` | 包头 Buffer；字段名称和顺序见[线格式](format.md) |
| `decodeHeader(bytes, offset = 0)` | 头字段对象，包含 kind、magic 和相应格式字段；校验长度、CRC、字符串终止 |
| `encodeProduct(values)` | 产品信息 Buffer；values 是字符串键值映射 |
| `decodeProduct(bytes, offset = 0)` | 字符串键值对象，校验头、CRC、重复键和 NUL |
| `crc32(bytes)` | 无符号 32 位 CRC number |
| `crcUpdate(bytes, seed = 0xffffffff)` | 未做最终异或的 CRC 状态 number，用于分段更新 |
| `crcFinish(state)` | 对状态做最终异或，返回无符号 32 位 number |
| `u32(value)` | 4 字节小端 uint32 Buffer |
| `readU32(bytes, offset = 0)` | 无符号 32 位 number |

最小的普通 Node 调用如下，预期输出 `123456789`。它不需要工程配置或设备：

```js
import {encodeProduct, decodeProduct} from '@wmem/jmake-firmware'
const bytes = encodeProduct({serial: '123456789'})
console.log(decodeProduct(bytes).serial)
```

{% /section %}
