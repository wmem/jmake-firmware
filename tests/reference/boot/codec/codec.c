#include "codec.h"
#include <limits.h>

typedef struct {
    const fw_reader_t *reader;
    uint8_t *cache;
    uint32_t position, used, count;
} input_t;

int fw_read(const fw_reader_t *r, uint32_t offset, void *data, uint32_t size)
{
    if (!r || !r->read || offset > r->size || size > r->size - offset) return FW_FORMAT;
    if (size && r->read(r->ctx, offset, data, size)) return FW_IO;
    return FW_OK;
}

static int byte(input_t *in)
{
    if (in->position == in->reader->size) return FW_FORMAT;
    if (in->used == in->count) {
        uint32_t count = in->reader->size - in->position;
        if (count > 128) count = 128;
        int result = fw_read(in->reader, in->position, in->cache, count);
        if (result) return result;
        in->count = count; in->used = 0;
    }
    ++in->position;
    return in->cache[in->used++];
}

static int take(input_t *in, uint8_t *data, uint32_t count)
{
    if (count > in->reader->size - in->position) return FW_FORMAT;
    for (uint32_t i = 0; i < count; ++i) {
        int value = byte(in); if (value < 0) return value; data[i] = (uint8_t)value;
    }
    return FW_OK;
}

static int length(input_t *in, uint32_t value, uint32_t maximum, uint32_t *result)
{
    if (value > maximum) return FW_FORMAT;
    if (value == 15) {
        int extra;
        do {
            extra = byte(in); if (extra < 0) return extra;
            if ((uint32_t)extra > maximum - value) return FW_FORMAT;
            value += (uint32_t)extra;
        } while (extra == 255);
    }
    *result = value; return FW_OK;
}

/* 原始 LZ4 block：默认64KiB字典覆盖全部历史，小窗口由调用方显式选择。
 * 每个输出字节只生成一次；预检与正式写入使用同一算法，不读取目标Flash。 */
static int lz4_decode(const fw_reader_t *input, uint32_t size, uint32_t limit,
                      fw_write_fn write, void *ctx, fw_codec_workspace_t *ws)
{
    if (!input || !input->read || !write || !ws || !input->size || limit > size) return FW_FORMAT;
#ifdef FW_LZ4_EXTERNAL_DICTIONARY
    if (!ws->dictionary || ws->dictionary_size < FW_LZ4_WINDOW_SIZE) return FW_FORMAT;
#endif
    input_t in = {input, ws->input, 0, 0, 0};
    uint32_t produced = 0, used = 0;
    while (in.position < input->size) {
        int token = byte(&in); if (token < 0) return token;
        uint32_t count;
        int rc = length(&in, (uint32_t)token >> 4, size - produced, &count); if (rc) return rc;
        if (count > input->size - in.position) return FW_FORMAT;
        while (count) {
            uint32_t n = sizeof(ws->output) - used;
            if (n > count) n = count;
            if (n > limit - produced) n = limit - produced;
            rc = take(&in, ws->output + used, n); if (rc) return rc;
            for (uint32_t i = 0; i < n; ++i)
                ws->dictionary[(produced + i) & (FW_LZ4_WINDOW_SIZE - 1u)] = ws->output[used + i];
            used += n; produced += n; count -= n;
            if (used == sizeof(ws->output) || (produced == limit && limit < size)) {
                if (write(ctx, ws->output, used)) return FW_IO;
                used = 0;
            }
            if (produced == limit && limit < size) return FW_OK;
        }
        if (in.position == input->size) {
            if (produced != size) return FW_FORMAT;
            return used && write(ctx, ws->output, used) ? FW_IO : FW_OK;
        }
        int low = byte(&in); if (low < 0) return low;
        int high = byte(&in); if (high < 0) return high;
        uint32_t distance = (uint32_t)low | ((uint32_t)high << 8);
        if (!distance || distance > produced || size - produced < 4) return FW_FORMAT;
#if FW_LZ4_WINDOW_BITS < 16
        if (distance > FW_LZ4_MAX_DISTANCE) return FW_FORMAT;
#endif
        rc = length(&in, (uint32_t)token & 15, size - produced - 4, &count); if (rc) return rc;
        count += 4;
        while (count) {
            uint32_t n = sizeof(ws->output) - used;
            if (n > count) n = count;
            if (n > limit - produced) n = limit - produced;
            for (uint32_t i = 0; i < n; ++i) {
                uint8_t value = ws->dictionary[(produced - distance) & (FW_LZ4_WINDOW_SIZE - 1u)];
                ws->dictionary[produced & (FW_LZ4_WINDOW_SIZE - 1u)] = value;
                ws->output[used++] = value;
                ++produced;
            }
            count -= n;
            if (used == sizeof(ws->output) || (produced == limit && limit < size)) {
                if (write(ctx, ws->output, used)) return FW_IO;
                used = 0;
            }
            if (produced == limit && limit < size) return FW_OK;
        }
    }
    return FW_FORMAT; /* 最后一次序列必须以 literal 结束。 */
}

int fw_lz4_decode(const fw_reader_t *input, uint32_t size,
                  fw_write_fn write, void *ctx, fw_codec_workspace_t *ws)
{
    return lz4_decode(input, size, size, write, ctx, ws);
}

static int control(input_t *in, int64_t *value)
{
    uint8_t data[8];
    int rc = take(in, data, sizeof(data)); if (rc) return rc;
    if (data[4] || data[5] || data[6] || (data[7] & 127)) return FW_FORMAT;
    uint32_t magnitude = (uint32_t)data[0] | ((uint32_t)data[1] << 8)
                         | ((uint32_t)data[2] << 16) | ((uint32_t)data[3] << 24);
    if (magnitude > INT32_MAX) return FW_FORMAT;
    *value = data[7] & 128 ? -(int64_t)magnitude : (int64_t)magnitude;
    return FW_OK;
}

int fw_bspatch(const fw_reader_t *old, const fw_reader_t *patch, uint32_t size,
               fw_write_fn write, void *ctx, fw_codec_workspace_t *ws)
{
    if (!old || !patch || !write || !ws) return FW_FORMAT;
    input_t in = {patch, ws->input, 0, 0, 0};
    uint32_t produced = 0;
    int64_t oldpos = 0;
    while (produced < size) {
        int64_t a, b, seek;
        int rc = control(&in, &a); if (rc) return rc;
        rc = control(&in, &b); if (rc) return rc;
        rc = control(&in, &seek); if (rc) return rc;
        if (a < 0 || b < 0 || a + b > size - produced) return FW_FORMAT;
        uint32_t count = (uint32_t)a;
        while (count) {
            uint32_t n = count > sizeof(ws->output) ? sizeof(ws->output) : count;
            rc = take(&in, ws->output, n); if (rc) return rc;
            int64_t begin = oldpos < 0 ? -oldpos : 0;
            int64_t end = oldpos + n > old->size ? (int64_t)old->size - oldpos : n;
            if (end > begin) {
                uint32_t valid = (uint32_t)(end - begin);
                rc = fw_read(old, (uint32_t)(oldpos + begin), ws->old, valid); if (rc) return rc;
                for (uint32_t i = 0; i < valid; ++i) ws->output[begin + i] += ws->old[i];
            }
            if (write(ctx, ws->output, n)) return FW_IO;
            oldpos += n; produced += n; count -= n;
        }
        count = (uint32_t)b;
        while (count) {
            uint32_t n = count > sizeof(ws->output) ? sizeof(ws->output) : count;
            rc = take(&in, ws->output, n); if (rc) return rc;
            if (write(ctx, ws->output, n)) return FW_IO;
            produced += n; count -= n;
        }
        oldpos += seek;
    }
    return in.position == patch->size ? FW_OK : FW_FORMAT;
}

typedef struct { uint32_t position, begin, end; uint8_t *data; } range_t;
static int range_write(void *ctx, const void *data, uint32_t size)
{
    range_t *r = ctx;
    const uint8_t *bytes = data;
    uint32_t begin = r->position > r->begin ? r->position : r->begin;
    uint32_t end = r->position + size < r->end ? r->position + size : r->end;
    for (uint32_t at = begin; at < end; ++at) r->data[at - r->begin] = bytes[at - r->position];
    r->position += size;
    return 0;
}

/* 结构检查偶尔读取向量/运行头：每次顺序解码到所需范围末端，不逐字节回溯。
 * 完整CRC/格式验证由fw_lz4_decode负责，此接口只验证到请求位置。 */
int fw_lz4_read_at(const fw_reader_t *input, uint32_t output_size, uint32_t offset,
                   void *data, uint32_t size, fw_codec_workspace_t *ws)
{
    if (!input || !ws || offset > output_size || size > output_size - offset || (size && !data)) return FW_FORMAT;
    if (!size) return FW_OK;
    range_t range = {0, offset, offset + size, data};
    return lz4_decode(input, output_size, range.end, range_write, &range, ws);
}
