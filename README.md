# jmake-firmware

Jmake 的固件包工具：生成 APP 运行头、RAW/LZ4 升级包、差分包和产品信息，或只读检查现有包。Node.js 24 ESM 实现保留 Boot/APP 线格式，运行时不需要 Lua、bzip2、原生编译或 liblz4；本包不负责烧录设备。

## 快速配置

先取得本包 tgz，并安装 Jmake。下面用本工作区真实发行目录；其它机器请改为自己已取得文件的绝对路径。

```sh
export JMAKE_FIRMWARE_TGZ="$(realpath ../jmake-core/.cache/clean-release/jmake-firmware-0.1.0-dev.1.tgz)"
test -f "$JMAKE_FIRMWARE_TGZ"
```

在工程 `jmake.js` 声明安装来源。此例只检查已有包，`image.bin` 应替换为实际文件。

```js
export const install = {
  modules: {'jmake-firmware': process.env.JMAKE_FIRMWARE_TGZ}
}
export default () => {}
```

## 执行命令

```sh
jmake install
jmake firmware --help
jmake firmware inspect image.bin --json
jmake firmware inspect diff.bin --old old-app.bin --json
```

检查不会自动调用构建 Hook；差分包若没有 `--old`，只验证结构和载荷 CRC，并报告 `baselineRequired`，不宣称目标 APP 已还原验证。需要生成包时，按[操作与 API](docs/usage/api.md)配置 job 或显式调用文件 API。

## API 与限制

`await use('jmake-firmware')` 提供文件 API、Rule 工厂和纯字节函数。文件 API 接收 `(config, ctx)`；Rule 由正常 Core 构建执行，真实最终包是受管 output，可由 `jmake clean` 清理。只有显式 Task 调用 `ctx.build` 才启动完整构建请求。

[线格式参考](docs/usage/format.md)给出头大小、字段偏移、CRC、LZ4 与 bsdiff 约定；[失败恢复](docs/usage/recovery.md)说明旧有效包如何保留及何时恢复。同一路径的多个生产者会报冲突；Rule 输入和输出必须不同，原地转换只由显式文件 API 支持。

## 排障

容量、地址、Thumb 向量、CRC 或嵌套检查失败时，先核对实际 APP 与预留头区域。不要通过降低验证强度或删除输入来避开错误。中断后应由下一次请求在工程锁内恢复，再读取输出；[恢复页](docs/usage/recovery.md)列出发布后、确认前中断的边界。

## 测试与文档

从[使用入口](docs/usage/index.md)查任务；维护源码按[任务路由](docs/agent/routes.md)定位实现和定点测试。`npm test` 需要 Jmake、GCC/ARM 工具链、独立 liblz4 和实际 Boot 源树，`JMAKE_ROOT`、`BOOT_SOURCE` 可指定真实位置。当前已有证据在 `evidence/`，文档质量检查在 `docs/quality/`，新版离线手册在 `docs/preview/index.html`。

已验证的 Boot 需要 **64 字节 upgrade header**；未提供生产样本的其它产品或部署版本不在验证范围。版本 0.1.0-dev.1；MIT/BSD 声明见 `LICENSE`、`docs/legal/third-party.md`。

维护任务从[任务路线](docs/agent/routes.md)进入；仓库约定和使用文档均归入 docs/。
