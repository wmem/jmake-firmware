-- Regeneration only: run against an extracted, fixed x-firmware v0.2.0 tree.
function main(root, output)
    local modules = path.join(path.absolute(root), "addon/modules")
    local api = import("api", {rootdir=modules})
    local fmt = import("format", {rootdir=modules})
    local lz = import("lz4", {rootdir=modules})
    local bs = import("bsdiff", {rootdir=modules})
    output=path.absolute(output);os.mkdir(output)
    local function save(name,data) io.writefile(path.join(output,name),data,{encoding="binary"}) end
    local samples={run={version=7,addr=0x08004000,size=98304},upgrade={addr=0x08004000,size=98304,crc=0x11223344,version=7,dat_size=65432,dat_crc=0xdeadbeef,dat_type=1,type_arg=16384},diff={src_addr=0x08004000,src_size=80000,src_crc=0x10203040,src_version=6,dst_addr=0x08004000,dst_size=98304,dst_crc=0x11223344,dst_version=7,dat_size=50123,dat_crc=0xdeadbeef},encrypt={src_size=50195,dat_size=23456,dat_crc=0xaabbccdd,dat_crypto=0}}
    for kind,info in pairs(samples) do
        if kind~="encrypt" then info.identifier="sample";info.platform="KY3133_B00;TEST" end
        save("header-"..kind..".bin",api.encode_header(kind,info))
    end
    save("product.bin",api.encode_product({name="test",platform="KY3133_B00"}))
    local seed=7
    local function random(size) local parts={};for i=1,size do seed=seed*16807%2147483647;parts[i]=string.char(seed%256) end;return table.concat(parts) end
    local body=random(8192)
    local function app(name,version,data)
        local raw=fmt.u32(0x20020000)..fmt.u32(0x08004009)..string.rep("\255",1016)..fmt.u32(fmt.layout("run").magic)..string.rep("\0",124)..data
        save(name..".raw",raw)
        api.fill_run_header(path.join(output,name..".raw"),path.join(output,name..".bin"),{version=version,addr=0x08004000,identifier="GOLDEN",platform="KY3133_B00;TEST"},{header_capacity=128})
        return path.join(output,name..".bin")
    end
    local old=app("old",1,body)
    local new=app("new",2,body:sub(1,4000).."change"..body:sub(4200).."TAIL")
    for _,mode in ipairs({"none","lz4"}) do
        api.make_upgrade(new,path.join(output,"upgrade-"..mode..".bin"),nil,{compression=mode})
        api.make_diff(old,new,path.join(output,"diff-"..mode..".bin"),nil,{compression=mode})
    end
    for _,limit in ipairs({0,1,256,1000,16384,32768,65535}) do
        save("lz4-"..limit..".bin",lz.compress(body..body..body,limit))
    end
    save("algorithm-input.bin",body..body..body)
    save("algorithm.patch",bs.diff(body,body:sub(1,3000).."edited"..body:sub(3200)))
    save("algorithm-old.bin",body)
    save("algorithm-new.bin",body:sub(1,3000).."edited"..body:sub(3200))
end
