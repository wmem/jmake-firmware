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

以下接受 Buffer/Uint8Array、返回 Buffer，不需要 Context：`fillRunImage/makeUpgradeImage/makeDiffImage/addHeaderImage/applyDiffImage`、`compressLz4/decompressLz4`、`diffBsdiff/patchBsdiff`、`encodeHeader/decodeHeader/encodeProduct/decodeProduct`、`crc32/crcUpdate/crcFinish`、`u32/readU32`、`layout/locateRun/inspectBytes/unwrap`。公开 `includeDir` 返回同版本 C 头目录。偏移均从 0 起；[线格式](format.md)是字段查询入口。

{% /section %}
