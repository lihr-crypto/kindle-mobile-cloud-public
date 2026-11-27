/* glibc 2.20 dynamic-link.h merges DT_REL and DT_JMPREL when BIND_NOW.
 * Keep relocation tables adjacent; LLD otherwise puts .ARM.exidx in the gap,
 * which the old loader interprets as relocations before main() is reached. */
SECTIONS { .ARM.exidx : { *(.ARM.exidx*) } } INSERT AFTER .rel.plt;
