#include "boot.h"
#include <limits.h>
#include <stddef.h>

/* 协议由 x-firmware 0.2 提供，禁止误用旧安装头部构建。 */
_Static_assert(sizeof(image_head_upgrade_t) == 64, "upgrade header size");
_Static_assert(offsetof(image_head_upgrade_t, type_arg) == 40, "upgrade type_arg offset");

static uint32_t get32(const uint8_t *p)
{ return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24); }
static void put32(uint8_t *p, uint32_t n)
{ for (unsigned i = 0; i < 4; ++i) p[i] = (uint8_t)(n >> (i * 8)); }

uint32_t boot_crc_update(uint32_t crc, const void *data, uint32_t size)
{
    static const uint32_t table[16] = {0, 0x1db71064, 0x3b6e20c8, 0x26d930ac,
        0x76dc4190, 0x6b6b51f4, 0x4db26158, 0x5005713c, 0xedb88320, 0xf00f9344,
        0xd6d6a3e8, 0xcb61b38c, 0x9b64c2b0, 0x86d3d2d4, 0xa00ae278, 0xbdbdf21c};
    const uint8_t *p = data;
    while (size--) {
        crc ^= *p++;
        crc = (crc >> 4) ^ table[crc & 15];
        crc = (crc >> 4) ^ table[crc & 15];
    }
    return crc;
}

static void progress(boot_context_t *b, uint32_t stage, uint32_t address)
{
    b->result->stage = stage;
    if (b->config->progress) b->config->progress(b->config->progress_ctx, stage, address);
}
static void writer_progress(void *ctx, uint32_t stage, uint32_t address)
{ progress(ctx, stage, address); }

static int read_flash(boot_context_t *b, uint32_t addr, void *data, uint32_t size)
{
    if (!fw_flash_range(b->flash, addr, size)) return -1;
    return b->flash->read(b->flash->ctx, addr, data, size);
}

static uint32_t fixed_size(uint32_t flag)
{
    if (flag == FIRMWARE_MAGIC_IMAGE_RUN) return sizeof(image_head_run_t);
    if (flag == FIRMWARE_MAGIC_IMAGE_UPGRADE) return sizeof(image_head_upgrade_t);
    if (flag == FIRMWARE_MAGIC_IMAGE_DIFF) return sizeof(image_head_diff_t);
    if (flag == FIRMWARE_MAGIC_IMAGE_ENCRYPT) return sizeof(image_head_encrypt_t);
    return 0;
}

static int head_read(boot_context_t *b, const fw_reader_t *r, uint32_t offset, uint8_t *head, int verify)
{
    if (fw_read(r, offset, head, 12)) return -1;
    uint32_t flag = get32(head), size = get32(head + 8), fixed = fixed_size(flag);
    if (!fixed || size < fixed || size > BOOT_HEADER_MAX || offset > r->size || size > r->size - offset) return -1;
    if (fw_read(r, offset, head, size)) return -1;
    if (flag == FIRMWARE_MAGIC_IMAGE_ENCRYPT) {
        if (size != fixed) return -1;
    } else {
        uint32_t count = get32(head + fixed - 4);
        if (!count || count != size - fixed || head[size - 1]) return -1;
        for (uint32_t i = fixed; i + 1 < size; ++i) if (!head[i]) return -1;
        int nul = 0;
        for (uint32_t i = fixed - 20; i < fixed - 4; ++i) if (!head[i]) nul = 1;
        if (!nul) return -1;
    }
    if (verify) {
        b->result->crc_bytes += size - 12;
        if ((boot_crc_update(0xffffffff, head + 12, size - 12) ^ 0xffffffff) != get32(head + 4)) return -1;
    }
    return 0;
}

static int crc_check(boot_context_t *b, const fw_reader_t *r, uint32_t expected)
{
    uint32_t crc = 0xffffffff;
    for (uint32_t offset = 0; offset < r->size;) {
        uint32_t size = r->size - offset;
        if (size > sizeof(b->io)) size = sizeof(b->io);
        if (fw_read(r, offset, b->io, size)) return -1;
        crc = boot_crc_update(crc, b->io, size); offset += size;
        b->result->crc_bytes += size;
    }
    return (crc ^ 0xffffffff) == expected ? 0 : -1;
}

static int ram_stack(const boot_config_t *cfg, uint32_t sp)
{
    return !(sp & 7) && ((sp > cfg->ram_start && sp - cfg->ram_start <= cfg->ram_size)
        || (sp > cfg->tcm_start && sp - cfg->tcm_start <= cfg->tcm_size));
}
static int vector_check(boot_context_t *b, const fw_reader_t *r, uint32_t addr, uint32_t size)
{
    uint8_t data[8];
    if (size < 8 || fw_read(r, 0, data, 8)) return -1;
    uint32_t reset = get32(data + 4);
    return ram_stack(b->config, get32(data)) && (reset & 1) && reset - 1 >= addr + 8
           && reset - 1 - addr < size ? 0 : -1;
}

static int platform_supported(boot_context_t *b, const uint8_t *head)
{
    uint32_t fixed = fixed_size(get32(head)), total = get32(head + 8);
    if (!fixed || fixed >= total || !b->platform[0]) return 0;
    uint32_t start = fixed, length = 0;
    while (b->platform[length]) ++length;
    for (uint32_t i = fixed; i < total; ++i) {
        if (head[i] == ';' || !head[i]) {
            if (i - start == length) {
                uint32_t j = 0;
                while (j < length && head[start + j] == (uint8_t)b->platform[j]) ++j;
                if (j == length) return 1;
            }
            start = i + 1;
        }
    }
    return 0;
}

static int product_platform(boot_context_t *b)
{
    if (b->config->platform && !b->platform_state) {
        unsigned i=0;
        while (b->config->platform[i] && i+1<sizeof(b->platform)) {
            b->platform[i]=b->config->platform[i]; ++i;
        }
        b->platform[i]=0;
        b->product_page=b->config->install_end;
        b->platform_state=i && !b->config->platform[i] ? 1 : -1;
    }
    if (b->platform_state) return b->platform_state > 0 ? 0 : -1;
    b->platform_state = -1;
    uint32_t count = 0, end = b->flash->base + b->flash->size;
    /* other 的起点不固定；只从所有升级包之后按自然字对齐扫描产品头。 */
    uint32_t start = (b->upgrade_end + 3) & ~3u;
    for (uint32_t block = start; block < end;) {
        uint32_t bytes = end - block;
        if (bytes > sizeof(b->io)) bytes = sizeof(b->io);
        if (read_flash(b, block, b->io, bytes)) return -1;
        for (uint32_t at = 0; at + 4 <= bytes; at += 4) {
            uint32_t addr = block + at;
            if (addr > end - 12 || get32(b->io + at) != PRODUCT_MAGIC) continue;
            uint8_t head[12];
            if (read_flash(b, addr, head, 12)) continue;
            uint32_t size = get32(head + 8);
            if (!size || size > sizeof(b->scratch_head) || !fw_flash_range(b->flash, addr + 12, size)) continue;
            if (read_flash(b, addr + 12, b->scratch_head, size)) continue;
            b->result->crc_bytes += size;
            if ((boot_crc_update(0xffffffff, b->scratch_head, size) ^ 0xffffffff) != get32(head + 4)) continue;
            for (uint32_t at = 0; at < size;) {
                uint32_t last = at;
                while (last < size && b->scratch_head[last]) ++last;
                if (last == size) break;
                static const char key[] = "platform=";
                uint32_t i = 0;
                while (i < sizeof(key) - 1 && at + i < last && b->scratch_head[at + i] == (uint8_t)key[i]) ++i;
                if (i == sizeof(key) - 1) {
                    uint32_t n = last - at - i;
                    if (!n || n >= sizeof(b->platform)) return -1;
                    if (++count != 1) return -1;
                    b->product_page = addr & ~(FW_PAGE_SIZE - 1);
                    for (uint32_t j = 0; j < n; ++j) b->platform[j] = (char)b->scratch_head[at + i + j];
                    b->platform[n] = 0;
                }
                at = last + 1;
            }
        }
        block += bytes;
    }
    if (count == 1) {b->platform_state = 1; return 0;}
    b->platform[0] = 0;
    return -1;
}

/* 1=首个合法运行头，0=继续查找，-1=该目标版本/平台不允许。 */
static int run_candidate(boot_context_t *b, const fw_reader_t *r, uint32_t offset,
                         uint32_t addr, uint32_t size, uint32_t version, int verify,
                         boot_app_t *app)
{
    uint8_t flag[4];
    if (fw_read(r, offset, flag, 4) || get32(flag) != FIRMWARE_MAGIC_IMAGE_RUN) return 0;
    if (head_read(b, r, offset, b->scratch_head, verify)) return 0;
    if (get32(b->scratch_head + 16) != addr || get32(b->scratch_head + 20) != size) return 0;
    uint32_t actual_version = get32(b->scratch_head + 12);
    if (verify && (actual_version != version || !platform_supported(b, b->scratch_head))) return -1;
    if (app) *app = (boot_app_t){addr, size, actual_version, addr + offset};
    return 1;
}

static int data_run(boot_context_t *b, const fw_reader_t *r, uint32_t addr, uint32_t size,
                    uint32_t version, int verify, boot_app_t *app)
{
    if (addr < b->config->boot_end || addr % FW_PAGE_SIZE || size < 8 || !fw_flash_range(b->flash, addr, size)) return -1;
    if (vector_check(b, r, addr, size)) return -1;
    for (uint32_t offset = 0; offset + sizeof(image_head_run_t) <= size; offset += 1024) {
        int rc = run_candidate(b, r, offset, addr, size, version, verify, app);
        if (rc) return rc == 1 ? 0 : -1;
    }
    return -1;
}

static int find_app(boot_context_t *b, boot_app_t *app)
{
    uint32_t end = b->flash->base + b->flash->size;
    for (uint32_t pos = b->config->boot_end; pos <= end - sizeof(image_head_run_t); pos += 1024) {
        uint8_t flag[4];
        if (read_flash(b, pos, flag, 4) || get32(flag) != FIRMWARE_MAGIC_IMAGE_RUN) continue;
        fw_window_t window;
        fw_reader_t region = fw_window_reader(&window, b->flash, pos, end - pos);
        if (head_read(b, &region, 0, b->scratch_head, 0)) continue;
        uint32_t addr = get32(b->scratch_head + 16), size = get32(b->scratch_head + 20);
        /* 暂存/包里的 RUN 副本不属于它声明的运行地址范围。 */
        if (addr < b->config->boot_end || addr % FW_PAGE_SIZE || pos < addr || !fw_flash_range(b->flash, addr, size)
            || pos - addr >= size || get32(b->scratch_head + 8) > size - (pos - addr)) continue;
        uint32_t version = get32(b->scratch_head + 12);
        region = fw_window_reader(&window, b->flash, addr, size);
        if (vector_check(b, &region, addr, size)) continue;
        *app = (boot_app_t){addr, size, version, pos}; return 0;
    }
    *app = (boot_app_t){0}; return -1;
}

static int packet_head(boot_context_t *b, uint32_t addr, uint8_t *head)
{
    fw_window_t window;
    fw_reader_t region = fw_window_reader(&window, b->flash, addr, b->flash->base + b->flash->size - addr);
    if (head_read(b, &region, 0, head, 1)) return -1;
    uint32_t flag = get32(head), offset;
    if (flag == FIRMWARE_MAGIC_IMAGE_UPGRADE) offset = 28;
    else if (flag == FIRMWARE_MAGIC_IMAGE_DIFF) offset = 44;
    else if (flag == FIRMWARE_MAGIC_IMAGE_ENCRYPT) offset = 16;
    else return -1;
    uint32_t header = get32(head + 8), size = get32(head + offset);
    return size && fw_flash_range(b->flash, addr + header, size) ? 0 : -1;
}

/* 差分重建暂存区在提交可识别升级头前验证；完整升级不再预解压。 */
static int complete_data(boot_context_t *b, const fw_reader_t *input,
                         uint32_t addr, uint32_t size, uint32_t crc, uint32_t version)
{
    if (input->size != size || crc_check(b, input, crc)) return -1;
    return data_run(b, input, addr, size, version, 1, 0);
}

static int copy(const fw_reader_t *input, fw_write_fn write, void *ctx, uint8_t *buffer, uint32_t size)
{
    for (uint32_t offset = 0; offset < input->size;) {
        uint32_t count = input->size - offset; if (count > size) count = size;
        if (fw_read(input, offset, buffer, count) || write(ctx, buffer, count)) return -1;
        offset += count;
    }
    return 0;
}

static int begin_writer(boot_context_t *b, uint32_t addr, uint32_t prefix, uint32_t size,
                        uint32_t limit, fw_window_t *protect, uint32_t stage)
{
    if (fw_writer_begin(&b->writer, b->flash, b->page, addr, prefix, size, limit, protect)) return -1;
    b->writer.progress = writer_progress; b->writer.progress_ctx = b; b->writer.stage = stage;
    progress(b, stage, addr);
    return 0;
}

static int erase_source(boot_context_t *b, uint32_t addr)
{
    if (addr < b->config->boot_end || addr % FW_PAGE_SIZE || !fw_flash_range(b->flash, addr, FW_PAGE_SIZE)) return -1;
    progress(b, BOOT_CLEAN, addr);
    return b->flash->erase_page(b->flash->ctx, addr);
}

static int erase_span(boot_context_t *b, uint32_t addr, uint32_t size)
{
    if (size > UINT32_MAX - (FW_PAGE_SIZE - 1)) return -1;
    uint32_t span = (size + FW_PAGE_SIZE - 1) & ~(FW_PAGE_SIZE - 1);
    if (!span || addr > b->product_page || span > b->product_page - addr) return -1;
    /* 头页最后擦除，清理中复位时仍能识别安装目标并验证已安装 APP。 */
    for (uint32_t at = span; at > FW_PAGE_SIZE;) {
        at -= FW_PAGE_SIZE;
        if (erase_source(b, addr + at)) return -1;
    }
    return erase_source(b, addr);
}

static int cleanup(boot_context_t *b, uint32_t source)
{
    /* 先清理与暂存位置相符的原压缩包，完整恢复源最后失效。 */
    uint32_t end = b->flash->base + b->flash->size;
    for (uint32_t pos = source + FW_PAGE_SIZE; pos <= end - 28; pos += FW_PAGE_SIZE) {
        uint8_t flag[4];
        if (read_flash(b, pos, flag, 4) || get32(flag) != FIRMWARE_MAGIC_IMAGE_ENCRYPT) continue;
        if (packet_head(b, pos, b->scratch_head)) continue;
        uint32_t expanded = get32(b->scratch_head + 12);
        if (expanded > UINT32_MAX - (FW_PAGE_SIZE - 1)) continue;
        uint32_t span = (expanded + FW_PAGE_SIZE - 1) & ~(FW_PAGE_SIZE - 1);
        if (span <= pos - b->config->boot_end && pos - span == source
            && erase_span(b, pos, get32(b->scratch_head + 8) + get32(b->scratch_head + 16))) return -1;
    }
    return erase_span(b, source, get32(b->source_head + 8) + get32(b->source_head + 28));
}

static int install(boot_context_t *b, uint32_t source)
{
    uint8_t *h = b->source_head;
    uint32_t addr = get32(h + 12), size = get32(h + 16), crc = get32(h + 20);
    uint32_t version = get32(h + 24), packed = get32(h + 28), mode = get32(h + 36);
    uint32_t arg = get32(h + 40);
    if (mode > 1 || (!mode && arg) || (mode && arg > 65535u)) return BOOT_BAD_HEADER;
    if (mode && arg > FW_LZ4_MAX_DISTANCE) return BOOT_BAD_CODEC;
    if (!mode && packed != size) return BOOT_BAD_PAYLOAD;
    if (addr < b->config->boot_end || addr % FW_PAGE_SIZE || !size || addr > source || size > source - addr
        || ((size + FW_PAGE_SIZE - 1) & ~(FW_PAGE_SIZE - 1)) > source - addr) return BOOT_NO_SPACE;
    fw_window_t target_window;
    fw_reader_t target = fw_window_reader(&target_window, b->flash, addr, size);
    progress(b, BOOT_VALIDATE, source);
    int already = !crc_check(b, &target, crc) && !data_run(b, &target, addr, size, version, 1, 0);
    if (!already) {
        fw_window_t input_window;
        fw_reader_t input = fw_window_reader(&input_window, b->flash, source + get32(h + 8), packed);
        if (crc_check(b, &input, get32(h + 32))) return BOOT_BAD_PAYLOAD;
        if (begin_writer(b, addr, 0, size, source, 0, BOOT_INSTALL)) return BOOT_NO_SPACE;
        int rc = mode ? fw_lz4_decode(&input, size, fw_writer_write, &b->writer, &b->codec)
                      : copy(&input, fw_writer_write, &b->writer, b->io, sizeof(b->io));
        if (!rc) rc = fw_writer_finish(&b->writer);
        b->target_touched |= b->writer.touched;
        if (rc) return BOOT_INSTALL_FAILED;
    }
    progress(b, BOOT_VERIFY, addr);
    if (crc_check(b, &target, crc) || data_run(b, &target, addr, size, version, 1, 0)) return BOOT_INSTALL_FAILED;
    if (b->app.addr && b->app.addr != addr && (b->app.header_address < addr || b->app.header_address - addr >= size)) {
        uint32_t invalid = 0;
        if (fw_flash_merge(b->flash, b->app.header_address, &invalid, 4)) return BOOT_IO_FAILED;
    }
    /* 目标完整验证后、任何来源失效之前；失败保原源，不冒充installed。 */
    if (b->config->confirm_install && b->config->confirm_install(b->config->install_ctx,
            addr,size,crc,version)) return BOOT_IO_FAILED;
    b->result->installed = 1;
    progress(b, BOOT_CLEAN, source);
    if (cleanup(b, source)) return BOOT_IO_FAILED;
    return 0;
}

static int patch_diff(boot_context_t *b, uint32_t source, uint32_t original)
{
    uint8_t *h = b->source_head;
    image_head_diff_t d;
    uint8_t *bytes = (uint8_t *)&d;
    for (uint32_t i = 0; i < sizeof(d); ++i) bytes[i] = h[i];
    uint32_t plen = get32(h + sizeof(d) - 4), upsize = sizeof(image_head_upgrade_t) + plen;
    if (!b->app.addr || d.src_addr != b->app.addr || d.src_size != b->app.size || d.src_version != b->app.version) return BOOT_BAD_BASELINE;
    if (d.dst_addr < b->config->boot_end || d.dst_addr % FW_PAGE_SIZE || d.dst_size < 8 || source < d.src_addr
        || d.src_size > source - d.src_addr || d.dst_addr > source
        || d.dst_size > source - d.dst_addr || source > original || upsize > original - source
        || d.dst_size > original - source - upsize) return BOOT_NO_SPACE;
    fw_window_t old_window, patch_window;
    fw_reader_t old = fw_window_reader(&old_window, b->flash, d.src_addr, d.src_size);
    fw_reader_t patch = fw_window_reader(&patch_window, b->flash, source + d.magic.size, d.dat_size);
    if (crc_check(b, &old, d.src_crc)) return BOOT_BAD_BASELINE;
    if (crc_check(b, &patch, d.dat_crc)) return BOOT_BAD_PAYLOAD;
    patch_window.read_end = 0; /* 校验不能被当成算法已持有全部未读字节。 */
    if (begin_writer(b, source, upsize, d.dst_size, original, &patch_window, BOOT_PATCH)) return BOOT_NO_SPACE;
    if (fw_bspatch(&old, &patch, d.dst_size, fw_writer_write, &b->writer, &b->codec)
        || fw_writer_finish(&b->writer)) return BOOT_BAD_CODEC;
    /* 新头先留在 RAM，Flash 中 magic 仍无效；载荷验证后才提交。 */
    for (uint32_t i = 0; i < plen; ++i) h[sizeof(image_head_upgrade_t) + i] = h[sizeof(d) + i];
    put32(h, FIRMWARE_MAGIC_IMAGE_UPGRADE); put32(h + 8, upsize);
    put32(h + 12, d.dst_addr); put32(h + 16, d.dst_size); put32(h + 20, d.dst_crc); put32(h + 24, d.dst_version);
    put32(h + 28, d.dst_size); put32(h + 32, d.dst_crc); put32(h + 36, 0); put32(h + 40, 0);
    for (uint32_t i = 0; i < 16; ++i) h[44 + i] = (uint8_t)d.identifier[i];
    put32(h + 60, plen); put32(h + 4, boot_crc_update(0xffffffff, h + 12, upsize - 12) ^ 0xffffffff);
    fw_window_t staged_window;
    fw_reader_t staged = fw_window_reader(&staged_window, b->flash, source + upsize, d.dst_size);
    progress(b, BOOT_VALIDATE, source);
    if (complete_data(b, &staged, d.dst_addr, d.dst_size, d.dst_crc, d.dst_version)) return BOOT_BAD_PAYLOAD;
    progress(b, BOOT_COMMIT, source);
    if (fw_flash_merge(b->flash, source + 4, h + 4, upsize - 4)
        || fw_flash_merge(b->flash, source, h, 4)) return BOOT_IO_FAILED;
    b->source_head_size = upsize; b->source_flag = FIRMWARE_MAGIC_IMAGE_UPGRADE;
    return install(b, source);
}

typedef struct { const fw_reader_t *input; uint32_t size; fw_codec_workspace_t *workspace; } virtual_t;
static int virtual_read(void *ctx, uint32_t offset, void *data, uint32_t size)
{
    virtual_t *v = ctx;
    return fw_lz4_read_at(v->input, v->size, offset, data, size, v->workspace);
}

static int encrypted_diff(boot_context_t *b, uint32_t pos)
{
    uint8_t *h = b->source_head;
    uint32_t size = get32(h + 12), packed = get32(h + 16);
    if (get32(h + 24) || size < sizeof(image_head_diff_t) + 1 || size > UINT32_MAX - 4095) return BOOT_BAD_HEADER;
    uint32_t span = (size + 4095) & ~4095u;
    uint32_t old_end = b->app.addr ? b->app.addr + b->app.size : b->config->boot_end;
    if (!b->app.addr || span > pos - b->config->boot_end || pos - span < old_end) return BOOT_NO_SPACE;
    uint32_t work = pos - span;
    fw_window_t input_window;
    fw_reader_t input = fw_window_reader(&input_window, b->flash, pos + get32(h + 8), packed);
    virtual_t v = {&input, size, &b->codec};
    fw_reader_t virtual = {&v, virtual_read, size};
    if (head_read(b, &virtual, 0, b->scratch_head, 1) || get32(b->scratch_head) != FIRMWARE_MAGIC_IMAGE_DIFF) return BOOT_BAD_HEADER;
    if (!platform_supported(b, b->scratch_head)) return BOOT_BAD_PLATFORM;
    uint32_t dstsize = get32(b->scratch_head + 32), srcaddr = get32(b->scratch_head + 12);
    uint32_t upsize = sizeof(image_head_upgrade_t) + get32(b->scratch_head + sizeof(image_head_diff_t) - 4);
    if (srcaddr != b->app.addr || get32(b->scratch_head + 16) != b->app.size
        || get32(b->scratch_head + 24) != b->app.version) return BOOT_BAD_BASELINE;
    if (dstsize > work - srcaddr || upsize > span || dstsize > span - upsize
        || size != get32(b->scratch_head + 8) + get32(b->scratch_head + 44)) return BOOT_NO_SPACE;
    fw_window_t baseline_window;
    fw_reader_t baseline = fw_window_reader(&baseline_window, b->flash, b->app.addr, b->app.size);
    if (crc_check(b, &baseline, get32(b->scratch_head + 20))) return BOOT_BAD_BASELINE;
    if (begin_writer(b, work, 0, size, pos, 0, BOOT_DECOMPRESS)) return BOOT_NO_SPACE;
    if (fw_lz4_decode(&input, size, fw_writer_write, &b->writer, &b->codec)
        || fw_writer_finish(&b->writer)) return BOOT_BAD_CODEC;
    progress(b, BOOT_VALIDATE, work);
    if (packet_head(b, work, b->source_head) || get32(b->source_head) != FIRMWARE_MAGIC_IMAGE_DIFF) return BOOT_BAD_HEADER;
    return patch_diff(b, work, pos);
}

int boot_process(const fw_flash_t *flash, const boot_config_t *config, boot_context_t *b, boot_result_t *result)
{
    if (!flash || !config || !b || !result || !flash->read || !flash->program || !flash->erase_page
        || flash->size > UINT32_MAX - flash->base || flash->size < FW_PAGE_SIZE || flash->base % FW_PAGE_SIZE
        || flash->size % FW_PAGE_SIZE
        || config->boot_end % FW_PAGE_SIZE || config->boot_end < flash->base + FW_PAGE_SIZE
        || config->boot_end > flash->base + flash->size) return -1;
    b->flash = flash; b->config = config; b->result = result;
    *result = (boot_result_t){0}; b->platform_state = 0; b->platform[0] = 0; b->product_page = 0; b->target_touched = 0;
    b->upgrade_end = config->boot_end;
    progress(b, BOOT_FIND_APP, config->boot_end);
    find_app(b, &b->app);
    progress(b, BOOT_SCAN, config->boot_end);
    /* 安装中途的 RUN 头可能结构合法而 size 已损坏，不能据此跳过完整恢复源。 */
    uint32_t start = config->boot_end;
    uint32_t end = flash->base + flash->size;
    /* 头部扫描确定产品信息下界，避免把升级载荷中的产品副本当成当前产品。 */
    for (uint32_t pos = start; pos <= end - 12; pos += FW_PAGE_SIZE) {
        uint8_t flag[4];
        if (read_flash(b, pos, flag, 4)) return -1;
        if (config->accept_source && !config->accept_source(config->install_ctx,pos)) continue;
        uint32_t f = get32(flag);
        if (f != FIRMWARE_MAGIC_IMAGE_UPGRADE && f != FIRMWARE_MAGIC_IMAGE_DIFF && f != FIRMWARE_MAGIC_IMAGE_ENCRYPT) continue;
        if (packet_head(b, pos, b->source_head)) {
            result->upgrade_error = BOOT_BAD_HEADER; result->error_stage = BOOT_SCAN; continue;
        }
        uint32_t field = f == FIRMWARE_MAGIC_IMAGE_UPGRADE ? 28 : f == FIRMWARE_MAGIC_IMAGE_DIFF ? 44 : 16;
        uint32_t packet_end = pos + get32(b->source_head + 8) + get32(b->source_head + field);
        if (packet_end > b->upgrade_end) b->upgrade_end = packet_end;
    }
    for (unsigned pass = 0; pass < 4 && !result->installed; ++pass) {
        for (uint32_t pos = start; pos <= end - 12; pos += FW_PAGE_SIZE) {
            uint8_t flag[4];
            if (read_flash(b, pos, flag, 4)) return -1;
            if (config->accept_source && !config->accept_source(config->install_ctx,pos)) continue;
            uint32_t f = get32(flag);
            if (f != FIRMWARE_MAGIC_IMAGE_UPGRADE && f != FIRMWARE_MAGIC_IMAGE_DIFF && f != FIRMWARE_MAGIC_IMAGE_ENCRYPT) continue;
            if (packet_head(b, pos, b->source_head)) continue;
            uint32_t mode = f == FIRMWARE_MAGIC_IMAGE_UPGRADE ? get32(b->source_head + 36) : 0;
            unsigned category = f == FIRMWARE_MAGIC_IMAGE_UPGRADE ? (mode ? 1 : 0) : f == FIRMWARE_MAGIC_IMAGE_DIFF ? 2 : 3;
            if (category != pass) continue;
            b->source_address = result->source_address = pos; b->source_flag = f;
            b->source_head_size = get32(b->source_head + 8);
            uint32_t field = f == FIRMWARE_MAGIC_IMAGE_UPGRADE ? 28 : f == FIRMWARE_MAGIC_IMAGE_DIFF ? 44 : 16;
            fw_window_t window;
            fw_reader_t payload = fw_window_reader(&window, flash, pos + b->source_head_size, get32(b->source_head + field));
            int error;
            progress(b, BOOT_VALIDATE, pos);
            if (product_platform(b) || (f != FIRMWARE_MAGIC_IMAGE_ENCRYPT && !platform_supported(b, b->source_head))) error = BOOT_BAD_PLATFORM;
            else if (f == FIRMWARE_MAGIC_IMAGE_UPGRADE) error = install(b, pos);
            else if (crc_check(b, &payload, get32(b->source_head + field + 4))) error = BOOT_BAD_PAYLOAD;
            else if (f == FIRMWARE_MAGIC_IMAGE_DIFF) {
                /* 未压缩差分包原地转化会破坏唯一补丁，当前只接受有外层源的流程。 */
                error = BOOT_BAD_HEADER;
            } else error = encrypted_diff(b, pos);
            if (error) {
                result->upgrade_error = (uint32_t)error; result->error_stage = result->stage;
                progress(b, BOOT_REJECT, pos);
                /* 写后校验失败时，即使重试没有产生新写操作，也不能启动无效 APP。 */
                if (b->target_touched || error == BOOT_INSTALL_FAILED) return -1;
            } else result->upgrade_error = result->error_stage = 0;
            if (result->installed) break;
        }
    }
    boot_app_t app;
    progress(b, BOOT_FIND_APP, config->boot_end);
    if (find_app(b, &app)) return 1;
    result->app_address = app.addr; result->version = app.version;
    progress(b, BOOT_JUMP, app.addr);
    return 0;
}

/* 消费工程只读提交预检；复用原codec，不引入第二套格式/安装算法。 */
typedef struct {
    boot_context_t *b;
    boot_candidate_t *c;
    uint32_t position, crc;
    uint8_t first[8];
    int run;
} candidate_stream_t;
typedef struct { const uint8_t *bytes; uint32_t size; } candidate_memory_t;
static int candidate_memory_read(void *ctx,uint32_t offset,void *data,uint32_t size)
{
    candidate_memory_t *m=ctx;
    if(offset>m->size || size>m->size-offset)return -1;
    for(uint32_t i=0;i<size;++i)((uint8_t*)data)[i]=m->bytes[offset+i];
    return 0;
}
static int candidate_run(candidate_stream_t *s,uint32_t used)
{
    candidate_memory_t memory={s->b->page,used};
    fw_reader_t reader={&memory,candidate_memory_read,used};
    int rc=run_candidate(s->b,&reader,0,s->c->target,s->c->size,s->c->version,1,0);
    if(rc<0)return -1;
    if(rc)s->run=1;
    return 0;
}
static int candidate_write(void *ctx,const void *data,uint32_t size)
{
    candidate_stream_t *s=ctx;
    if(s->position>s->c->size || size>s->c->size-s->position)return -1;
    s->crc=boot_crc_update(s->crc,data,size);
    for(uint32_t i=0;i<size;++i) {
        uint8_t byte=((const uint8_t*)data)[i];
        if(s->position<8)s->first[s->position]=byte;
        uint32_t offset=s->position%1024;
        if(offset<BOOT_HEADER_MAX)s->b->page[offset]=byte;
        ++s->position;
        if(offset+1==BOOT_HEADER_MAX && candidate_run(s,BOOT_HEADER_MAX))return -1;
    }
    return 0;
}
/* BSPATCH只用input/output/old，嵌套LZ4读取复用字典，暂存这些小缓存。
 * patch reader覆盖BSPATCH的128B及CRC的256B读取；禁止输出与LZ4自身缓存别名。 */
typedef struct { virtual_t *v; uint32_t begin,size; } candidate_patch_t;
static int candidate_patch_read(void *ctx,uint32_t offset,void *data,uint32_t size)
{
    candidate_patch_t *p=ctx;
    fw_codec_workspace_t *w=p->v->workspace;
    uint8_t input[128],output[256],old[256],bytes[256];
    if(size>sizeof(bytes) || offset>p->size || size>p->size-offset)return -1;
    for(unsigned i=0;i<sizeof(input);++i)input[i]=w->input[i];
    for(unsigned i=0;i<sizeof(output);++i) {output[i]=w->output[i];old[i]=w->old[i];}
    int rc=fw_lz4_read_at(p->v->input,p->v->size,p->begin+offset,bytes,size,w);
    for(unsigned i=0;i<sizeof(input);++i)w->input[i]=input[i];
    for(unsigned i=0;i<sizeof(output);++i) {w->output[i]=output[i];w->old[i]=old[i];}
    if(!rc)for(unsigned i=0;i<size;++i)((uint8_t*)data)[i]=bytes[i];
    return rc;
}
int boot_candidate_check(const fw_flash_t *flash,const boot_config_t *cfg,
                         uint32_t source,uint32_t bytes,boot_context_t *b,boot_candidate_t *out)
{
    if(!flash || !cfg || !b || !out || !flash->read || !bytes ||
       source%FW_PAGE_SIZE || source<cfg->boot_end || !fw_flash_range(flash,source,bytes))return -1;
    boot_result_t diagnostic={0};
    b->flash=flash;b->config=cfg;b->result=&diagnostic;b->platform_state=0;
    b->platform[0]=0;b->upgrade_end=source+bytes;
    if(packet_head(b,source,b->source_head) || product_platform(b))return -1;
    uint8_t *h=b->source_head;
    boot_candidate_t c={.source=source,.source_size=bytes,.format=get32(h)};
    uint32_t header=get32(h+8),field=c.format==FIRMWARE_MAGIC_IMAGE_UPGRADE?28:16;
    if(c.format!=FIRMWARE_MAGIC_IMAGE_UPGRADE && c.format!=FIRMWARE_MAGIC_IMAGE_ENCRYPT)return -1;
    if(header>bytes || get32(h+field)!=bytes-header)return -1;
    fw_window_t window;
    fw_reader_t input=fw_window_reader(&window,flash,source+header,bytes-header);
    if(crc_check(b,&input,get32(h+field+4)))return -1;
    virtual_t v={&input,get32(h+12),&b->codec};
    if(c.format==FIRMWARE_MAGIC_IMAGE_ENCRYPT) {
        if(get32(h+24) || v.size>UINT32_MAX-4095)return -1;
        c.work_size=(v.size+4095)&~4095u;
        if(c.work_size>source-cfg->boot_end)return -1;
        c.work=source-c.work_size;
        fw_reader_t inner={&v,virtual_read,v.size};
        if(head_read(b,&inner,0,h,1) || get32(h)!=FIRMWARE_MAGIC_IMAGE_DIFF || !platform_supported(b,h))return -1;
        uint32_t src=get32(h+12),length=get32(h+16);
        if(src<cfg->boot_end || src>c.work || length>c.work-src)return -1;
        /* 同原encrypted_diff/patch_diff核实际RUN身份，字节CRC不能替代版本/范围。 */
        boot_app_t baseline_app;
        if(find_app(b,&baseline_app) || src!=baseline_app.addr || length!=baseline_app.size ||
           get32(h+24)!=baseline_app.version)return -1;
        fw_window_t baseline_window;
        fw_reader_t baseline=fw_window_reader(&baseline_window,flash,src,length);
        if(crc_check(b,&baseline,get32(h+20)))return -1;
        c.target=get32(h+28);c.size=get32(h+32);c.crc=get32(h+36);c.version=get32(h+40);
        uint32_t inner_header=get32(h+8),patch_size=get32(h+44);
        if(inner_header>v.size || patch_size!=v.size-inner_header ||
           sizeof(image_head_upgrade_t)+get32(h+sizeof(image_head_diff_t)-4)>c.work_size ||
           c.size>c.work_size-sizeof(image_head_upgrade_t)-get32(h+sizeof(image_head_diff_t)-4))return -1;
        if(c.target<cfg->boot_end || c.target%FW_PAGE_SIZE || c.target>c.work || c.size>c.work-c.target)return -1;
        candidate_patch_t patch={&v,inner_header,patch_size};
        fw_reader_t patch_reader={&patch,candidate_patch_read,patch_size};
        if(crc_check(b,&patch_reader,get32(h+48)))return -1;
        candidate_stream_t stream={b,&c,0,0xffffffff,{0},0};
        if(fw_bspatch(&baseline,&patch_reader,c.size,candidate_write,&stream,&b->codec))return -1;
        if(stream.position%1024<BOOT_HEADER_MAX && candidate_run(&stream,stream.position%1024))return -1;
        candidate_memory_t memory={stream.first,8};fw_reader_t first={&memory,candidate_memory_read,8};
        if(!stream.run || (stream.crc^0xffffffff)!=c.crc || vector_check(b,&first,c.target,c.size))return -1;
    } else {
        if(!platform_supported(b,h))return -1;
        c.target=get32(h+12);c.size=get32(h+16);c.crc=get32(h+20);c.version=get32(h+24);
        if(c.target<cfg->boot_end || c.target%FW_PAGE_SIZE || c.target>source ||
           c.size>source-c.target || !c.size)return -1;
        uint32_t mode=get32(h+36),arg=get32(h+40);
        if(mode>1 || (!mode && (arg || input.size!=c.size)) || (mode && arg>FW_LZ4_MAX_DISTANCE))return -1;
        candidate_stream_t stream={b,&c,0,0xffffffff,{0},0};
        int rc=mode?fw_lz4_decode(&input,c.size,candidate_write,&stream,&b->codec):copy(&input,candidate_write,&stream,b->io,sizeof(b->io));
        if(rc)return -1;
        if(stream.position%1024<BOOT_HEADER_MAX && candidate_run(&stream,stream.position%1024))return -1;
        candidate_memory_t memory={stream.first,8};fw_reader_t first={&memory,candidate_memory_read,8};
        if(!stream.run || (stream.crc^0xffffffff)!=c.crc || vector_check(b,&first,c.target,c.size))return -1;
    }
    *out=c;return 0;
}
