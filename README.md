# jmake-firmware

Jmake 的固件包工具：生成 APP 运行头、RAW/LZ4 升级包、差分包和产品信息，或只读检查现有包。Node.js 24 ESM 实现保留 Boot/APP 线格式，运行时不需要 Lua、bzip2、原生编译或 liblz4；本包不负责烧录设备。

## 快速配置

先安装 [Jmake CLI](https://github.com/wmem/jmake#readme)。下面的 `install.modules` 配置适用于 npm 包发布后。要直接从 Git 安装，把版本值 `'0.1.2'` 换成 `'git+ssh://git@github.com/wmem/jmake-firmware.git'`。Git 安装需要有权读取仓库的 SSH 密钥，可在 URL 后加 `#<提交号>` 固定版本。已有本地发行包时，也可将来源设为 tgz 的绝对路径。

在工程 `jmake.js` 声明安装来源。下面以检查已有升级包为例。

```js
export const install = {
  modules: {'@wmem/jmake-firmware': '0.1.2'}
}
export default () => {}
```

## 命令速查

先运行 `jmake install` 安装插件。命令格式为 `jmake firmware <操作>`，也可以运行 `jmake firmware --help` 查看参数。

| 操作 | 用途 |
| --- | --- |
| `app` | 在 APP 镜像的预留位置填写运行头。 |
| `upgrade` | 将 APP 制成完整升级包，默认 RAW，可选 LZ4。 |
| `diff` | 根据新旧 APP 生成差分升级包，默认外层 LZ4。 |
| `inspect` | 只读识别并校验 APP 镜像、升级包、差分包或产品信息文件。 |
| `product` | 将产品信息键值对写成二进制文件。 |
| `header` | 为已有载荷添加 upgrade/diff/encrypt 类型的包头。 |
| `compress` | 单独对文件做 LZ4 raw block 压缩。 |
| `bsdiff` | 生成两个文件之间的原始二进制补丁。 |

例如，检查已生成的升级包，或用旧版 APP 验证差分包：

```sh
jmake firmware inspect build/release/upgrade.bin --json
jmake firmware inspect diff.bin --old old-app.bin --json
```

将示例路径换成实际文件。检查升级包时会校验载荷和还原后的 APP；检查差分包时，省略 `--old` 只校验包结构和载荷 CRC，并返回 `baselineRequired: true`。生成任务的配置示例见[操作与 API](docs/usage/api.md)。

## API 与限制

`await use('@wmem/jmake-firmware')` 提供文件 API、Rule 工厂和纯字节函数。文件 API 接收 `(config, ctx)`；Rule 由正常 Core 构建执行，真实最终包是受管 output，可由 `jmake clean` 清理。只有显式 Task 调用 `ctx.build` 才启动完整构建请求。

| 调用目的 | 直接阅读 |
| --- | --- |
| 配置命令或 Task、接入构建图 | [命令、文件 API 和 Rule](docs/usage/api.md) |
| 在普通 Node 程序中处理字节、CRC、压缩或补丁 | [纯字节 API 的签名与返回值](docs/usage/bytes.md) |
| 与 Boot 对接二进制字段 | [线格式与字段](docs/usage/format.md) |

[线格式参考](docs/usage/format.md)给出头大小、字段偏移、CRC、LZ4 与 bsdiff 约定；[失败恢复](docs/usage/recovery.md)说明旧有效包如何保留及何时恢复。同一路径的多个生产者会报冲突；Rule 输入和输出必须不同，原地转换只由显式文件 API 支持。

## 排障

容量、地址、Thumb 向量、CRC 或嵌套检查失败时，先核对实际 APP 与预留头区域。不要通过降低验证强度或删除输入来避开错误。中断后应由下一次请求在工程锁内恢复，再读取输出；[恢复页](docs/usage/recovery.md)列出发布后、确认前中断的边界。

## 测试与文档

从[使用入口](docs/usage/index.md)查任务；维护源码按[任务路由](docs/agent/routes.md)定位实现和定点测试。`npm test` 使用包内黄金数据和 C 参考实现，需要 Jmake、GCC/ARM 工具链及独立 liblz4；Core 默认取相邻 `jmake` 仓，也可用 `JMAKE_ROOT` 指定。默认回归不读取 MCU 工程、外部 Boot 源树或旧工具源码。当前已有证据在 `evidence/`，文档质量检查在 `docs/quality/`，新版离线手册在 `docs/preview/index.html`。

已验证的 Boot 需要 **64 字节 upgrade header**；未提供生产样本的其它产品或部署版本不在验证范围。版本 0.1.2；MIT/BSD 声明见 `LICENSE`、`docs/legal/third-party.md`。

维护任务从[任务路线](docs/agent/routes.md)进入；仓库约定和使用文档均归入 docs/。

与 Core 的集成测试在本仓运行 `npm run test:core-integration`，可用 `JMAKE_ROOT` 指定 Core 源码目录，默认使用相邻的 `jmake` 仓。

Boot 消费回归使用仓库内的固定 C 参考副本，已包含在 `npm test`；单独执行使用 `npm run test:boot`。测试编译 Boot、codec、Flash 三个 C 单元，验证宿主模拟 Flash 中的 RAW、LZ4、差分包安装，并进行 ARM 编译和可重定位链接。源码及来源记录见 [Boot 参考副本](tests/reference/boot/README.md)，无需提供 MCU 或外部 Boot 源树。
