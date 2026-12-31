// stdin 和 HTTP 可以在任意 UTF-8 字节处拆包，按原始字节限额，收齐再解码。
export async function readJsonInput(stream: AsyncIterable<Uint8Array>, limit = 2_500_000, overflow = '请求超过 2.5 MB，请分批导入。'): Promise<unknown> {
  const parts: Uint8Array[] = [];
  let bytes = 0;
  for await (const chunk of stream) {
    bytes += chunk.byteLength;
    if (bytes > limit) throw new Error(overflow);
    parts.push(chunk);
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts)));
}
