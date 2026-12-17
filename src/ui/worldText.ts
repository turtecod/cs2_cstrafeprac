// point_worldtext stores its message in a 512-byte, NUL-terminated field.
export const WORLD_TEXT_BYTES = 511;

export function worldTextByteLength(text: string): number {
  let bytes = 0;
  for (const character of text) {
    const point = character.codePointAt(0) ?? 0;
    if (point <= 0x7f) bytes++;
    else if (point <= 0x7ff) bytes += 2;
    else if (point <= 0xffff) bytes += 3;
    else bytes += 4;
  }
  return bytes;
}
