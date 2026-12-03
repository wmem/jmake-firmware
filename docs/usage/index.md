{% section id="jmake-firmware:use:index" title="使用 jmake-firmware" %}

从[README](../../README.md)安装实际 tgz；本包的命令和 API 生成、检查文件，不连接板卡。根据当前任务进入下页。

| 任务 | 文档 |
| --- | --- |
| 配置命令 job、调用文件 API 或声明 Rule | [操作与 API](api.md) |
| 在普通 Node 程序中处理字节、CRC、压缩和补丁 | [纯字节 API](bytes.md) |
| 查询头字段、RAW/LZ4/bsdiff 与产品编码 | [线格式](format.md) |
| 理解失败保旧、取消与崩溃恢复 | [失败恢复与所有权](recovery.md) |

若从源码维护，先读 `docs/agent/routes.md` 定位对应源码与验证。

{% /section %}
