#ifndef MCU_BOOT_ENGINE_H
#define MCU_BOOT_ENGINE_H
#include "flash.h"
#include <x_firmware/firmware.h>
#include <x_firmware/product.h>

#define BOOT_HEADER_MAX 512u
#define BOOT_PLATFORM_MAX 64u
enum { BOOT_SCAN = 1, BOOT_VALIDATE = 2, BOOT_DECOMPRESS = 3, BOOT_PATCH = 4,
       BOOT_COMMIT = 5, BOOT_INSTALL = 6, BOOT_VERIFY = 7, BOOT_CLEAN = 8, BOOT_JUMP = 9, BOOT_REJECT = 10,
       BOOT_FIND_APP = 11 };
enum { BOOT_BAD_HEADER = 1, BOOT_BAD_PAYLOAD = 2, BOOT_BAD_PLATFORM = 3, BOOT_NO_SPACE = 4,
       BOOT_BAD_BASELINE = 5, BOOT_BAD_CODEC = 6, BOOT_INSTALL_FAILED = 7, BOOT_IO_FAILED = 8 };
typedef struct {
    uint32_t boot_end;
    uint32_t ram_start, ram_size, tcm_start, tcm_size;
    fw_progress_fn progress;
    void *progress_ctx;
    /* 可选消费工程接点；全零保持原组件行为，不定义线上协议。 */
    const char *platform;
    uint32_t install_end;
    int (*accept_source)(void *ctx, uint32_t address);
    int (*confirm_install)(void *ctx, uint32_t address, uint32_t size, uint32_t crc, uint32_t version);
    void *install_ctx;
} boot_config_t;
typedef struct { uint32_t addr, size, version, header_address; } boot_app_t;
typedef struct {
    uint32_t app_address, version, upgrade_error, installed, crc_bytes, stage, source_address, error_stage;
} boot_result_t;
typedef struct {
    fw_codec_workspace_t codec;
    uint8_t page[FW_PAGE_SIZE];
    uint8_t source_head[BOOT_HEADER_MAX];
    uint8_t scratch_head[BOOT_HEADER_MAX];
    uint8_t io[256];
    char platform[BOOT_PLATFORM_MAX];
    fw_writer_t writer;
    const fw_flash_t *flash;
    const boot_config_t *config;
    boot_result_t *result;
    boot_app_t app;
    uint32_t source_head_size, source_flag, source_address, upgrade_end, product_page;
    int platform_state, target_touched;
} boot_context_t;

/* 0 可跳转，1 没有 APP，-1 安装/校验/IO 失败且不可跳转；调用方负责实际跳转。
 * 每次调用重置所有工作状态；所有恢复决策只读取 Flash。 */
int boot_process(const fw_flash_t *flash, const boot_config_t *config,
                  boot_context_t *context, boot_result_t *result);
typedef struct {
    uint32_t source, source_size, format, target, size, crc, version, work, work_size;
} boot_candidate_t;
/* 只读核完整候选及解码目标，失败不改输出；context借本次调用。 */
int boot_candidate_check(const fw_flash_t *flash, const boot_config_t *config,
                         uint32_t source, uint32_t bytes, boot_context_t *context,
                         boot_candidate_t *candidate);
uint32_t boot_crc_update(uint32_t state, const void *data, uint32_t size);
#endif
