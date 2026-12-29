import catalog from "./catalog.wasm";

// Each request owns its instance and scratch memory, including across await.
export default {
  async fetch(request, env) {
    const wasm = new WebAssembly.Instance(catalog).exports;
    wasm.__wasm_call_ctors?.();
    const encode = (text) => {
      const bytes = new TextEncoder().encode(text);
      if (!bytes.length) return [0, 0];
      const ptr = allocate(bytes.length);
      new Uint8Array(wasm.memory.buffer, ptr, bytes.length).set(bytes);
      return [ptr, bytes.length];
    };
    function allocate(size) {
      const ptr = wasm.blood_alloc(size, 16) >>> 0;
      if (!ptr) throw new RangeError("Wasm allocation failed");
      return ptr;
    }
    // Both exports are pure; retry once for a larger output buffer.
    function call(fn, ...args) {
      let size = 256;
      for (let attempt = 0; attempt < 2; attempt++) {
        const ptr = allocate(size);
        const result = fn(...args, ptr, size);
        const length = Number(result & 0xffffffffn);
        if (length <= size) {
          const bytes = new Uint8Array(wasm.memory.buffer, ptr, length);
          const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
          return { status: Number(result >> 32n), text };
        }
        size = length;
      }
      throw new RangeError("Inconsistent Wasm output length");
    }

    let reply = call(wasm.catalog_start, ...encode(request.method), ...encode(new URL(request.url).pathname));
    if (reply.status === 0) {
      const { binding, key } = JSON.parse(reply.text);
      const kv = env[binding];
      // Transport tags: text, null, missing binding, rejected read.
      let kind = 2, value = "";
      if (kv) {
        try {
          const text = await kv.get(key);
          kind = text === null ? 1 : 0;
          value = text ?? "";
        } catch {
          kind = 3;
        }
      }
      reply = call(wasm.catalog_finish, kind, ...encode(value));
    }
    return new Response(reply.text, { status: reply.status });
  },
};
