// Convert the typed Blood operation to the matching Workers overload.
const formats = { Text: "text", Json: "json", Buffer: "arrayBuffer", Stream: "stream" };

function input(value) {
  if (value.Text) return value.Text.text;
  if (value.Buffer) return Uint8Array.from(value.Buffer.bytes).buffer;
  if (value.View) {
    const { bytes, offset, length } = value.View;
    return new Uint8Array(Uint8Array.from(bytes).buffer, offset, length);
  }
  return new Response(Uint8Array.from(value.Stream.bytes)).body;
}

async function data(value, type) {
  if (value === null) return "Null";
  if (value instanceof ArrayBuffer) return { Buffer: { bytes: [...new Uint8Array(value)] } };
  if (value instanceof ReadableStream) {
    const bytes = await new Response(value).arrayBuffer();
    return { Stream: { bytes: [...new Uint8Array(bytes)] } };
  }
  return type === "json" ? { Json: { value } } : { Text: { text: value } };
}

async function read(kv, spec) {
  const { key, keys, read, metadata } = spec;
  const type = formats[read.Type?.kind ?? read.Options?.kind];
  const args = [keys ?? key];
  if (read.Type) args.push(type);
  if (read.Options) {
    const options = {};
    if (type) options.type = type;
    if (read.Options.cache_ttl != null) options.cacheTtl = read.Options.cache_ttl;
    args.push(options);
  }
  const raw = metadata ? await kv.getWithMetadata(...args) : await kv.get(...args);
  async function entry(key, item) {
    const wrapped = metadata && item !== null && typeof item === "object" && "value" in item;
    return {
      key, wrapped,
      data: await data(wrapped ? item.value : item, type),
      metadata: wrapped ? item.metadata : null,
      has_cache_status: wrapped && "cacheStatus" in item,
      cache_status: wrapped ? item.cacheStatus ?? null : null,
    };
  }
  if (!keys) return { Single: { entry: await entry(key, raw) } };
  const entries = [];
  for (const [name, item] of raw) entries.push(await entry(name, item));
  return { Many: { entries } };
}

export async function executeKv(env, { binding, operation }) {
  const kv = env[binding.name];
  if (!kv) return "Unbound";
  try {
    if (operation.Get || operation.Many) return await read(kv, operation.Get ?? operation.Many);
    if (operation.List) {
      const options = Object.fromEntries(Object.entries(operation.List).filter(([, v]) => v != null));
      const page = Object.keys(options).length ? await kv.list(options) : await kv.list();
      return { Page: { page: {
        keys: page.keys, list_complete: page.list_complete, cursor: page.cursor ?? null,
        cache_status: page.cacheStatus, has_cache_status: "cacheStatus" in page,
      } } };
    }
    if (operation.Delete) {
      await kv.delete(operation.Delete.key);
    } else {
      const { key, value, expiry, metadata } = operation.Put;
      const options = {};
      if (expiry.At) options.expiration = expiry.At.seconds;
      if (expiry.After) options.expirationTtl = expiry.After.seconds;
      if (metadata != null) options.metadata = metadata;
      if (Object.keys(options).length) await kv.put(key, input(value), options);
      else await kv.put(key, input(value));
    }
    return "Done";
  } catch (error) {
    return { Rejected: { name: error.name, message: String(error.message) } };
  }
}
