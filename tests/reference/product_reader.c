#include <x_firmware/product.h>
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
static uint32_t crc(const unsigned char *data,size_t size)
{uint32_t value=0xffffffff;while(size--){value^=*data++;for(unsigned i=0;i<8;i++)value=(value>>1)^((value&1)?0xedb88320:0);}return value^0xffffffff;}
int main(int argc,char **argv)
{assert(argc==2);FILE *file=fopen(argv[1],"rb");assert(file);assert(!fseek(file,0,SEEK_END));long length=ftell(file);assert(length>=12);rewind(file);unsigned char *data=malloc((size_t)length);assert(data);assert(fread(data,1,(size_t)length,file)==(size_t)length);assert(!fclose(file));product_head_t header;memcpy(&header,data,12);assert(header.flag==PRODUCT_MAGIC&&header.size==(size_t)length-12&&header.crc32==crc(data+12,header.size));size_t entries=0,pos=12;while(pos<(size_t)length){size_t end=pos;while(end<(size_t)length&&data[end])end++;assert(end<(size_t)length);const unsigned char *eq=memchr(data+pos,'=',end-pos);assert(eq&&eq>data+pos);entries++;pos=end+1;}printf("entries=%zu bytes=%u crc=%08x\n",entries,header.size,header.crc32);free(data);return 0;}
