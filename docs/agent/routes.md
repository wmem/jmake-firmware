{% section id="jmake-firmware:agent:routes" title="维护任务路由" %}

# 固件任务路由

先确认操作层次：普通命令、受管文件/Rule 或纯字节 API。当前合同在 usage；协议 goldens 和测试事实在 tests，历史证据不替代当前 API。

| 任务 | 文档 | 源码 | 准确测试 |
| --- | --- | --- | --- |
| 命令、文件 API、Rule/原地转换/锁 | [API](../usage/api.md) | `src/index.js`、`src/worker.js`、`src/files.js` | `tests/flow.test.mjs` |
| 头字段、CRC、产品编码和字节 API | [纯字节 API](../usage/bytes.md)、[线格式](../usage/format.md) | `src/format.js`、`src/images.js` | `tests/protocol.test.mjs`（FW1/FW2） |
| LZ4 距离与差分 | [线格式](../usage/format.md) | `src/lz4.js`、`src/bsdiff.js` | `tests/protocol.test.mjs`（FW2/FW3）、`tests/reference/` |
| 失败保旧、SIGKILL、所有权 | [恢复](../usage/recovery.md) | `src/files.js`、`src/index.js` | `tests/flow.test.mjs`（FW4） |
| Boot C 消费、模拟 Flash 安装与 ARM 编译 | [Boot 参考副本](../../tests/reference/boot/README.md) | `tests/reference/boot/`、`tests/reference/boot_consumer.c` | `tests/boot.test.mjs` |
| 包/头/许可与已安装 worker | [README](../../README.md) | `native/include`、`licenses` | `tests/pack.test.mjs` |

定点验证按任务选择 `node --test tests/flow.test.mjs`、`tests/protocol.test.mjs` 或 `npm run test:boot`；协议及 Boot 消费测试均使用仓内固定参考数据和源码。`npm test` 包含上述验证，Core 集成另用 `npm run test:core-integration`。依赖为 Jmake、GCC/ARM 工具链及独立 liblz4，不需要 MCU、外部 Boot 或旧工具源码。文档改动不执行源码回归，只跑 `edoc validate`、`edoc`；不重生黄金数据或封存发行件。

完整工作区的 Core 当前参考为 `../jmake/docs/reference/core.md`，公开类型源码为 `../jmake/src/core/types.ts`；路径相对本插件仓根；Core与本插件各自生成独立预览。独立包不要求父工程目录存在。

当前文档的检查方式及历史基线说明见[文档检查](../quality/README.md)；旧基线脚本不作为当前通用验证。

{% /section %}
