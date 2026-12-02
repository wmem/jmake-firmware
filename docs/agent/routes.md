{% section id="jmake-firmware:agent:routes" title="维护任务路由" %}

# 固件任务路由

先确认操作层次：普通命令、受管文件/Rule 或纯字节 API。当前合同在 usage；协议 goldens 和测试事实在 tests，历史证据不替代当前 API。

| 任务 | 文档 | 源码 | 准确测试 |
| --- | --- | --- | --- |
| 命令、文件 API、Rule/原地转换/锁 | [API](../usage/api.md) | `src/index.js`、`src/worker.js`、`src/files.js` | `tests/flow.test.mjs` |
| 头字段、CRC、产品编码 | [线格式](../usage/format.md) | `src/format.js`、`src/images.js` | `tests/protocol.test.mjs`（FW1/FW2） |
| LZ4 距离与差分 | [线格式](../usage/format.md) | `src/lz4.js`、`src/bsdiff.js` | `tests/protocol.test.mjs`（FW2/FW3）、`tests/reference/` |
| 失败保旧、SIGKILL、所有权 | [恢复](../usage/recovery.md) | `src/files.js`、`src/index.js` | `tests/flow.test.mjs`（FW4） |
| 包/头/许可与已安装 worker | [README](../../README.md) | `native/include`、`licenses` | `tests/pack.test.mjs` |

定点验证按任务选择 `node --test tests/flow.test.mjs` 或 `tests/protocol.test.mjs`；默认协议测试使用包内参考数据和工具链；真实 Core 集成执行 `npm run test:core-integration`，真实 Boot 对接另用显式 `BOOT_SOURCE` 执行 `npm run test:boot-integration`，参考实现重生成单独使用 `JMAKE_OLD_FIRMWARE` 和 `npm run test:reference-integration`。先读对应测试环境，不为文档改动执行。文档只跑 `python3 docs/quality/check.py`、`edoc validate`、`edoc build --workers 2`。不改旧源、不重生 golden 或封存发行件。

完整工作区的 Core 当前参考为 `../jmake/docs/reference/core.md`，公开类型源码为 `../jmake/src/core/types.ts`；路径相对本插件仓根；Core与本插件各自生成独立预览。独立包不要求父工程目录存在。

{% /section %}
