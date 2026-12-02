#ifndef MCU_BOOT_CODEC_H
#define MCU_BOOT_CODEC_H
#include <stdint.h>

enum { FW_OK = 0, FW_FORMAT = -1, FW_IO = -2 };
typedef int (*fw_read_fn)(void *ctx, uint32_t offset, void *data, uint32_t size);
typedef int (*fw_write_fn)(void *ctx, const void *data, uint32_t size);
typedef struct { void *ctx; fw_read_fn read; uint32_t size; } fw_reader_t;

/* 字典容量与允许的 offset 分离；非二次幂距离向上取整分配字典。 */
#ifndef FW_LZ4_WINDOW_BITS
#define FW_LZ4_WINDOW_BITS 16
#endif
#if FW_LZ4_WINDOW_BITS < 8 || FW_LZ4_WINDOW_BITS > 16
#error "FW_LZ4_WINDOW_BITS must be between 8 and 16"
#endif
#define FW_LZ4_WINDOW_SIZE (1u << FW_LZ4_WINDOW_BITS)
#ifndef FW_LZ4_MAX_DISTANCE
#define FW_LZ4_MAX_DISTANCE ((FW_LZ4_WINDOW_SIZE < 65536u) ? FW_LZ4_WINDOW_SIZE : 65535u)
#endif
#if FW_LZ4_MAX_DISTANCE < 0 || FW_LZ4_MAX_DISTANCE > 65535 || FW_LZ4_MAX_DISTANCE > FW_LZ4_WINDOW_SIZE
#error "FW_LZ4_MAX_DISTANCE must fit dictionary and LZ4 offset"
#endif

/* 调用方分配，所有缓存只在一次调用内有效；不依赖 Flash 或芯片头文件。 */
typedef struct {
    uint8_t input[128];
    uint8_t output[256];
    uint8_t old[256];
#ifdef FW_LZ4_EXTERNAL_DICTIONARY
    /* 消费者显式提供常驻CPU字典；默认布局及完整距离域不变。
     * 同一工作区的全部编译单元必须采用同一配置。 */
    uint8_t *dictionary;
    uint32_t dictionary_size;
#else
    uint8_t dictionary[FW_LZ4_WINDOW_SIZE];
#endif
} fw_codec_workspace_t;

int fw_read(const fw_reader_t *reader, uint32_t offset, void *data, uint32_t size);
int fw_lz4_decode(const fw_reader_t *input, uint32_t output_size,
                  fw_write_fn write, void *ctx, fw_codec_workspace_t *workspace);
int fw_bspatch(const fw_reader_t *old, const fw_reader_t *patch, uint32_t output_size,
               fw_write_fn write, void *ctx, fw_codec_workspace_t *workspace);
/* 用调用方工作区顺序解码至所需范围；不触碰目标Flash。 */
int fw_lz4_read_at(const fw_reader_t *input, uint32_t output_size, uint32_t offset,
                   void *data, uint32_t size, fw_codec_workspace_t *workspace);
#endif
