/* Link-time declarations only. Never installed or used at runtime. */
void *XOpenDisplay(const char *s){return 0;} int XCloseDisplay(void *d){return 0;}
int XFetchName(void *d,unsigned long w,char **s){return 0;} int XFree(void *p){return 0;}
int XStoreName(void *d,unsigned long w,const char *s){return 0;}
unsigned long XInternAtom(void *d,const char *s,int a){return 0;}
int XChangeProperty(void *d,unsigned long w,unsigned long p,unsigned long t,int f,int m,const unsigned char *a,int n){return 0;}
int XSync(void *d,int a){return 0;}

int XGetWindowProperty(void *d,unsigned long w,unsigned long p,long o,long l,int del,unsigned long req,unsigned long *t,int *f,unsigned long *n,unsigned long *r,unsigned char **b){return 1;}
