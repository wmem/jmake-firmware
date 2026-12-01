{% section id="jmake-firmware:use:recovery" title="失败恢复与所有权" %}

生成器先验证全部字节，写同目录临时文件、比较，再原子 rename 发布。Core 对这些 Rule 启用保旧协议：失败仍使本请求失败，同时保留上次有效输出组；下游不能据此取得本次成功角色。

被杀父进程无法执行 JS cleanup。若在发布之后、Core 确认之前死亡，新有效候选可能暂时可见，旧版保存在 backup 中。下一请求在新扫描/Hook 前恢复旧版，并使失败 action 失效；旧文件的 mtime 不能造成假 no-op。被杀请求不会返回成功结果。特定输出的临时文件在下一次同锁操作中清理。

本协议不授权绕过所有权：真实最终包登记在 Core 内，clean 删除公共产物；同一输出的不同 producer 仍冲突。多个 Profile 应使用各自目录，共享产物则引用同一个 Rule。原地文件 API 的快照流程见[API](api.md)，不能通过删除普通 Rule 输入掩盖自循环。

{% /section %}
