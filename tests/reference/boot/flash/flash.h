#ifndef MCU_BOOT_FLASH_H
#define MCU_BOOT_FLASH_H
#include "codec.h"

#define FW_PAGE_SIZE 4096u
typedef struct {
    void *ctx;
    uint32_t base, size;
    int (*read)(void *ctx, uint32_t address, void *data, uint32_t size);
    int (*erase_page)(void *ctx, uint32_t address);
    int (*program)(void *ctx, uint32_t address, const void *data, uint32_t size);
} fw_flash_t;
typedef struct {
    const fw_flash_t *flash;
    uint32_t address, size, read_end;
} fw_window_t;
typedef void (*fw_progress_fn)(void *ctx, uint32_t stage, uint32_t address);
typedef struct {
    const fw_flash_t *flash;
    fw_window_t *protect;
    uint8_t *page;
    uint32_t base, page_address, limit, prefix, position, size;
    fw_progress_fn progress;
    void *progress_ctx;
    uint32_t stage;
    int touched;
} fw_writer_t;

int fw_flash_range(const fw_flash_t *flash, uint32_t address, uint32_t size);
int fw_window_read(void *ctx, uint32_t offset, void *data, uint32_t size);
fw_reader_t fw_window_reader(fw_window_t *window, const fw_flash_t *flash, uint32_t address, uint32_t size);
int fw_writer_begin(fw_writer_t *writer, const fw_flash_t *flash, uint8_t *page,
                    uint32_t address, uint32_t prefix, uint32_t size, uint32_t limit,
                    fw_window_t *protect);
int fw_writer_write(void *ctx, const void *data, uint32_t size);
int fw_writer_read(void *ctx, uint32_t offset, void *data, uint32_t size);
int fw_writer_finish(fw_writer_t *writer);
int fw_flash_merge(const fw_flash_t *flash, uint32_t address, const void *data, uint32_t size);
#endif
