// One instance per request. No Wasm memory is shared across awaits.
export function session(module) {
  const wasm = new WebAssembly.Instance(module).exports;
  wasm.__wasm_call_ctors?.();
  function allocate(size) {
    const ptr = wasm.blood_alloc(size, 16) >>> 0;
    if (!ptr) throw new RangeError("Wasm allocation failed");
    return ptr;
  }
  function encode(text) {
    const bytes = new TextEncoder().encode(text);
    if (!bytes.length) return [0, 0];
    const ptr = allocate(bytes.length);
    new Uint8Array(wasm.memory.buffer, ptr, bytes.length).set(bytes);
    return [ptr, bytes.length];
  }
  return function call(name, ...inputs) {
    const args = inputs.flatMap(encode);
    let size = 256;
    for (let attempt = 0; attempt < 2; attempt++) {
      const ptr = allocate(size);
      const result = wasm[name](...args, ptr, size);
      const length = Number(result & 0xffffffffn);
      if (length <= size) {
        const bytes = new Uint8Array(wasm.memory.buffer, ptr, length);
        const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
        return { status: Number(result >> 32n), text };
      }
      size = length;
    }
    throw new RangeError("Inconsistent Wasm output length");
  };
}
