#define _POSIX_C_SOURCE 200809L
/* Own-window title repair and read-only framebuffer capture. No services changed. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#define APP "com.papercal.dashboard.fullscreen.probe"
#define MAX_TITLE 2048
static int title_for_process(const char *src, char *dst, size_t size, int allow_missing_id) {
    if (!src || strlen(src) >= MAX_TITLE || size < MAX_TITLE) return 0;
    int id=0, layer=0, role=0, pc=0; size_t used=0;
    for (const char *p=src; *p;) {
        const char *end=strchr(p,'_'); size_t n=end?(size_t)(end-p):strlen(p);
        if (n>=2 && !memcmp(p,"L:",2)) { if(n!=3 || memcmp(p,"L:A",3)) return 0; layer++; }
        if (n>=2 && !memcmp(p,"N:",2)) { if(n!=13 || memcmp(p,"N:application",13)) return 0; role++; }
        if (n>=3 && !memcmp(p,"ID:",3)) {
            if (n!=strlen("ID:" APP) || memcmp(p,"ID:" APP,n)) return 0;
            id++;
        }
        const char *value=p; size_t len=n;
        if (n>=3 && !memcmp(p,"PC:",3)) { pc++; value="PC:N"; len=4; }
        if (used+len+2>=size) return 0;
        if (used) dst[used++]='_'; memcpy(dst+used,value,len); used+=len;
        p=end?end+1:p+n;
    }
    if ((id!=1 && !(allow_missing_id && id==0)) || layer!=1 || role!=1 || pc>1) return 0;
    if (!id) { size_t n=strlen("_ID:" APP); if(used+n>=size) return 0; memcpy(dst+used,"_ID:" APP,n); used+=n; }
    if (!pc) { if(used+5>=size) return 0; memcpy(dst+used,"_PC:N",5); used+=5; }
    dst[used]=0; return 1;
}
static int own_cmdline(const unsigned char *buf, size_t size) {
    size_t pos=0; int count=0, want_app=0, found=0, first=1;
    while(pos<size){
        const unsigned char *end=memchr(buf+pos,0,size-pos);
        if(!end) return 0;
        size_t n=(size_t)(end-(buf+pos));
        if(first){
            if(!((n==strlen("/usr/bin/mesquite") && !memcmp(buf+pos,"/usr/bin/mesquite",n)) || (n==8 && !memcmp(buf+pos,"mesquite",8)))) return 0;
            first=0;
        } else if(want_app){
            if(n!=strlen(APP) || memcmp(buf+pos,APP,n)) return 0;
            found=1;want_app=0;
        } else if(n==2 && !memcmp(buf+pos,"-l",2)){count++;want_app=1;}
        pos+=n+1;
    }
    return !first && found && count==1 && !want_app;
}
#ifdef WINDOW_TOOL_UNIT_TEST
static int own_title(const char *s,char *d,size_t n){return title_for_process(s,d,n,0);}
#else
#include <fcntl.h>
#include <sys/ioctl.h>
#include <sys/stat.h>
#include <unistd.h>
#include <linux/fb.h>
typedef struct _XDisplay Display;
typedef unsigned long Window;
extern Display *XOpenDisplay(const char*);
extern int XCloseDisplay(Display*);
extern int XFetchName(Display*,Window,char**);
extern int XFree(void*);
extern int XStoreName(Display*,Window,const char*);
extern unsigned long XInternAtom(Display*,const char*,int);
extern int XChangeProperty(Display*,Window,unsigned long,unsigned long,int,int,const unsigned char*,int);
extern int XSync(Display*,int);
extern int XGetWindowProperty(Display*,Window,unsigned long,long,long,int,unsigned long,unsigned long*,int*,unsigned long*,unsigned long*,unsigned char**);
static int process_is_ours(unsigned long pid) {
    if(pid<2 || pid>2147483647UL) return 0;
    char path[64];snprintf(path,sizeof(path),"/proc/%lu/cmdline",pid);
    struct stat executable,vendor;snprintf(path,sizeof(path),"/proc/%lu/exe",pid);
    if(stat(path,&executable)||stat("/usr/bin/mesquite",&vendor)||executable.st_dev!=vendor.st_dev||executable.st_ino!=vendor.st_ino)return 0;
    snprintf(path,sizeof(path),"/proc/%lu/cmdline",pid);
    FILE *in=fopen(path,"rb");if(!in)return 0;
    unsigned char data[4096];size_t n=fread(data,1,sizeof(data),in);fclose(in);
    return n<sizeof(data) && own_cmdline(data,n);
}
static int window_has_pid(Display *d,Window id,unsigned long wanted) {
    unsigned long atom=XInternAtom(d,"_NET_WM_PID",1),type=0,count=0,remaining=0;
    int format=0;unsigned char *data=NULL;
    if(!atom)return 0;
    int code=XGetWindowProperty(d,id,atom,0,1,0,6,&type,&format,&count,&remaining,&data);
    int match=code==0 && type==6 && format==32 && count==1 && !remaining && data && *(unsigned long*)data==wanted;
    if(data)XFree(data);return match;
}
static int snapshot(const char *phase) {
    const char *path;
    if (!strcmp(phase,"before")) path="/mnt/us/extensions/papercal-dashboard/state/waf-probe/before.pgm";
    else if (!strcmp(phase,"after")) path="/mnt/us/extensions/papercal-dashboard/state/waf-probe/after.pgm";
    else return 64;
    int fd=open("/dev/fb0",O_RDONLY); if(fd<0) return 71;
    struct fb_var_screeninfo v; struct fb_fix_screeninfo f;
    if(ioctl(fd,FBIOGET_VSCREENINFO,&v)||ioctl(fd,FBIOGET_FSCREENINFO,&f)){close(fd);return 72;}
    if(v.bits_per_pixel!=8 || !v.xres || !v.yres || v.xres>4096 || v.yres>4096 || v.xoffset+v.xres>f.line_length){close(fd);return 73;}
    FILE *out=fopen(path,"wb"); if(!out){close(fd);return 74;}
    fprintf(out,"P5\n%u %u\n255\n",v.xres,v.yres);
    unsigned char *row=malloc(v.xres); if(!row){fclose(out);close(fd);return 75;}
    int code=0;
    for(unsigned int y=0;y<v.yres;y++){
        off_t offset=(off_t)(v.yoffset+y)*f.line_length+v.xoffset;
        if(lseek(fd,offset,SEEK_SET)<0 || read(fd,row,v.xres)!=(ssize_t)v.xres || fwrite(row,1,v.xres,out)!=v.xres){code=76;break;}
    }
    free(row);fclose(out);close(fd);
    printf("snapshot=%s width=%u height=%u bpp=%u stride=%u yoffset=%u rotate=%u result=%d\n",phase,v.xres,v.yres,v.bits_per_pixel,f.line_length,v.yoffset,v.rotate,code);
    return code;
}
int main(int argc,char **argv){
    if(argc!=4 || (strcmp(argv[1],"identify") && strcmp(argv[1],"title") && strcmp(argv[1],"before") && strcmp(argv[1],"after"))) return 64;
    char *end;unsigned long id=strtoul(argv[2],&end,0);if(!id||*end) return 64;
    unsigned long pid=strtoul(argv[3],&end,10);if(!pid||*end||!process_is_ours(pid)){fprintf(stderr,"process ownership check failed pid=%lu\n",pid);return 68;}
    Display *d=XOpenDisplay(":0.0");if(!d)return 65;
    char *name=NULL, next[MAX_TITLE];
    if(!XFetchName(d,id,&name)||!name){XCloseDisplay(d);return 66;}
    if(!window_has_pid(d,id,pid)){fprintf(stderr,"window PID missing or mismatched window=0x%lx expected=%lu\n",id,pid);XFree(name);XCloseDisplay(d);return 67;}
    if(!title_for_process(name,next,sizeof(next),1)){fprintf(stderr,"window title rejected: %s\n",name);XFree(name);XCloseDisplay(d);return 67;}
    if(!strcmp(argv[1],"identify")){printf("owned window=0x%lx pid=%lu title=%s\n",id,pid,name);XFree(name);XCloseDisplay(d);return 0;}
    if(strcmp(argv[1],"title")){XFree(name);XCloseDisplay(d);return snapshot(argv[1]);}
    printf("before=%s\n",name);
    if(strcmp(name,next)){
        XStoreName(d,id,next);
        unsigned long atom=XInternAtom(d,"_NET_WM_NAME",0),utf8=XInternAtom(d,"UTF8_STRING",0);
        XChangeProperty(d,id,atom,utf8,8,0,(const unsigned char*)next,(int)strlen(next));
        XSync(d,0);
    }
    printf("after=%s\n",next);XFree(name);XCloseDisplay(d);return 0;
}
#endif
