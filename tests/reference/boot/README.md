# Boot C 测试参考副本

本目录保存固件包消费回归所需的 Boot、codec 和 Flash 通用 C 源码。六个文件从原回归使用的固定导出快照逐字节复制，目录结构与源文件内容保持原样。测试不读取原目录，也不需要芯片 SDK、板级启动代码或 MCU 工程。

来源为 mcu_boot 的基提交 `86db87eb7898c67ceda670ab9f30674708b57bdf`，提供者修订为 `3`；导出快照带有提供者修订，不能把它当作未修改的该提交。准确来源和文件列表见 `source.json`。源快照未附独立 LICENSE/COPYING 文件，副本保留原有注释，不追加新的许可证声明。本目录仅作仓库测试输入，不属于 npm 运行时制品。

协议结构使用本仓 `native/include/x_firmware` 中已有的固定版本头文件。`tests/boot.test.mjs` 用宿主编译器编译三个 C 文件及 `tests/reference/boot_consumer.c`，在模拟 Flash 中安装 JS 生成的 RAW、LZ4 和差分升级包，逐字节核对目标 APP；同一份三个 C 单元还使用 Arm GCC 编译并进行可重定位链接。

运行 `npm test` 包含本回归；单独运行使用 `npm run test:boot`。输入来自本仓固定黄金数据，测试不执行黄金数据来源记录中的旧 Lua 生成器。这里验证宿主模型中的包消费和 ARM 编译，不代表实板烧写或运行验收。
