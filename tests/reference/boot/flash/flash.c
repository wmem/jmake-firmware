#include "flash.h"

int fw_flash_range(const fw_flash_t *f, uint32_t address, uint32_t size)
{
    return f && address >= f->base && address - f->base <= f->size
           && size <= f->size - (address - f->base);
}

int fw_window_read(void *ctx, uint32_t offset, void *data, uint32_t size)
{
    fw_window_t *w = ctx;
    if (!fw_flash_range(w->flash, w->address, w->size) || offset > w->size || size > w->size - offset) return -1;
    if (w->flash->read(w->flash->ctx, w->address + offset, data, size)) return -1;
    if (offset + size > w->read_end) w->read_end = offset + size;
    return 0;
}

fw_reader_t fw_window_reader(fw_window_t *w, const fw_flash_t *f, uint32_t address, uint32_t size)
{
    w->flash = f; w->address = address; w->size = size; w->read_end = 0;
    fw_reader_t reader = {w, fw_window_read, size};
    return reader;
}

int fw_writer_begin(fw_writer_t *w, const fw_flash_t *f, uint8_t *page,
                    uint32_t address, uint32_t prefix, uint32_t size, uint32_t limit,
                    fw_window_t *protect)
{
    if (!w || !page || address % FW_PAGE_SIZE || limit % FW_PAGE_SIZE || prefix >= FW_PAGE_SIZE
        || limit < address || prefix > limit - address || size > limit - address - prefix
        || !fw_flash_range(f, address, limit - address)) return FW_FORMAT;
    w->flash = f; w->protect = protect; w->page = page; w->base = address;
    w->page_address = address; w->limit = limit; w->prefix = prefix;
    w->position = prefix; w->size = size; w->progress = 0; w->progress_ctx = 0;
    w->stage = 0; w->touched = 0;
    for (uint32_t i = 0; i < FW_PAGE_SIZE; ++i) page[i] = 255;
    return FW_OK;
}

static int flush(fw_writer_t *w, uint32_t used)
{
    if (w->page_address > w->limit || FW_PAGE_SIZE > w->limit - w->page_address) return FW_FORMAT;
    if (w->protect) {
        uint32_t unread = w->protect->address + w->protect->read_end;
        uint32_t end = w->protect->address + w->protect->size;
        /* 已读缓存由算法持有；任何仍需从 Flash 读取的字节均不得提前擦除。 */
        if (unread < end && w->page_address < end && w->page_address + FW_PAGE_SIZE > unread) return FW_FORMAT;
    }
    if (w->progress) w->progress(w->progress_ctx, w->stage, w->page_address);
    w->touched = 1;
    if (w->flash->erase_page(w->flash->ctx, w->page_address)) return FW_IO;
    uint32_t size = (used + 3) & ~3u;
    if (size && w->flash->program(w->flash->ctx, w->page_address, w->page, size)) return FW_IO;
    w->page_address += FW_PAGE_SIZE;
    for (uint32_t i = 0; i < FW_PAGE_SIZE; ++i) w->page[i] = 255;
    return FW_OK;
}

int fw_writer_write(void *ctx, const void *data, uint32_t size)
{
    fw_writer_t *w = ctx;
    const uint8_t *bytes = data;
    if (w->position < w->prefix || size > w->size - (w->position - w->prefix)) return -1;
    while (size) {
        uint32_t offset = w->position % FW_PAGE_SIZE;
        uint32_t count = FW_PAGE_SIZE - offset;
        if (count > size) count = size;
        for (uint32_t i = 0; i < count; ++i) w->page[offset + i] = bytes[i];
        w->position += count; bytes += count; size -= count;
        if (w->position % FW_PAGE_SIZE == 0 && flush(w, FW_PAGE_SIZE)) return -1;
    }
    return 0;
}

int fw_writer_read(void *ctx, uint32_t offset, void *data, uint32_t size)
{
    fw_writer_t *w = ctx;
    uint8_t *bytes = data;
    if (offset > w->position - w->prefix || size > w->position - w->prefix - offset) return -1;
    uint32_t address = w->base + w->prefix + offset;
    while (size) {
        uint32_t count = size;
        if (address < w->page_address) {
            if (count > w->page_address - address) count = w->page_address - address;
            if (w->flash->read(w->flash->ctx, address, bytes, count)) return -1;
        } else {
            if (address - w->page_address >= FW_PAGE_SIZE) return -1;
            if (count > FW_PAGE_SIZE - (address - w->page_address)) count = FW_PAGE_SIZE - (address - w->page_address);
            for (uint32_t i = 0; i < count; ++i) bytes[i] = w->page[address - w->page_address + i];
        }
        address += count; bytes += count; size -= count;
    }
    return 0;
}

int fw_writer_finish(fw_writer_t *w)
{
    if (w->position - w->prefix != w->size) return FW_FORMAT;
    uint32_t used = w->position % FW_PAGE_SIZE;
    return used ? flush(w, used) : FW_OK;
}

int fw_flash_merge(const fw_flash_t *f, uint32_t address, const void *data, uint32_t size)
{
    const uint8_t *bytes = data;
    if (!fw_flash_range(f, address, size)) return FW_FORMAT;
    while (size) {
        uint32_t start = address & ~3u, offset = address & 3u;
        uint8_t word[4];
        if (!fw_flash_range(f, start, 4) || f->read(f->ctx, start, word, 4)) return FW_IO;
        uint32_t count = 4 - offset; if (count > size) count = size;
        for (uint32_t i = 0; i < count; ++i) {
            if ((word[offset + i] & bytes[i]) != bytes[i]) return FW_FORMAT;
            word[offset + i] = bytes[i];
        }
        if (f->program(f->ctx, start, word, 4)) return FW_IO;
        address += count; bytes += count; size -= count;
    }
    return FW_OK;
}
