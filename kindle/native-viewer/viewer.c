#define _POSIX_C_SOURCE 200809L
#include <X11/Xlib.h>
#include <X11/Xatom.h>
#include <X11/Xutil.h>
#include <signal.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/select.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>
#define STBI_ONLY_PNG
#define STBI_NO_HDR
#define STBI_NO_LINEAR
#define STBI_MAX_DIMENSIONS 4096
#define STB_IMAGE_IMPLEMENTATION
#include "third_party/stb_image.h"

#define TITLE "L:A_N:application_ID:com.papercal.dashboard.viewer_PC:N_O:U"
typedef struct { unsigned char *gray; int width, height; } Frame;
static volatile sig_atomic_t running = 1;
static void stop(int sig) { (void)sig; running = 0; }
static long seconds(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec; }
static int read_frame(const char *path, Frame *out) {
    struct stat s; int w, h, channels;
    if (lstat(path, &s) || !S_ISREG(s.st_mode) || s.st_size < 57 || s.st_size > 5242880) return 0;
    if (!stbi_info(path, &w, &h, &channels) || w < 1 || h < 1 || w > 4096 || h > 4096 || (long)w*h > 4194304) return 0;
    unsigned char *rgba = stbi_load(path, &w, &h, &channels, 4);
    if (!rgba) return 0;
    unsigned char *gray = malloc((size_t)w*h);
    if (!gray) { stbi_image_free(rgba); return 0; }
    for (int i = 0; i < w*h; i++) {
        unsigned char *p = rgba + i*4;
        int luminance = (77*p[0] + 150*p[1] + 29*p[2]) >> 8;
        gray[i] = (unsigned char)((luminance*p[3] + 255*(255-p[3]) + 127)/255);
    }
    stbi_image_free(rgba);
    free(out->gray); out->gray = gray; out->width = w; out->height = h;
    return 1;
}
static unsigned long palette[16];
static int gray_at(const Frame *f, int x, int y, int width, int height) {
    int dw = width, dh = (int)((long)f->height*width/f->width);
    if (dh > height) { dh = height; dw = (int)((long)f->width*height/f->height); }
    if (dw < 1 || dh < 1) return 255;
    int left = (width-dw)/2, top = (height-dh)/2;
    if (x < left || x >= left+dw || y < top || y >= top+dh) return 255;
    return f->gray[(long)(y-top)*f->height/dh*f->width + (long)(x-left)*f->width/dw];
}
static XImage *make_image(Display *d, int screen, const Frame *f, int width, int height) {
    XImage *im = XCreateImage(d, DefaultVisual(d, screen), (unsigned)DefaultDepth(d, screen), ZPixmap, 0, NULL,
                             (unsigned)width, (unsigned)height, 32, 0);
    if (!im) return NULL;
    im->data = calloc((size_t)im->bytes_per_line, (size_t)height);
    if (!im->data) { XDestroyImage(im); return NULL; }
    for (int y = 0; y < height; y++) for (int x = 0; x < width; x++)
        XPutPixel(im, x, y, palette[(gray_at(f, x, y, width, height)*15+127)/255]);
    return im;
}
static int write_status(const char *path, const char *value) {
    char temporary[4096];
    if (!path || snprintf(temporary, sizeof(temporary), "%s.next", path) >= (int)sizeof(temporary)) return 0;
    int fd = open(temporary, O_WRONLY|O_CREAT|O_TRUNC|O_NOFOLLOW, 0600);
    if (fd < 0) return 0;
    size_t length = strlen(value); int okay = write(fd, value, length) == (ssize_t)length;
    if (close(fd)) okay = 0;
    if (okay && !rename(temporary, path)) return 1;
    unlink(temporary); return 0;
}
static int command(const char *value) { return write_status(getenv("PAPERDESK_COMMAND_FILE"), value); }
static void visibility(int visible) { (void)write_status(getenv("PAPERDESK_VISIBILITY_FILE"), visible ? "visible" : "hidden"); }
static int menu_height(int width) { return (int)((long)width*128/1072); }
static void draw(Display *d, Window window, GC gc, XImage *im, int menu, int screen, XImage *toolbar) {
    XPutImage(d, window, gc, im, 0, 0, 0, 0, (unsigned)im->width, (unsigned)im->height);
    if (menu) {
        if (toolbar) XPutImage(d, window, gc, toolbar, 0, 0, 0, 0, (unsigned)toolbar->width, (unsigned)toolbar->height);
        else {
            const char *labels[] = {"Weather", "Tasks", "Phone", "Refresh", "Browser", "Exit"};
            int h = menu_height(im->width);
            XSetForeground(d, gc, WhitePixel(d, screen)); XFillRectangle(d, window, gc, 0, 0, (unsigned)im->width, (unsigned)h);
            XSetForeground(d, gc, BlackPixel(d, screen));
            for (int i = 0; i < 6; i++) {
                int x = i*im->width/6;
                XDrawRectangle(d, window, gc, x, 0, (unsigned)(im->width/6-1), (unsigned)(h-1));
                XDrawString(d, window, gc, x+6, h/2, labels[i], (int)strlen(labels[i]));
            }
        }
    }
    XFlush(d);
}
static int verify_pixels(Display *d, Window window, const Frame *frame, int w, int h) {
    XSync(d, False);
    XImage *copy = XGetImage(d, window, 0, 0, (unsigned)w, (unsigned)h, AllPlanes, ZPixmap);
    if (!copy) return 0;
    int mismatch = 0, dark = 0;
    for (int y = 3; y < h; y += 17) for (int x = 3; x < w; x += 17) {
        int gray = gray_at(frame, x, y, w, h);
        if (gray < 128) dark++;
        if (XGetPixel(copy, x, y) != palette[(gray*15+127)/255]) mismatch++;
    }
    XDestroyImage(copy);
    printf("readback mismatches=%d dark_samples=%d\n", mismatch, dark); fflush(stdout);
    return mismatch == 0 && dark > 0;
}
int main(int argc, char **argv) {
    if (argc == 3 && !strcmp(argv[1], "--check")) {
        Frame test = {0};
        if (!read_frame(argv[2], &test)) return 69;
        printf("png-valid width=%d height=%d\n", test.width, test.height); free(test.gray); return 0;
    }
    if (argc < 2 || argc > 4) return 64;
    char *end = NULL;
    long requested = argc > 2 ? strtol(argv[2], &end, 10) : 0;
    if ((end && (!*argv[2] || *end)) || requested < 0 || requested > 3600 || (argc > 3 && strcmp(argv[3], "verify"))) return 64;
    int duration = (int)requested, verify = argc > 3;
    if (duration < 0 || duration > 3600) return 64;
    Frame frame = {0};
    if (!read_frame(argv[1], &frame)) { fprintf(stderr, "Initial PNG unavailable or invalid\n"); return 69; }
    Display *d = XOpenDisplay(NULL);
    if (!d) { free(frame.gray); return 65; }
    int screen = DefaultScreen(d), width = DisplayWidth(d, screen), height = DisplayHeight(d, screen);
    if (width < 96 || height < 96 || width > 4096 || height > 4096) { XCloseDisplay(d); free(frame.gray); return 66; }
    for (int i = 0; i < 16; i++) {
        XColor c = {0}; c.red = c.green = c.blue = (unsigned short)(i*65535/15); c.flags = DoRed|DoGreen|DoBlue;
        palette[i] = XAllocColor(d, DefaultColormap(d, screen), &c) ? c.pixel : (i < 8 ? BlackPixel(d, screen) : WhitePixel(d, screen));
    }
    Window window = XCreateSimpleWindow(d, RootWindow(d, screen), 0, 0, (unsigned)width, (unsigned)height, 0,
                                        BlackPixel(d, screen), WhitePixel(d, screen));
    // Kindle's window-manager policy must be present BEFORE the window is mapped.
    XStoreName(d, window, TITLE);
    Atom name = XInternAtom(d, "_NET_WM_NAME", False), utf8 = XInternAtom(d, "UTF8_STRING", False);
    XChangeProperty(d, window, name, utf8, 8, PropModeReplace, (const unsigned char *)TITLE, (int)strlen(TITLE));
    XClassHint identity = {"papercal-dashboard", "PapercalDashboard"}; XSetClassHint(d, window, &identity);
    Atom motif = XInternAtom(d, "_MOTIF_WM_HINTS", False);
    unsigned long undecorated[5] = {2, 0, 0, 0, 0};
    XChangeProperty(d, window, motif, motif, 32, PropModeReplace, (unsigned char *)undecorated, 5);
    unsigned long pid = (unsigned long)getpid();
    XChangeProperty(d, window, XInternAtom(d, "_NET_WM_PID", False), XA_CARDINAL, 32, PropModeReplace, (unsigned char *)&pid, 1);
    Atom close_message = XInternAtom(d, "WM_DELETE_WINDOW", False); XSetWMProtocols(d, window, &close_message, 1);
    XSelectInput(d, window, ExposureMask|StructureNotifyMask|ButtonPressMask|KeyPressMask|VisibilityChangeMask);
    GC gc = XCreateGC(d, window, 0, NULL);
    XImage *image = make_image(d, screen, &frame, width, height);
    if (!image) { XFreeGC(d, gc); XDestroyWindow(d, window); XCloseDisplay(d); free(frame.gray); return 70; }
    Frame menu_frame = {0}; XImage *toolbar = NULL;
    const char *menu_path = getenv("PAPERDESK_MENU_IMAGE");
    if (menu_path && read_frame(menu_path, &menu_frame)) toolbar = make_image(d, screen, &menu_frame, width, menu_height(width));
    signal(SIGTERM, stop); signal(SIGINT, stop); signal(SIGHUP, stop);
    visibility(0); XMapWindow(d, window); XFlush(d);
    printf("viewer-v3 mapped=0x%lx screen=%dx%d depth=%d title=%s\n", window, width, height, DefaultDepth(d, screen), TITLE); fflush(stdout);
    long began = seconds(), checked = began, menu_at = 0; int menu = 0, dirty = 1, paints = 0, reloads = 0, exit_code = 0;
    struct stat previous = {0}; (void)stat(argv[1], &previous);
    while (running && (!duration || seconds()-began < duration)) {
        while (XPending(d)) {
            XEvent event; XNextEvent(d, &event);
            if (event.type == Expose && !event.xexpose.count) dirty = 1;
            else if (event.type == VisibilityNotify) {
                int visible = event.xvisibility.state != VisibilityFullyObscured;
                visibility(visible); if (visible) dirty = 1;
            }
            else if (event.type == ConfigureNotify) {
                int w = event.xconfigure.width, h = event.xconfigure.height;
                printf("window-geometry=%dx%d%+d%+d\n", w, h, event.xconfigure.x, event.xconfigure.y); fflush(stdout);
                if ((w != width || h != height) && w >= 96 && h >= 96 && w <= 4096 && h <= 4096) {
                    XImage *next = make_image(d, screen, &frame, w, h);
                    if (next) { XDestroyImage(image); image = next; width = w; height = h; dirty = 1;
                        if (toolbar) { XDestroyImage(toolbar); toolbar = NULL; }
                        if (menu_frame.gray) toolbar = make_image(d, screen, &menu_frame, width, menu_height(width));
                    }
                }
            } else if (event.type == ButtonPress) {
                if (menu && event.xbutton.x >= 0 && event.xbutton.x < width && event.xbutton.y >= 0 && event.xbutton.y < menu_height(width)) {
                    int action = ((event.xbutton.x+1)*6-1)/width;
                    if (action == 5) running = 0;
                    else if (action == 4) { exit_code = 42; running = 0; }
                    else { const char *commands[] = {"weather", "work", "current", "refresh"};
                        if (!command(commands[action])) fprintf(stderr, "Menu command unavailable\n");
                    }
                    menu = 0; dirty = 1;
                } else { menu = !menu; menu_at = seconds(); dirty = 1; }
            } else if (event.type == KeyPress && XLookupKeysym(&event.xkey, 0) == 0xff1b) running = 0;
            else if (event.type == ClientMessage && (Atom)event.xclient.data.l[0] == close_message) running = 0;
            else if (event.type == DestroyNotify) running = 0;
        }
        if (menu && seconds()-menu_at >= 10) { menu = 0; dirty = 1; }
        if (seconds() != checked) {
            checked = seconds(); struct stat current;
            if (!stat(argv[1], &current) && (current.st_ino != previous.st_ino || current.st_mtime != previous.st_mtime || current.st_size != previous.st_size)) {
                previous = current;
                Frame next = {0};
                if (read_frame(argv[1], &next)) {
                    XImage *replacement = make_image(d, screen, &next, width, height);
                    if (replacement) { free(frame.gray); frame = next; XDestroyImage(image); image = replacement; dirty = 1; reloads++; }
                    else free(next.gray);
                } else { fprintf(stderr, "Invalid replacement PNG; keeping visible frame\n"); }
            }
        }
        if (dirty) { draw(d, window, gc, image, menu, screen, toolbar); paints++; dirty = 0; }
        struct timeval timeout = {1, 0}; fd_set fds; FD_ZERO(&fds); FD_SET(ConnectionNumber(d), &fds);
        (void)select(ConnectionNumber(d)+1, &fds, NULL, NULL, &timeout);
    }
    visibility(0);
    int okay = !verify || verify_pixels(d, window, &frame, width, height);
    printf("viewer-exit paints=%d reloads=%d geometry=%dx%d verify=%d\n", paints, reloads, width, height, okay); fflush(stdout);
    if (toolbar) XDestroyImage(toolbar);
    free(menu_frame.gray);
    XDestroyImage(image); XFreeGC(d, gc); XDestroyWindow(d, window); XCloseDisplay(d); free(frame.gray);
    return okay ? exit_code : 71;
}
