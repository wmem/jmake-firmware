{% section id="jmake-firmware:use:api" title="命令、文件 API 和 Rule" %}

命令适合显式生成任务，文件 API 适合 Task 编排，Rule 适合由 Core 依赖图构建。三种入口共用算法和输出验证，不应把主动设备操作放入这些文件 Rule。

## 配置 job 与命令覆盖

在 `jmake.js` 导出普通 `firmware` 域。下例假设 APP 已由其它目标生成；主动命令不会自动构建该目标。

```js
export const firmware = {
  jobs: {release: {
    operation: 'upgrade', input: 'build/app/base/app.bin',
    output: 'build/release/upgrade.bin', compression: 'lz4', maxDistance: 16384
  }}
}
```

```sh
jmake firmware release --json
jmake firmware inspect build/release/upgrade.bin --json
```

公开命令描述为 `commands.firmware`，`configKey='firmware'`。首个位置参数选择 job 或操作；域也可直接包含 `operation`。CLI 的 `--input/--output/--old/--new/--compression/--max-distance/--header-offset/--header-capacity/-j` 覆盖 job 字段。`inspect` 的第二个位置参数是输入文件。未知选项和多余参数在生成前报错。导入、帮助、检查和生成都不隐式调用 build Hook。

## 文件 API

所有写文件 API 接受 `(config, ctx)`，持有公开 `ctx.withProjectLock`，覆盖 `ctx.managed` 到结果验证的整个过程，避免确认后被其它请求替换。路径相对 `ctx.paths.projectDir`；输出必须符合 Core buildRoot 规则。需要支持 `Context.withProjectLock`、`Rule.preserveOnFailure` 的 Core。

| API | 配置 | 结果 |
| --- | --- | --- |
| `fillRunHeader` | `input/output/info`、显式 `headerCapacity`，可选 `headerOffset` | 运行头、offset/path/size、GraphResult |
| `makeUpgrade` | `input/output`，可选 `info/compression/maxDistance/headerOffset` | 包头与还原 CRC 验证 |
| `makeDiff` | `old/new/output`，可选 `info/compression/maxDistance/oldOptions/newOptions` | 差分/外头、针对旧 APP 的嵌套验证 |
| `addHeader` | `input/output/info`、upgrade/diff/encrypt 类型与线字段 | 验证后的包元数据 |
| `writeProduct` | `output/values`，value 为字符串 | 解码值与大小 |
| `compressFile` | `input/output`，可选 `maxDistance` | 源/数据 CRC、大小与 typeArg |
| `diffFile` | `old/new/output` | 源/目标/数据 CRC 与大小 |
| `inspect` | 路径或字节，可选检查选项 | 只读逐层验证 |

`execute(operation, config, ctx)` 分派 `app/upgrade/diff/header/product/compress/bsdiff/inspect`。写文件成功结果含 `graph`；失败 reject，不提供成功文件结果。可选 `config.options` 保存操作参数，直接字段优先。`jobs` 控制本次文件 API 请求的 Ninja 并行度。

### 常用配置与结果

所有写操作都要求 `output`，单输入操作要求 `input`，diff/bsdiff 要求 `old` 和 `new`。文件路径按工程根解释，最终输出必须位于 Core 的 buildRoot；普通 Node 程序没有 Jmake Context 时使用[纯字节 API](bytes.md)。

| 参数 | 类型、默认值和适用范围 |
| --- | --- |
| `info` | app 必填 `{version, addr, identifier, platform}`；upgrade/diff 可覆盖 identifier/platform；header 要求 kind 及其[线字段](format.md) |
| `headerOffset` | 可选的非负整数，按字节计，必须 1 KiB 对齐；省略时寻找唯一运行头 |
| `headerCapacity` | app 必填，运行头预留字节数；至少 45、必须容下实际头和字符串，且不能超出镜像 |
| `compression` | raw/none/lz4；upgrade 默认 raw，diff 默认 lz4 |
| `maxDistance` | LZ4 距离限制，整数 0..65535，默认 65535；0 仅输出 literal |
| `oldOptions/newOptions` | diff 的新旧 APP 定位选项，例如 `{headerOffset:1024}`；纯字节 API 对应 `options.old/new` |
| `values` | product 必填的字符串键值映射 |
| `jobs` | 可选正整数，只控制文件 API 发起的 Ninja 请求；普通 Rule 的并发由外层 build 决定 |

检查结果是普通对象，不是镜像字节。它包含 `kind`、`size`，并按格式提供 `header`、`headerOffset`、`values` 或嵌套 `inner`；检查文件时还有 `path`。差分包无基线时返回 `baselineRequired:true`；完整还原验证成功时才有 `restoredCrcValid:true`。压缩和原始补丁结果提供源/目标大小及 CRC。写 API 在这些元数据之外附带本次 `graph`，不把旧文件存在当成功。

## 普通 Rule

```js
export default async ({use, target, task}) => {
  const fw = await use('@wmem/jmake-firmware')
  target('upgrade', {
    deps: ['app'],
    resolve(ctx) {
      const rule = fw.upgradeRule({
        input: ctx.target('app').artifacts.primary,
        output: ctx.paths.targetDir + '/upgrade.bin',
        compression: 'lz4', maxDistance: 16384
      }, {projectDir: ctx.paths.projectDir})
      return {outputs: rule.outputs, artifacts: {primary: rule.outputs[0]}, rules: [rule]}
    }
  })
  task('package-only', ctx => fw.makeUpgrade({
    input: 'build/app/base/app.bin', output: 'build/release/upgrade.bin'
  }, ctx))
}
```

`firmwareRule(operation, config, {projectDir})` 返回普通 Rule。具名工厂有 `runHeaderRule/upgradeRule/diffRule/productRule`。输入包括真实输入文件和实现文件；最终包是 `preserveOnFailure:true` 的真实 output，没有 staging 所有权旁路。多个消费者引用同一个 Rule；Profile 通常各用 targetDir；两个 Rule 生产同一文件仍报错。

Rule 输入输出不可相同。文件 API 可显式原地转换无主文件或由该 API 自己持有的文件：锁内先执行空 managed 请求恢复 pending，再提交唯一输入快照，运行普通 Rule 并清快照。其它 producer 已声明的文件会在替换前拒绝；下游转换应另给输出路径。

## 纯字节接口

纯字节函数不读写文件，也不需要 Context。编码、压缩和补丁函数通常返回 Buffer，CRC 和整数解码返回 number，头解析与检查返回对象；完整签名和默认值见[纯字节 API](bytes.md)。公开 `includeDir` 是同版本 C 头文件目录的字符串路径。

{% /section %}
