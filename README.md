# jmake-firmware

Node 24 ESM firmware tools for Jmake. Version `0.1.0-dev.1` implements the complete x-firmware v0.2.0 feature set with the existing Boot/APP wire protocol. It provides byte APIs, file APIs, one public Command, Rule factories and the C headers returned by `includeDir`. It needs no Lua, bzip2, native compilation or liblz4 at runtime.

## Install and Command

Declare a direct module and a firmware job in `jmake.js`:

```js
export const install = {
  modules: {'jmake-firmware': 'file:./tools/jmake-firmware'}
}
export const firmware = {
  jobs: {release: {
    operation: 'upgrade',
    input: 'build/app/base/app.bin',
    output: 'build/release/upgrade.bin',
    compression: 'lz4', maxDistance: 16384
  }}
}
```

```sh
jmake install
jmake firmware release --json
jmake firmware inspect build/release/upgrade.bin --json
jmake firmware inspect build/release/diff.bin --old build/v1/app.bin --json
jmake firmware --help
```

The public descriptor is `commands.firmware`, with `configKey: 'firmware'`. The first positional argument selects a configured job or an operation. A domain with a direct `operation` is also accepted. CLI `--input/--output/--old/--new/--compression/--max-distance/--header-offset/--header-capacity/-j` override job fields. `inspect` accepts its input as the second positional argument. Unknown options and surplus arguments fail before generation. Loading, help, inspection and generation do not automatically call build Hooks. An explicit Task can call `ctx.build` first when a complete build request is wanted.

## File APIs and Rules

All writing APIs accept `(config, ctx)`. They hold public `ctx.withProjectLock` across `ctx.managed` and result validation, so another request cannot replace an output between confirmation and inspection. Outputs follow Core's managed build-root rules; relative paths use `ctx.paths.projectDir`. Core support for `Context.withProjectLock` and `Rule.preserveOnFailure` is required.

| API | Config | Result |
| --- | --- | --- |
| `fillRunHeader` | `input/output/info`, explicit `headerCapacity`, optional `headerOffset` | Run header, offset, path, size, GraphResult |
| `makeUpgrade` | `input/output`, optional `info/compression/maxDistance/headerOffset` | Header and restored CRC validation |
| `makeDiff` | `old/new/output`, optional `info/compression/maxDistance/oldOptions/newOptions` | Diff/outer header, nested validation against old APP |
| `addHeader` | `input/output/info`; kind upgrade/diff/encrypt and wire fields | Validated packet metadata |
| `writeProduct` | `output/values`, values are strings | Decoded values and size |
| `compressFile` | `input/output`, optional `maxDistance` | Source/data CRCs, sizes and typeArg |
| `diffFile` | `old/new/output` | Source/target/data CRCs and sizes |
| `inspect` | Path or bytes, optional inspection options | Read-only layered validation |

`execute(operation, config, ctx)` dispatches these operations as `app/upgrade/diff/header/product/compress/bsdiff/inspect`. Every writing result includes `graph`; failure rejects and provides no successful file result. Optional `config.options` can hold operation options; direct fields win. `jobs` sets an explicit file API request's Ninja budget.

```js
export default async ({use, target, task}) => {
  const fw = await use('jmake-firmware')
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

`firmwareRule(operation, config, {projectDir})` returns a standard Rule. Named factories are `runHeaderRule`, `upgradeRule`, `diffRule` and `productRule`. Inputs include actual input and implementation files. The final package is the real declared output with `preserveOnFailure: true`; no release file escapes Core ownership or clean. Multiple consumers reference one shared Rule. Profiles normally use their own target directories. Two Rules producing one file remain an error.

Rule inputs and outputs must differ. The explicit file API supports deliberate in-place transformation of an unowned file or a file already owned by that API. It first runs an empty public managed request to recover pending output groups while holding the project lock, then takes a unique committed input snapshot, runs a normal Rule against that snapshot, and cleans it. A file still claimed by a different producer is rejected before replacement; use a distinct output for a downstream transform. It does not remove ordinary Rule inputs to hide self cycles or permit two active producers.

## Byte APIs and wire format

Pure byte APIs accept Buffer/Uint8Array and return Buffer without a Jmake Context: `fillRunImage`, `makeUpgradeImage`, `makeDiffImage`, `addHeaderImage`, `applyDiffImage`, `compressLz4`, `decompressLz4`, `diffBsdiff`, `patchBsdiff`, `encodeHeader/decodeHeader`, `encodeProduct/decodeProduct`, `crc32/crcUpdate/crcFinish`, `u32/readU32`, `layout`, `locateRun`, `inspectBytes` and `unwrap`. Offsets are **zero based**. New API spelling is independent of Lua; wire fields keep names such as `dat_size/type_arg`.

Integers are little-endian uint32 except bsdiff controls, which use eight-byte little-endian sign/magnitude. Fixed header sizes are run 44, upgrade **64**, diff 72 and outer 28 bytes; upgrade `type_arg` is at offset **40**. Header CRC covers bytes after the 12-byte magic prefix through the variable header end. Platform length includes its final NUL; identifier occupies 16 bytes with at most 15 UTF-8 bytes. Platform lists contain nonempty semicolon-separated items. Run headers are found at 1 KiB boundaries; reserved capacity is explicit. Filling changes only that region and checks APP size, aligned address and Thumb reset vector.

RAW upgrade uses `dat_type=0/type_arg=0`. LZ4 uses standard raw blocks and `dat_type=1`; `maxDistance` is a promise in `0..65535`, independent of image size. Zero emits literals only. Unknown algorithms, underdeclared distances, invalid lengths, missing NUL, bad CRC and invalid nesting are rejected. Compression accepts `raw/none/lz4`; upgrades default to RAW, diffs to the legacy outer LZ4 envelope. Legacy kind `encrypt`, `dat_crypto=0`, means LZ4 containing one diff or upgrade packet; it adds no encryption algorithm.

bsdiff output is the original raw interleaved control/diff/extra stream, with no BSDIFF40/43 container or bzip2. `applyDiffImage` checks baseline address/version/size/CRC, applies the patch and verifies the destination APP and CRC. Without a baseline, inspection checks diff structure/payload CRC and reports `baselineRequired`; it does not claim restored CRC verification. Supply `inspectBytes(packet, {baseline: oldBytes})` or Command `--old` for that check. Product keys sort by UTF-8 bytes; `key=value\0` records use the existing product header/CRC. Invalid keys, duplicates, truncation and embedded NUL are rejected.

## Failure and interruption

Generation validates all bytes, writes a same-directory temporary file, compares it, then atomically renames it. Core's opt-in backup protocol preserves the prior real output group on failure, records the request as failed, and restores interrupted backups before the next scan/Hook. A killed parent cannot run JS cleanup: after-publish/before-confirmation death may leave a valid new candidate visible until recovery while the prior version remains in its backup. The next request restores that prior version before a Hook can consume it; the killed request issues no success result. Recovery also invalidates the failed action so historical bytes cannot make a false no-op. Output-specific temporary files are cleaned under the same lock on the next operation.

## Validation

Run `npm test` with an existing Jmake checkout (default `../..`, override `JMAKE_ROOT`) and production Boot tree (override `BOOT_SOURCE`). Tests use real Ninja `-j2`, GCC/ARM layout compilation, independent C bsdiff/bspatch, installed liblz4 and a NOR adapter executing the actual selected Boot `boot_process`. They cover FW1–FW4, exact v0.2.0 golden bytes, malformed inputs, 256 KiB diff, long product data, Profiles/shared ownership, post-publication failure, writer/CLI SIGKILL, in-place API and installed Command/API/Rule behavior. No device or remote operation is performed.

`tests/generate-golden.lua` regenerates goldens only from an extracted fixed tag; the old repository stays read only. Runtime package contents and MIT/BSD notices are checked with `npm pack`. Logs/source hashes are in `evidence/`. The Boot tested here requires the 64-byte header; other products/deployed versions without supplied production samples are not validated.
