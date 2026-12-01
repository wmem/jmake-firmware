/* Test adapter for the actual production Boot source, not a replacement codec. */
#include "boot.h"
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#define BASE 0x08000000u
#define SIZE (512u * 1024u)
#define APP (BASE + 0x4000u)
#define SOURCE (BASE + 0x60000u)
static unsigned char memory[SIZE];
static int read_flash(void *ctx,uint32_t address,void *data,uint32_t size)
{(void)ctx;if(address<BASE||address-BASE>SIZE||size>SIZE-(address-BASE))return -1;memcpy(data,memory+address-BASE,size);return 0;}
static int erase(void *ctx,uint32_t address)
{(void)ctx;assert(address>=APP&&address<=BASE+SIZE-FW_PAGE_SIZE&&address%FW_PAGE_SIZE==0);memset(memory+address-BASE,255,FW_PAGE_SIZE);return 0;}
static int program(void *ctx,uint32_t address,const void *data,uint32_t size)
{(void)ctx;assert(address>=APP&&address-BASE<=SIZE&&size<=SIZE-(address-BASE));const unsigned char *input=data;for(uint32_t i=0;i<size;i++){unsigned char *byte=&memory[address-BASE+i];assert((*byte&input[i])==input[i]);*byte=input[i];}return 0;}
static size_t load(const char *filename,unsigned char *out,size_t capacity)
{FILE *file=fopen(filename,"rb");assert(file);size_t size=fread(out,1,capacity,file);assert(!ferror(file)&&fgetc(file)==EOF);assert(!fclose(file));return size;}
int main(int argc,char **argv)
{
 assert(argc==4);memset(memory,255,sizeof(memory));load(argv[1],memory+APP-BASE,SOURCE-APP);load(argv[2],memory+SOURCE-BASE,BASE+SIZE-SOURCE);
 unsigned char expected[65536];size_t size=load(argv[3],expected,sizeof(expected));
 const fw_flash_t flash={NULL,BASE,SIZE,read_flash,erase,program};
 const boot_config_t config={.boot_end=APP,.ram_start=0x20000000,.ram_size=0x20000,.platform="TEST",.install_end=BASE+SIZE};
 boot_context_t *context=calloc(1,sizeof(*context));assert(context);boot_result_t result={0};
 int rc=boot_process(&flash,&config,context,&result);
 if(rc||!result.installed||result.version!=2||memcmp(memory+APP-BASE,expected,size)){fprintf(stderr,"Boot reject rc=%d error=%u stage=%u installed=%u version=%u\n",rc,result.upgrade_error,result.stage,result.installed,result.version);return 1;}
 assert(result.app_address==APP);free(context);puts("actual Boot accepted packet; installed bytes exactly equal target APP");return 0;
}
