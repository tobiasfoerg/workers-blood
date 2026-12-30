import module from "./worker.wasm";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
// A binding name is opaque; a leading U+FEFF is part of the name.
const exactDecoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const levels = ["log", "debug", "info", "warn", "error"];
const tracing = TRACING_ENABLED;
const invocations = new Map();
let nextInvocation = 1n;

// Only synchronous Wasm calls enter this map. There is no current span
// across an await; background tasks and pulls carry their own parent.
function currentTrace() {
  return invocations.size === 1 ? invocations.values().next().value.trace : undefined;
}

// Scoped Blood spans cannot suspend. Retain only their names and timing
// until end_span (or the current turn traps), never their fields.
function logRecord(level, record) {
  const trace = currentTrace();
  if (trace && record.kind === "span_start") {
    trace.open ??= new Map();
    trace.open.set(record.span_id, {
      start: Date.now(), level, name: record.name, trace_id: record.trace_id,
      span_id: record.span_id, parent_id: record.parent_id,
    });
  } else if (record.kind === "span_end") {
    const span = trace?.open?.get(record.span_id);
    if (span) {
      trace.open.delete(record.span_id);
      level = span.level;
      record.level = level === 0 ? "trace" : levels[level];
      record.name = span.name;
      record.duration_ms = Date.now() - span.start;
    }
  }
  console[levels[level]](record);
}

function openTrace(parent, name, native, manual = false) {
  if (!tracing) return;
  const tree = parent?.tree ?? { id: crypto.getRandomValues(new BigUint64Array(1))[0] || 1n, next: 1n };
  const id = tree.next++;
  const record = {
    name, level: "info", trace_id: tree.id.toString(16).padStart(32, "0"),
    span_id: id.toString(16).padStart(16, "0"),
    parent_id: parent?.id.toString(16).padStart(16, "0") ?? null,
  };
  const start = Date.now();
  native?.setAttribute("blood.trace_id", record.trace_id);
  console.info({ kind: "span_start", ...record });
  let closed = false;
  return { tree, id, end(status) {
    if (closed) return;
    closed = true;
    if (manual) {
      native?.setAttribute("blood.outcome", status);
      native?.end();
    }
    console.info({ kind: "span_end", ...record, status, duration_ms: Date.now() - start });
  } };
}

// Only callback-scoped work can establish an active platform parent. The
// runtime already instruments fetch/cache operations. Portable child spans
// keep their explicit parents in the structured log instead of being flattened.
function withNative(api, name, call) {
  return typeof api?.enterSpan === "function" ? api.enterSpan(name, call) : call();
}

// A Wasm trap can interrupt allocator/stack bookkeeping. Keep every pending
// callback tied to its original instance; only new requests may start afresh.
function createRuntime() {
let retired = false;
const wasm = new WebAssembly.Instance(module, {
  env: {
    blood_trace_id() { return currentTrace()?.tree.id ?? 0n; },
    blood_parent_id() { return currentTrace()?.id ?? 0n; },
    blood_span_id() {
      const span = currentTrace();
      return span ? span.tree.next++ : 0n;
    },
    blood_trace_record(level, ptr, length) {
      const bytes = new Uint8Array(wasm.memory.buffer, ptr >>> 0, length >>> 0);
      logRecord(level, JSON.parse(decoder.decode(bytes)));
    },
    blood_console_write(level, ptr, length) {
      const message = new Uint8Array(wasm.memory.buffer, ptr >>> 0, length >>> 0);
      console[levels[level]](decoder.decode(message));
    },
    blood_pass_through(id) {
      const scope = invocations.get(id);
      scope.ctx.passThroughOnException();
      scope.passthrough = true;
    },
    blood_now_ms() {
      return BigInt(Date.now());
    },
    blood_request_id() {
      return invocations.values().next().value.requestId ?? 0n;
    },
    blood_retain_controller(id) {
      invocations.values().next().value.controllers.push(id);
    },
    blood_watch_request(id) {
      const scope = invocations.values().next().value;
      if (scope.requestId || !id) throw new TypeError("Invalid request signal registration");
      scope.requestId = id;
      scope.disconnect = () => {
        if (!retired) inScope(scope.id, scope, () => wasm.worker_abort_request(id));
      };
      scope.signal?.addEventListener("abort", scope.disconnect, { once: true });
    },
    blood_abort_schedule(milliseconds, id) {
      const scope = invocations.size === 1 && invocations.values().next().value;
      if (!scope?.timers) throw new TypeError("Abort timer outside a Fetch turn");
      const timer = { controller: new AbortController(), id };
      scope.timers.set(BigInt.asUintN(64, id).toString(), timer);
      // Avoid narrowing a long timeout to a signed 32-bit delay.
      function arm(remaining) {
        const delay = remaining > 2147483647n ? 2147483647n : remaining;
        timer.handle = setTimeout(() => {
          if (!scope.timers) return;
          if (remaining > delay) return arm(remaining - delay);
          if (!retired) inScope(scope.id, scope, () => wasm.worker_abort_timer(id));
          timer.controller.abort(new DOMException("Operation timed out", "TimeoutError"));
        }, Number(delay));
      }
      arm(BigInt.asUintN(64, milliseconds));
    },
    // Read exactly one explicitly requested data field. Never inspect a
    // binding's methods or serialize the invocation environment.
    blood_env_read(id, ptr, length, kind, out, capacity) {
      const scope = invocations.get(id);
      if (kind < 0 || kind > 2) return -2;
      if (!length) return -1;
      if ((length >>> 0) > 256) return -3;
      if (!scope?.env) return -4;
      try {
        const name = exactDecoder.decode(new Uint8Array(wasm.memory.buffer, ptr >>> 0, length));
        if (!Object.hasOwn(scope.env, name)) return -1;
        const value = scope.env[name];
        let text;
        if (kind === 1) {
          if (!value || typeof value !== "object") return -2;
          const proto = Object.getPrototypeOf(value);
          if (!Array.isArray(value) && proto !== Object.prototype && proto !== null) return -2;
          try {
            text = JSON.stringify(value);
            if (text === undefined) return -5;
          } catch {
            return -5;
          }
        } else {
          if (typeof value !== "string") return -2;
          text = value;
        }
        if (text.length > 65536) return -3;
        const bytes = encoder.encode(text);
        const size = bytes.length;
        if (size <= 65536 && size <= (capacity >>> 0)) {
          new Uint8Array(wasm.memory.buffer, out >>> 0, size).set(bytes);
        }
        if (kind === 2) bytes.fill(0);
        return size > 65536 ? -3 : size;
      } catch {
        return -4;
      }
    },
    blood_wait_until(id, ptr, length, delay) {
      const current = invocations.get(id);
      if (!wasm.worker_wait_until) return 1;
      if (current.tasks >= 16 || (length >>> 0) > 65536 || (delay >>> 0) > 30000) return 2;
      const payload = new Uint8Array(wasm.memory.buffer, ptr >>> 0, length >>> 0).slice();
      const { trace } = current;
      current.ctx.waitUntil(withNative(tracing && current.ctx.tracing, "blood.wait_until",
        native => runBackground(payload, delay, trace, native)));
      current.tasks++;
      return 0;
    },
  },
}).exports;
wasm.__wasm_call_ctors?.();
wasm.worker_start();

function allocate(size) {
  if (retired) throw new Error("Worker instance retired");
  const ptr = wasm.blood_alloc(size, 16) >>> 0;
  if (!ptr) throw new Error("Blood allocation failed");
  return ptr;
}

const empty = new Uint8Array();

// Only owned JSON crosses the timer boundary. Re-enter Wasm on a fresh stack.
async function runBackground(payload, delay, parent, native) {
  const trace = openTrace(parent, "worker.wait_until", native);
  try {
    await scheduler.wait(delay);
    const ptr = allocate(payload.length);
    try {
      new Uint8Array(wasm.memory.buffer, ptr, payload.length).set(payload);
      const ok = inScope(0n, { trace }, () => wasm.worker_wait_until(ptr, payload.length));
      if (!ok) throw new Error("Invalid background payload");
    } finally {
      wasm.blood_free(ptr, payload.length);
    }
    trace?.end("ok");
  } catch (error) {
    trace?.end("error");
    throw error;
  }
}

function contextJSON(value) {
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    // Non-JSON props must not break handlers that never inspect them.
    return "";
  }
}

// No Wasm views, allocations or reply handles survive this synchronous call.
// The second output is ResponseInit on fetch and the next owned state on pull.
function exchange(first, second, cf, invoke, metadata = empty, head = empty) {
  const size = 12 + first.length + second.length + cf.length + metadata.length + head.length;
  const input = allocate(size);
  let handle = 0n, length, extra, flags;
  try {
    const a = input + 12, b = a + first.length, c = b + second.length;
    const bytes = new Uint8Array(wasm.memory.buffer);
    bytes.set(first, a);
    bytes.set(second, b);
    bytes.set(cf, c);
    bytes.set(metadata, c + cf.length);
    const d = c + cf.length;
    bytes.set(head, d + metadata.length);
    handle = invoke(a, b, c, input, d, d + metadata.length);
    if (!handle) return null;
    const sizes = new DataView(wasm.memory.buffer, input, 12);
    length = sizes.getUint32(0, true);
    extra = sizes.getUint32(4, true);
    flags = sizes.getUint32(8, true);
  } finally {
    wasm.blood_free(input, size);
  }
  try {
    // Only typed Fetch and resume calls pass invocation metadata. Check
    // terminal replies before allocating the second Wasm buffer.
    if ((wasm.worker_resume || wasm.worker_body) && metadata.length && flags === 0 &&
        (length > bodyLimit || extra > metadataLimit)) {
      return { flags: 0, body: encoder.encode("Response exceeds SDK limits"), extra: encoder.encode('{"status":500}') };
    }
    const capacity = Math.max(1, length + extra);
    const output = allocate(capacity);
    try {
      const present = wasm.worker_read(handle, output, length, output + length, extra);
      const bytes = new Uint8Array(wasm.memory.buffer, output, capacity);
      return { body: present ? bytes.slice(0, length) : null, extra: bytes.slice(length, length + extra), flags };
    } finally {
      wasm.blood_free(output, capacity);
    }
  } finally {
    wasm.worker_drop(handle);
  }
}

// A fetch can return only one branch. Do not await sibling cancellation:
// tee's cancellation promise may wait for the surviving reader to finish.
function selectBranch(stream) {
  const [selected, unused] = stream.tee();
  unused.cancel().catch(() => {});
  return selected;
}

// Cancelling the original socket-backed body can reset a reusable HTTP/1
// connection before the response is delivered. Discard one chunk at a time
// outside the response path. No Wasm state is retained by this task.
async function drain(body) {
  return drainReader(body.getReader());
}

async function drainReader(reader) {
  try {
    while (!(await reader.read()).done) {}
  } catch {
    // Discard is best effort. workerd may close the upload immediately
    // after an early reply, even before the disconnect signal fires.
  } finally {
    reader.releaseLock();
  }
}

function liveBody(request, flags, state, trace, responseScope, source = request.body, uploadScope, pressure = null, onFinish) {
  const signal = request.signal;
  const text = flags & 2 ? new TextDecoder() : null;
  const decoded = flags & 16 ? new TextDecoder() : null;
  const callback = flags & 8;
  let input = flags & 32 ? new Response(state).body : flags & 1 ? source : null;
  if (input && flags & 4) input = selectBranch(input);
  const reader = input?.getReader();
  let closed = false, controller, pending = empty, firstRead, eof = false, terminal = false;

  function step(chunk, done, cancelled) {
    if (!callback) return chunk;
    if (done) terminal = true;
    let result;
    try {
      result = inScope(0n, { trace }, () => exchange(state, chunk, empty, (a, b, _, out) =>
        wasm.worker_pull(a, state.length, b, chunk.length, done, cancelled, out, out + 4)));
      if (!result) throw new TypeError("Blood stream pull failed");
    } catch (error) {
      terminal = true;
      throw error;
    }
    state = result.extra;
    return result.body;
  }

  async function finish(cancelled, reason, status = cancelled ? "cancelled" : "ok") {
    if (closed) return;
    closed = true;
    signal?.removeEventListener("abort", abort);
    pending = empty;
    firstRead = undefined;
    try {
      try {
        if (cancelled && !terminal) step(empty, true, true);
      } finally {
        if (reader) {
          if (!eof && uploadScope?.discarding && !signal?.aborted) {
            // A terminal reply is not an explicit cancel. Finish discarding
            // the socket upload outside the response path.
            await drainReader(reader);
          } else {
            try {
              if (!eof) await reader.cancel(reason);
            } finally {
              reader.releaseLock();
            }
          }
        }
      }
    } catch (error) {
      status = "error";
      throw error;
    } finally {
      state = empty;
      if (pressure?.input) pressure.input.done = true;
      onFinish?.();
      trace?.end(status);
      if (responseScope) releaseSources(responseScope);
    }
  }

  function abort() {
    controller.error(signal.reason);
    finish(true, signal.reason).catch(() => {});
  }

  const stream = new ReadableStream({
    type: "bytes",
    start(target) {
      controller = target;
      if (signal?.aborted) abort();
      else {
        signal?.addEventListener("abort", abort, { once: true });
        // Disturb the transferred input before returning from fetch. Otherwise
        // Wrangler's unused-body middleware tries to take a second reader.
        if (responseScope) firstRead = reader?.read();
        firstRead?.catch((error) => {
          if (!closed) {
            target.error(error);
            finish(true, error, "error").catch(() => {});
          }
        });
      }
    },
    async pull(target) {
      try {
        while (!closed) {
          if (reader && !eof && !pending.length) {
            if (pressure?.input && pressureBlocked(pressure.input)) throw pressureLimitError();
            const next = await (firstRead ?? reader.read());
            firstRead = undefined;
            if (closed) return;
            eof = next.done;
            pending = next.value ?? empty;
            if (pressure?.input) {
              if (eof) pressure.input.done = true;
              else chargePressure(pressure.input, pending.length);
            }
          }
          let chunk = pending.subarray(0, 65536);
          pending = pending.length === chunk.length ? empty : pending.subarray(chunk.length);
          if (text) chunk = encoder.encode(text.decode(chunk, { stream: !eof }));
          // A truncated UTF-8 suffix flushes a replacement character. Deliver
          // that as data before the transform's separate, empty EOF call.
          const done = eof && !chunk.length;
          if (reader && !eof && !chunk.length) continue;
          let output = step(chunk, done, false);
          const end = done || output === null;
          if (!reader && !end && !output.length) throw new TypeError("Blood pull must produce bytes or close");
          if (decoded) output = encoder.encode(decoded.decode(output ?? empty, { stream: !end }));
          const emitted = output?.length;
          // A byte controller transfers the entire backing buffer. Keep any
          // unread suffix of the host chunk attached for the next pull.
          if (emitted) target.enqueue(pending.length ? output.slice() : output);
          if (end) {
            target.close();
            target.byobRequest?.respond(0);
            await finish(false);
          }
          if (emitted) return;
        }
      } catch (error) {
        if (!closed) {
          target.error(error);
          await finish(true, error, "error").catch(() => {});
        }
      }
    },
    cancel(reason) {
      // HEAD deliberately releases the producer without sending a body.
      return finish(true, reason, request.method === "HEAD" ? "skipped" : "cancelled");
    },
  }, { highWaterMark: 0 });
  return !reader && flags & 4 ? selectBranch(stream) : stream;
}

// The selector sees metadata only. Release its input before waiting for a
// buffered upload; the user handler is entered exactly once, after selection.
function wantsStream(head, cf, invocation) {
  if (!wasm.worker_stream) return STREAMING;
  const size = head.length + cf.length;
  const ptr = allocate(size);
  try {
    const bytes = new Uint8Array(wasm.memory.buffer);
    bytes.set(head, ptr);
    bytes.set(cf, ptr + head.length);
    const result = wasm.worker_stream(ptr, head.length, ptr + head.length, cf.length, invocation);
    if (result < 0) throw new TypeError("Invalid request metadata");
    return result === 1;
  } finally {
    wasm.blood_free(ptr, size);
  }
}

// A host wait retains owned bytes only. No Wasm views, reply handles or
// suspended frames survive across turns.
const bodyLimit = 4 * 1024 * 1024;
const metadataLimit = 128 * 1024;
const stepFlag = { cache: 32, fetch: 64, store: 96, kv: 128, stream: 160, r2: 192, d1: 224 };

function isStep(flags) {
  return flags >= stepFlag.cache && flags < 256;
}

function takeSource(scope, request, mode) {
  const id = mode >>> 8;
  if (id) {
    const body = scope.downloads.get(id);
    if (!body || body.locked) throw new TypeError("Unavailable object stream");
    scope.downloads.delete(id);
    return body;
  }
  if (!scope.pendingBody || request.body.locked) throw new TypeError("Unavailable request stream");
  scope.pendingBody = false;
  return request.body;
}

function discardDownloads(scope, keep = 0) {
  for (const [id, body] of scope.downloads) {
    if (id === keep) continue;
    scope.downloads.delete(id);
    scope.ctx.waitUntil(body.cancel().catch(() => {}));
  }
}

function fixedBody(scope, stream, length, signal) {
  if (length == null) return stream;
  if (!Number.isSafeInteger(length) || length < 0) throw new RangeError("Invalid stream length");
  const { readable, writable } = new FixedLengthStream(length);
  // The consumer observes short/long writes via the readable. Cancelling it
  // cancels the source via pipeTo, including when a binding rejects early.
  scope.ctx.waitUntil(stream.pipeTo(writable, { signal }).catch(() => {}));
  return readable;
}

function uploadBody(scope, request, mode, state, length, requireLength = false, signal = request.signal) {
  if (!mode) return state;
  if (mode === 16 || (mode & 8 && !HAS_PULL)) throw new TypeError("Unavailable stream");
  if (length != null && !Number.isSafeInteger(length)) throw new RangeError("Invalid stream length");
  const native = (mode & 255) === 1;
  if (requireLength && length == null && (!native || (mode === 1 && !request.headers.has("content-length")))) {
    throw new TypeError("Expected a known-length upload");
  }
  const input = mode & 1 ? takeSource(scope, request, mode) : null;
  if (native && length == null) return input;
  const stop = new AbortController();
  const abort = () => stop.abort(signal.reason);
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });
  scope.stopUpload = () => {
    signal?.removeEventListener("abort", abort);
    stop.abort();
  };
  const body = native ? input : liveBody({ signal: stop.signal, method: request.method }, mode, state,
    openTrace(scope.trace, "worker.upload"), undefined, input);
  return fixedBody(scope, body, length, stop.signal);
}

function finishUpload(scope, request, body) {
  // Only one operation runs per invocation at a time. A host binding can
  // reject while holding the readable lock, so also stop the producer.
  scope.stopUpload?.();
  scope.stopUpload = undefined;
  if (!body || body.locked || typeof body.cancel !== "function") return;
  if (body === request.body) scope.ctx.waitUntil(drain(body));
  else scope.ctx.waitUntil(body.cancel().catch(() => {}));
}

function registerSource(scope, body) {
  if (scope.nextSource > 0xffffff) throw new RangeError("Stream ID exhausted");
  const id = scope.nextSource++;
  scope.downloads.set(id, body);
  return id;
}
const cacheCode = {
  miss: 0, hit: 1, put: 2, absent: 3, deleted: 4, used: 5, stream: 6,
  limit: 7, invalid: 8, host: 9, aborted: 10, timeout: 11,
};

async function boundedBody(body) {
  if (!body) return empty;
  const reader = body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > bodyLimit) {
        await reader.cancel();
        return null;
      }
      if (value.byteLength) chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function hostResponse(response, scope, live, body = response.body) {
  const source = live && body ? registerSource(scope, body) : 0;
  const bytes = source ? empty : await boundedBody(response.body);
  if (!bytes) return { code: cacheCode.limit };
  const info = encoder.encode(JSON.stringify({
    source, status: response.status, status_text: response.statusText, url: response.url,
    redirected: response.redirected === true, type_: response.type ?? "default",
    headers: [...response.headers], present: response.body !== null, cf: response.cf ?? null,
  }));
  return wasm.worker_resume && info.length > metadataLimit ? { code: cacheCode.limit } : { code: cacheCode.hit, bytes, info };
}

async function cacheOperation(op, body, scope, request) {
  if (op.kind === "used") return { code: cacheCode.used };
  if (op.kind === "stream") return { code: cacheCode.stream };
  if (op.kind === "limit") return { code: cacheCode.limit };
  let input;
  try {
    const cache = op.name == null ? caches.default : await caches.open(op.name);
    const headers = new Headers(op.headers);
    // Namespace selection belongs exclusively to CacheStorage.
    headers.delete("cf-cache-namespace");
    const key = new Request(op.url, { method: op.method, headers, cf: op.cf ?? undefined });
    const options = { ignoreMethod: op.ignore_method };
    switch (op.kind) {
      case "match": {
        const hit = await cache.match(key, options);
        return hit ? await hostResponse(hit, scope, op.stream_response) : { code: cacheCode.miss };
      }
      case "put":
        input = uploadBody(scope, request, op.mode, body, op.response.exact_length);
        await cache.put(key, new Response(input, op.response));
        return { code: cacheCode.put };
      case "delete":
        return { code: await cache.delete(key, options) ? cacheCode.deleted : cacheCode.absent };
      default:
        throw new TypeError("Invalid cache operation");
    }
  } catch (error) {
    return {
      code: error instanceof TypeError || error instanceof RangeError ? cacheCode.invalid : cacheCode.host,
      info: encoder.encode("Cache operation failed"),
    };
  } finally {
    finishUpload(scope, request, input);
  }
}

async function outbound(op, body, scope, original) {
  const incoming = original.signal;
  if (op.kind === "unsupportedCf" || op.cache === "invalid") {
    return { code: cacheCode.invalid, info: encoder.encode(op.kind === "unsupportedCf"
      ? "Unsupported outgoing cf options" : "Unsupported request cache mode") };
  }
  if (op.kind === "timeout") return { code: cacheCode.timeout };
  const signal = op.follows_request ? incoming : undefined;
  if (op.kind === "aborted" || signal?.aborted) return { code: cacheCode.aborted };
  if (op.kind === "used") return { code: cacheCode.used };
  if (op.kind === "stream") return { code: cacheCode.stream };
  if (op.kind === "limit") return { code: cacheCode.limit };
  const controller = new AbortController();
  const abort = () => controller.abort(signal.reason);
  signal?.addEventListener("abort", abort, { once: true });
  const timers = [];
  let expired = false;
  const expire = () => {
    if (controller.signal.aborted) return;
    expired = true;
    controller.abort(new DOMException("Operation timed out", "TimeoutError"));
  };
  let sending = false, input, transferred = false;
  function detach() {
    for (const source of timers) source.removeEventListener("abort", expire);
    signal?.removeEventListener("abort", abort);
    scope.transfers.delete(detach);
    if (scope.handedOff && !scope.transfers.size && scope.timers) {
      for (const timer of scope.timers.values()) clearTimeout(timer.handle);
    }
  }
  try {
    for (const id of op.timer_ids) {
      const timer = scope.timers.get(id);
      if (!timer) return { code: cacheCode.invalid };
      const source = timer.controller.signal;
      if (source.aborted) return { code: cacheCode.timeout };
      source.addEventListener("abort", expire, { once: true });
      timers.push(source);
    }
    const url = new URL(op.url);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      throw new TypeError("Expected an HTTP(S) URL without credentials");
    }
    const headers = new Headers(op.headers);
    for (const name of ["host", "content-length", "connection", "transfer-encoding", "upgrade", "proxy-authorization"]) {
      headers.delete(name);
    }
    // Error mode is enforced here even on compatibility dates where the
    // native Request constructor supports only manual and follow.
    input = uploadBody(scope, original, op.mode, body, op.exact_length, false, controller.signal);
    const request = new Request(url.href, {
      method: op.method, headers, body: input, redirect: op.redirect === "follow" ? "follow" : "manual",
      cache: op.cache || undefined, signal: controller.signal, duplex: op.mode ? "half" : undefined,
    });
    sending = true;
    const response = await fetch(request);
    if (op.redirect === "error" && [301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      throw new TypeError("Redirect rejected");
    }
    if (op.stream_response && response.body && (signal || timers.length)) {
      scope.transfers.add(detach);
      const tracked = liveBody(request, 1, empty, undefined, undefined, response.body, undefined, null, detach);
      transferred = true;
      return await hostResponse(response, scope, true, tracked);
    }
    return await hostResponse(response, scope, op.stream_response);
  } catch (error) {
    if (controller.signal.aborted) return { code: expired ? cacheCode.timeout : cacheCode.aborted };
    return { code: sending ? cacheCode.host : cacheCode.invalid,
      info: encoder.encode(sending ? "HTTP request failed" : "Invalid HTTP request") };
  } finally {
    finishUpload(scope, original, input);
    if (!transferred) detach();
  }
}

function inScope(id, scope, call) {
  if (retired) throw new Error("Worker instance retired");
  invocations.set(id, scope);
  try {
    return call();
  } catch (error) {
    if (error instanceof WebAssembly.RuntimeError) retired = true;
    throw error;
  } finally {
    if (scope.trace?.open?.size) {
      for (const { trace_id, span_id, parent_id } of scope.trace.open.values()) {
        logRecord(2, { kind: "span_end", trace_id, span_id, parent_id, status: "error" });
      }
    }
    invocations.delete(id);
  }
}

const bodyFlag = { buffer: 17, read: 18, more: 19 };
const aggregateLimit = 16 * 1024 * 1024;
let bufferedCapacity = 0;

function declaredTooLarge(request, limit) {
  const length = request.headers.get("content-length");
  return length !== null && /^\d+$/.test(length) && Number(length) > limit;
}

function tooLarge() {
  return new Response("Request body exceeds limit", { status: 413 });
}

// Interrupt pending reads as well as handling hosts that report disconnects
// directly through reader.read(). The owner releases the lock in finally.
function watchUpload(reader, signal) {
  const abort = () => reader.cancel(signal.reason).catch(() => {});
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });
  return () => {
    signal?.removeEventListener("abort", abort);
    reader.releaseLock();
  };
}

// Account the retained staging buffer, not the declared length. No reservation
// survives the synchronous handoff to Blood, including error and trap paths.
async function bufferRequest(request, scope, limit, consume) {
  if (!request.body) return consume(empty);
  if (declaredTooLarge(request, limit)) return tooLarge();
  const reader = request.body.getReader();
  const release = watchUpload(reader, request.signal);
  let buffer = empty, used = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (request.signal?.aborted) {
        scope.pendingBody = false;
        throw request.signal.reason;
      }
      if (done) {
        scope.pendingBody = false;
        return consume(buffer.subarray(0, used));
      }
      const next = used + value.byteLength;
      if (next > limit) return tooLarge();
      if (next > buffer.length) {
        const capacity = Math.min(limit, Math.max(next, 65536, buffer.length * 2));
        const growth = capacity - buffer.length;
        if (bufferedCapacity + growth > aggregateLimit) {
          return new Response("Request buffering capacity exhausted", { status: 503 });
        }
        const larger = new Uint8Array(capacity);
        larger.set(buffer.subarray(0, used));
        bufferedCapacity += growth;
        buffer = larger;
      }
      buffer.set(value, used);
      used = next;
    }
  } finally {
    bufferedCapacity -= buffer.length;
    release();
  }
}

async function runBody(plan, id, request, scope, metadata, head, cf) {
  const max = new DataView(plan.extra.buffer, plan.extra.byteOffset, 4).getUint32(0, true);
  let state = plan.extra.subarray(4);
  function turn(kind, bytes = empty) {
    // Only the buffered event needs a reconstructed Request.
    const h = kind === 0 ? head : empty;
    const c = kind === 0 ? cf : empty;
    return inScope(id, scope, () => exchange(state, bytes, c, (a, b, p, out, d, e) =>
      wasm.worker_body(a, state.length, b, bytes.length, p, c.length, d, metadata.length,
        e, h.length, kind, id, request.method === "HEAD", out, out + 4, out + 8), metadata, h));
  }
  if (plan.flags === bodyFlag.buffer) {
    return bufferRequest(request, scope, Math.min(bodyLimit, max), bytes => turn(0, bytes));
  }
  const limit = Math.min(max, 64 * 1024 * 1024);
  if (!request.body) return turn(2);
  if (declaredTooLarge(request, limit)) return tooLarge();
  const reader = request.body.getReader();
  const release = watchUpload(reader, request.signal);
  let total = 0;
  try {
    for (;;) {
      let next;
      try {
        next = await reader.read();
      } catch (error) {
        scope.pendingBody = false;
        turn(3);
        throw error;
      }
      if (request.signal?.aborted) {
        scope.pendingBody = false;
        turn(3);
        throw request.signal.reason;
      }
      if (next.done) {
        scope.pendingBody = false;
        return turn(2);
      }
      total += next.value.byteLength;
      if (total > limit) return tooLarge();
      for (let at = 0; at < next.value.byteLength; at += 65536) {
        if (request.signal?.aborted) {
          scope.pendingBody = false;
          turn(3);
          throw request.signal.reason;
        }
        const reply = turn(1, next.value.subarray(at, at + 65536));
        if (reply?.flags !== bodyFlag.more) return reply;
        state = reply.extra.subarray(4);
      }
    }
  } finally {
    release();
  }
}

// The builder fills both switches from declarations and a fixed family
// schema. No runtime property lookup by method or user-provided binding.
function kvNamespace(env, name) {
  switch (name) {
    /* KV_BINDINGS */
    default: return undefined;
  }
}

function kvCall(resource, method, key, options, bytes) {
  switch (method) {
    /* KV_METHODS */
    default: throw new TypeError("Invalid KV operation");
  }
}

const kvCode = {
  missing: 0, found: 1, stored: 2, deleted: 3, page: 4, many: 5,
  limit: 7, invalid: 8, host: 9, missingBinding: 12, wrongBinding: 13,
  stream: 6, json: 14, scope: 15, throttled: 16,
};

function validKey(key) {
  return typeof key === "string" && key !== "" && key !== "." && key !== ".." &&
    encoder.encode(key).length <= 512;
}

function kvInfo(entry) {
  return {
    metadata: entry?.metadata == null ? null : JSON.stringify(entry.metadata, (_, value) => {
      if (typeof value === "number" && (!Number.isFinite(value) ||
          (Number.isInteger(value) && !Number.isSafeInteger(value)))) throw new SyntaxError();
      return value;
    }),
    cache_status: entry?.cacheStatus ?? null,
  };
}

function kvData(code, value) {
  const bytes = encoder.encode(JSON.stringify(value));
  return bytes.length <= bodyLimit ? { code, bytes } : { code: kvCode.limit };
}

function kvSpan(kind) {
  switch (kind) {
    case "stream": case "get": case "getMany": return "worker.kv.get";
    case "streamWithMetadata": case "getWithMetadata": case "getManyWithMetadata": return "worker.kv.getWithMetadata";
    case "put": case "putJson": return "worker.kv.put";
    case "list": return "worker.kv.list";
    case "delete": return "worker.kv.delete";
    default: return "worker.kv";
  }
}

// Native KV metadata is a JS value. Check numeric tokens before JSON.parse
// rounds them, including nested values and duplicate object properties.
function kvMetadata(text) {
  const tokens = /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/gy;
  for (let i = 0; i < text.length;) {
    const c = text[i];
    if (c !== '"' && c !== "-" && !(c >= "0" && c <= "9")) { i++; continue; }
    tokens.lastIndex = i;
    const token = tokens.exec(text);
    if (!token) throw new SyntaxError();
    i = tokens.lastIndex;
    if (c === '"') continue;
    const n = Number(token[0]);
    if (!Number.isFinite(n) || (Number.isInteger(n) && !Number.isSafeInteger(n)) ||
        (n === 0 && /[1-9]/.test(token[0].split(/[eE]/)[0]))) throw new SyntaxError();
  }
  return JSON.parse(text);
}

function kvJson(bytes) {
  try { JSON.parse(exactDecoder.decode(bytes)); }
  catch { throw new SyntaxError(); }
}

async function kvOperation(scope, op, bytes, request) {
  const env = scope.env;
  let input;
  const invalid = { code: kvCode.invalid };
  if (op.kind === "scope" || op.mode === 16) return { code: kvCode.scope };
  if (op.kind === "limit") return { code: kvCode.limit };
  if (!op.binding || encoder.encode(op.binding).length > 256) return invalid;
  if (!Object.hasOwn(env, op.binding)) return { code: kvCode.missingBinding };
  try {
    const resource = kvNamespace(env, op.binding);
    if (Object.prototype.toString.call(resource) !== "[object KvNamespace]") {
      return { code: kvCode.wrongBinding };
    }
    const options = JSON.parse(op.options);
    if (op.kind === "list") {
      const { limit } = options;
      if (options.prefix != null && encoder.encode(options.prefix).length > 512) return invalid;
      if (limit != null && (!Number.isInteger(limit) || limit < 1 || limit > 1000)) return invalid;
      const page = await kvCall(resource, "list", null, options);
      return kvData(kvCode.page, {
        keys: page.keys.map(item => ({
          name: item.name, expiration: item.expiration ?? null, metadata: kvInfo(item).metadata,
        })),
        cursor: page.cursor ?? null, list_complete: page.list_complete, cache_status: page.cacheStatus ?? null,
      });
    }
    const many = op.kind === "getMany" || op.kind === "getManyWithMetadata";
    const key = many ? JSON.parse(op.key) : op.key;
    if (many ? !Array.isArray(key) || !key.length || key.length > 100 || !key.every(validKey) : !validKey(key)) {
      return invalid;
    }
    if (op.kind === "delete") {
      await kvCall(resource, "delete", key);
      return { code: kvCode.deleted };
    }
    if (op.kind === "put" || op.kind === "putJson") {
      const { expiration, expirationTtl } = options;
      if ((!bytes && !op.mode) || (expiration != null && expirationTtl != null)) return invalid;
      if (expiration != null && (expiration > 2147483647 || expiration < Math.floor(Date.now() / 1000) + 60)) return invalid;
      if (expirationTtl != null && (expirationTtl > 2147483647 || expirationTtl < 60)) return invalid;
      if (options.metadata != null) {
        options.metadata = kvMetadata(options.metadata);
        if (encoder.encode(JSON.stringify(options.metadata)).length > 1024) return { code: kvCode.limit };
      }
      if (op.kind === "putJson") kvJson(bytes);
      input = uploadBody(scope, request, op.mode, bytes, op.exact_length, true);
      await kvCall(resource, "put", key, options, input);
      return { code: kvCode.stored };
    }
    const live = op.kind === "stream" || op.kind === "streamWithMetadata";
    if (!many && !live && op.kind !== "get" && op.kind !== "getWithMetadata") return invalid;
    const { cacheTtl, type = "text" } = options;
    if (cacheTtl != null && (cacheTtl > 2147483647 || cacheTtl < 30)) return invalid;
    const meta = op.kind === "getWithMetadata" || op.kind === "getManyWithMetadata" || op.kind === "streamWithMetadata";
    const method = meta ? "getWithMetadata" : "get";
    if (many) {
      if (type !== "text" && type !== "json") return invalid;
      // Read text so the JSON literal null stays distinct from a missing key.
      options.type = "text";
      const map = await kvCall(resource, method, key, options);
      const entries = [];
      let size = 0;
      for (const [name, entry] of map) {
        const value = meta ? entry?.value ?? null : entry;
        size += value?.length ?? 0;
        if (size > bodyLimit) return { code: kvCode.limit };
        if (type === "json" && value !== null) JSON.parse(value);
        entries.push({ key: name, value, ...kvInfo(meta ? entry : null) });
      }
      return kvData(kvCode.many, entries);
    }
    // Cap the actual native stream before handing owned bytes to Wasm.
    options.type = "stream";
    const entry = await kvCall(resource, method, key, options);
    const stream = meta ? entry.value : entry;
    if (stream === null) return { code: kvCode.missing };
    let info;
    try {
      info = encoder.encode(JSON.stringify(kvInfo(meta ? entry : null)));
    } catch (error) {
      scope.ctx.waitUntil(stream.cancel().catch(() => {}));
      throw error;
    }
    if (live) return { code: kvCode.stream, bytes: encoder.encode(String(registerSource(scope, stream))), info };
    const raw = await boundedBody(stream);
    if (!raw) return { code: kvCode.limit };
    if (type === "json") kvJson(raw);
    if (type === "arrayBuffer" || type === "json") return { code: kvCode.found, bytes: raw, info };
    const text = decoder.decode(raw);
    const data = encoder.encode(text);
    return data.length <= bodyLimit ? { code: kvCode.found, bytes: data, info } : { code: kvCode.limit };
  } catch (error) {
    // Host error messages may contain keys or values.
    if (error instanceof SyntaxError) return { code: kvCode.json };
    if (/^KV [A-Z_]+ failed: 429\b/.test(error?.message)) return { code: kvCode.throttled };
    if (/^KV [A-Z_]+ failed: 413\b/.test(error?.message)) return { code: kvCode.limit };
    if (/^KV [A-Z_]+ failed: (400|414)\b/.test(error?.message)) return invalid;
    if (error instanceof TypeError || error instanceof RangeError) return invalid;
    return { code: kvCode.host };
  } finally {
    finishUpload(scope, request, input);
  }
}

function d1Database(env, name) {
  switch (name) {
    /* D1_BINDINGS */
    default: return undefined;
  }
}

function databaseCall(resource, method, arg) {
  switch (method) {
    /* D1_METHODS */
    default: throw new TypeError("Invalid database operation");
  }
}

const d1Code = {
  success: 0, limit: 7, invalid: 8, host: 9, missingBinding: 12, wrongBinding: 13,
  scope: 15, constraint: 16, sql: 17, partial: 18, unknown: 19, missingColumn: 20,
};

function databaseError(error) {
  // D1 exceptions may include SQL, parameters and schema names. Only
  // return an error category to the application and tracing layer.
  const message = String(error?.message ?? "");
  if (/^D1_COLUMN_NOTFOUND:/.test(message)) return d1Code.missingColumn;
  // A table or column name may itself contain a SQLite error token.
  const sqlite = /(?:^|:\s*)(SQLITE_[A-Z_]+)\s*$/.exec(message)?.[1];
  if (sqlite === "SQLITE_ERROR" || sqlite === "SQLITE_MISMATCH") return d1Code.sql;
  if (sqlite?.startsWith("SQLITE_CONSTRAINT") || /\bconstraint failed:/i.test(message)) return d1Code.constraint;
  if (/SQLITE_TOOBIG|too many SQL variables|statement too long/i.test(message)) return d1Code.limit;
  if (/D1_TYPE_ERROR|D1_SESSION_ERROR|SQLITE_RANGE|parameter count|wrong number of (?:parameter )?bindings|invalid (?:session )?bookmark/i.test(message)) return d1Code.invalid;
  if (/syntax error/i.test(message)) return d1Code.sql;
  return d1Code.host;
}

function d1Value(value) {
  if (value === null || typeof value === "string") return true;
  if (typeof value === "number") return Number.isFinite(value) &&
    (!Number.isInteger(value) || Number.isSafeInteger(value));
  return Array.isArray(value) && value.every(n => Number.isInteger(n) && n >= 0 && n <= 255);
}

function d1Partial(metadata, bookmark) {
  const bytes = encoder.encode(JSON.stringify({ metadata, bookmark }));
  return { code: d1Code.partial, bytes: bytes.length <= bodyLimit ? bytes :
    encoder.encode(JSON.stringify({ metadata: [], bookmark })) };
}

async function databaseOperation(env, op, bytes) {
  const invalid = { code: d1Code.invalid };
  if (op.kind === "scope") return { code: d1Code.scope };
  if (op.kind === "limit") return { code: d1Code.limit };
  if (!["batch", "all", "run", "first", "raw", "rawColumns", "exec"].includes(op.kind) || !bytes ||
      !op.binding || encoder.encode(op.binding).length > 256) return invalid;
  if (!Object.hasOwn(env, op.binding)) return { code: d1Code.missingBinding };
  let dispatched = false, completed = false, bookmark = null;
  const metadata = [];
  try {
    const database = d1Database(env, op.binding);
    if (database?.constructor?.name !== "D1Database") return { code: d1Code.wrongBinding };
    let payload;
    try { payload = JSON.parse(decoder.decode(bytes)); } catch { return invalid; }
    const { session, statements, column } = payload ?? {};
    if (column != null && typeof column !== "string") return invalid;
    if (op.kind === "exec" && session != null) return invalid;
    if (!Array.isArray(statements) || !statements.length ||
        (op.kind !== "batch" && statements.length !== 1)) return invalid;
    if (session != null && (typeof session !== "string" || !session.trim())) return invalid;
    const target = session == null ? database : databaseCall(database, "withSession", session);
    const prepared = [];
    for (const item of statements) {
      const { sql, params } = item ?? {};
      if (typeof sql !== "string" || !sql.trim() || sql.includes("\0") ||
          !Array.isArray(params) || !params.every(value =>
            typeof value === "number" ? Number.isFinite(value) : d1Value(value))) return invalid;
      if (params.length > 100 || encoder.encode(sql).length > 100000 ||
          params.some(value => typeof value === "string" ? encoder.encode(value).length > 2000000 :
            Array.isArray(value) && value.length > 2000000)) return { code: d1Code.limit };
      if (op.kind === "exec") {
        if (params.length) return invalid;
        continue;
      }
      const statement = databaseCall(target, "prepare", sql);
      // Use the documented binary input type, even though the pinned
      // workerd adapter also accepts plain arrays of byte values.
      const values = params.map(value => Array.isArray(value) ? Uint8Array.from(value) : value);
      prepared.push(values.length ? databaseCall(statement, "bind", values) : statement);
    }
    // Nothing below this boundary is safe to retry based solely on a local
    // decoding failure. A native batch remains one transactional call.
    dispatched = true;
    let outputs = [], first, raw, exec;
    if (op.kind === "exec") {
      exec = await databaseCall(target, "exec", statements[0].sql);
    } else if (op.kind === "first") {
      const value = await databaseCall(prepared[0], "first", column ?? undefined);
      first = column == null ? { row: value } : { value };
    } else if (op.kind === "raw" || op.kind === "rawColumns") {
      const columnNames = op.kind === "rawColumns";
      const rows = await databaseCall(prepared[0], "raw", { columnNames });
      raw = { columns: columnNames && rows.length ? rows.shift() : null, rows };
    } else {
      outputs = op.kind === "batch" ? await databaseCall(target, "batch", prepared)
        : [await databaseCall(prepared[0], op.kind)];
      const failed = outputs.find(output => !output.success);
      if (failed) {
        const code = databaseError({ message: failed.error });
        return { code: code === d1Code.host ? d1Code.unknown : code };
      }
    }
    completed = true;
    if (session != null) bookmark = databaseCall(target, "getBookmark");
    const results = [];
    for (const { meta, results: rows } of outputs) {
      // Preserve statement indices. Once a metadata entry is unsafe, a
      // later entry must never take its place in a partial batch.
      if (metadata.length === results.length && meta && Number.isSafeInteger(meta.last_row_id) &&
          Number.isFinite(meta.duration) && typeof meta.changed_db === "boolean" &&
          (meta.timings == null || Number.isFinite(meta.timings.sql_duration_ms)) &&
          (meta.served_by_primary == null || typeof meta.served_by_primary === "boolean") &&
          [meta.served_by, meta.served_by_region, meta.served_by_colo].every(s => s == null || typeof s === "string") &&
          [meta.size_after, meta.rows_read, meta.rows_written, meta.changes, meta.total_attempts ?? 0]
            .every(n => Number.isSafeInteger(n) && n >= 0)) metadata.push(meta);
      results.push({ rows: rows ?? [], meta });
    }
    const invalidRow = row => !Object.values(row).every(d1Value);
    if (metadata.length !== outputs.length || results.some(out => out.rows.some(invalidRow)) ||
        raw?.rows.some(invalidRow) || (first?.row && invalidRow(first.row)) ||
        (first && "value" in first && !d1Value(first.value))) return d1Partial(metadata, bookmark);
    const data = encoder.encode(JSON.stringify({ results, bookmark, first, raw, exec }));
    return data.length > bodyLimit ? d1Partial(metadata, bookmark) : { code: d1Code.success, bytes: data };
  } catch (error) {
    if (completed) return d1Partial(metadata, bookmark);
    const code = databaseError(error);
    return { code: dispatched && (op.kind === "exec" || code === d1Code.host) ? d1Code.unknown : code };
  }
}

// Only generated selectors and calls can access declared R2 resources.
function r2Bucket(env, name) {
  switch (name) {
    /* R2_BINDINGS */
    default: return undefined;
  }
}

function bucketCall(resource, method, key, options, body) {
  switch (method) {
    /* R2_METHODS */
    default: throw new TypeError("Invalid bucket operation");
  }
}

function multipartCall(resource, method, options, body) {
  switch (method) {
    /* MULTIPART_METHODS */
    default: throw new TypeError("Invalid multipart operation");
  }
}

const r2Code = {
  missing: 0, head: 1, body: 2, stored: 3, deleted: 4, page: 5, condition: 6,
  limit: 7, invalid: 8, host: 9, missingBinding: 12, wrongBinding: 13,
  scope: 15, upload: 16, part: 17, aborted: 18, notStored: 19, range: 20,
  checksum: 21, notFound: 22, conflict: 23, throttled: 24, internal: 25,
};

function r2Error(error) {
  // The binding sometimes exposes only a numeric suffix. Never return the
  // message: it can include a key, a digest or a multipart identifier.
  const code = error?.code ?? /\((\d+)\)$/.exec(error?.message)?.[1];
  switch (Number(code)) {
    case 10007: case 10024: return r2Code.notFound;
    // Pinned Miniflare uses the six-digit 100100 for ENTITY_TOO_LARGE.
    case 10010: case 100100: case 10012: return r2Code.limit;
    case 10037: return r2Code.checksum;
    case 10039: return r2Code.range;
    case 10069: return r2Code.conflict;
    case 10058: return r2Code.throttled;
    case 10001: return r2Code.internal;
    case 10011: case 10020: case 10022: case 10025: case 10029: case 10048: return r2Code.invalid;
    default: return error instanceof TypeError || error instanceof RangeError ? r2Code.invalid : r2Code.host;
  }
}

function r2Key(key) {
  return typeof key === "string" && key.length > 0 && encoder.encode(key).length <= 1024;
}

function r2Options(options) {
  for (const [owner, field] of [[options.onlyIf, "uploadedBefore"], [options.onlyIf, "uploadedAfter"],
    [options.httpMetadata, "cacheExpiry"]]) {
    if (owner?.[field] != null) {
      const date = new Date(owner[field]);
      if (!Number.isFinite(date.getTime())) throw new RangeError("Invalid date");
      owner[field] = date;
    }
  }
  const range = options.range;
  if (range) {
    for (const name of ["offset", "length", "suffix"]) {
      const n = range[name];
      if (n != null && (!Number.isSafeInteger(n) || n < 0)) {
        throw new RangeError("Invalid range");
      }
    }
  }
  const hashes = { md5: 32, sha1: 40, sha256: 64, sha384: 96, sha512: 128 };
  let count = 0;
  for (const [name, size] of Object.entries(hashes)) {
    if (options[name] == null) continue;
    if (++count > 1 || options[name].length !== size || !/^[a-f\d]+$/i.test(options[name])) {
      throw new TypeError("Invalid checksum");
    }
  }
  return options;
}

function r2Object(object) {
  const http = object.httpMetadata;
  return {
    key: object.key, version: object.version, size: object.size, etag: object.etag,
    httpEtag: object.httpEtag, uploaded: object.uploaded.getTime(),
    httpMetadata: http ? {
      contentType: http.contentType, contentLanguage: http.contentLanguage,
      contentDisposition: http.contentDisposition, contentEncoding: http.contentEncoding,
      cacheControl: http.cacheControl, cacheExpiry: http.cacheExpiry?.getTime(),
    } : {},
    customMetadata: object.customMetadata ?? {}, range: object.range,
    // Local Miniflare reports an empty class for the bucket default.
    storageClass: object.storageClass || "Standard", checksums: object.checksums,
  };
}

function r2Data(code, data) {
  const bytes = encoder.encode(JSON.stringify(data));
  return bytes.length <= bodyLimit ? { code, bytes } : { code: r2Code.limit };
}

async function r2Operation(scope, op, bytes, request) {
  const invalid = { code: r2Code.invalid };
  if (op.kind === "scope" || op.mode === 16) return { code: r2Code.scope };
  if (op.kind === "limit") return { code: r2Code.limit };
  if (!op.binding || encoder.encode(op.binding).length > 256) return invalid;
  if (!Object.hasOwn(scope.env, op.binding)) return { code: r2Code.missingBinding };
  let input;
  try {
    const bucket = r2Bucket(scope.env, op.binding);
    if (Object.prototype.toString.call(bucket) !== "[object R2Bucket]") return { code: r2Code.wrongBinding };
    if (bytes?.length > bodyLimit) return { code: r2Code.limit };
    if ((op.kind === "delete" || op.kind === "complete") && (op.mode || !bytes)) return invalid;
    const options = r2Options(JSON.parse(op.kind === "complete" ? exactDecoder.decode(bytes) : op.options));
    if (options.range?.length === 0 || options.range?.suffix === 0) return { code: r2Code.range };
    const key = op.key;
    if (op.kind === "list") {
      if (options.limit != null && (options.limit < 1 || options.limit > 1000)) return invalid;
      const page = await bucketCall(bucket, "list", null, options);
      return r2Data(r2Code.page, { objects: page.objects.map(r2Object),
        truncated: page.truncated, cursor: page.cursor, delimitedPrefixes: page.delimitedPrefixes });
    }
    if (op.kind === "delete") {
      const keys = JSON.parse(exactDecoder.decode(bytes));
      if (!Array.isArray(keys) || !keys.length || keys.length > 1000 || !keys.every(r2Key)) return invalid;
      await bucketCall(bucket, "delete", keys);
      return { code: r2Code.deleted };
    }
    if (!r2Key(key)) return invalid;
    if (op.kind === "head" || op.kind === "get") {
      const obj = await bucketCall(bucket, op.kind, key, options);
      if (obj === null) return { code: r2Code.missing };
      if (op.kind === "head") return r2Data(r2Code.head, r2Object(obj));
      if (!obj.body) return r2Data(r2Code.condition, r2Object(obj));
      const id = registerSource(scope, obj.body);
      return r2Data(r2Code.body, { id, object: r2Object(obj) });
    }
    if (op.kind === "createMultipartUpload") {
      const upload = await bucketCall(bucket, "createMultipartUpload", key, options);
      return r2Data(r2Code.upload, { binding: op.binding, key: upload.key, uploadId: upload.uploadId });
    }
    if (op.kind !== "put" && (typeof options.uploadId !== "string" || !options.uploadId)) return invalid;
    if (op.kind === "uploadPart" && (!Number.isInteger(options.partNumber) ||
        options.partNumber < 1 || options.partNumber > 10000)) return invalid;
    if (op.kind === "put" || op.kind === "uploadPart") {
      // Preserve the workerd stream's known length. A JS transform would
      // discard it. Never collect an unknown-length upload into an array.
      if ((op.mode & 1) && !(op.mode >>> 8 ? scope.downloads.has(op.mode >>> 8) : scope.pendingBody)) {
        return { code: r2Code.scope };
      }
      if (op.mode) input = uploadBody(scope, request, op.mode, bytes, op.exact_length, true);
    }
    if (op.kind === "put") {
      const obj = await bucketCall(bucket, "put", key, options, input ?? bytes);
      return obj === null ? { code: r2Code.notStored } : r2Data(r2Code.stored, r2Object(obj));
    }
    const multipart = bucketCall(bucket, "resumeMultipartUpload", key, options);
    switch (op.kind) {
      case "uploadPart": {
        const part = await multipartCall(multipart, "uploadPart", options, input ?? bytes ?? empty);
        return r2Data(r2Code.part, { partNumber: part.partNumber, etag: part.etag });
      }
      case "complete": {
        if (!Array.isArray(options.parts) || !options.parts.length || options.parts.length > 10000) return invalid;
        const numbers = new Set();
        for (const part of options.parts) {
          if (!Number.isInteger(part?.partNumber) || part.partNumber < 1 || part.partNumber > 10000 ||
              typeof part.etag !== "string" || !part.etag || numbers.has(part.partNumber)) return invalid;
          numbers.add(part.partNumber);
        }
        const obj = await multipartCall(multipart, "complete", options);
        return r2Data(r2Code.stored, r2Object(obj));
      }
      case "abort":
        await multipartCall(multipart, "abort", options);
        return { code: r2Code.aborted };
      default: return invalid;
    }
  } catch (error) {
    return error instanceof SyntaxError ? invalid : { code: r2Error(error) };
  } finally {
    finishUpload(scope, request, input);
  }
}

// Native readers and tee queues belong to this fetch only. No handle or
// borrowed view of the Wasm heap crosses a read promise.
function pressureNode() {
  return { bytes: 0, group: null, done: false, split: null };
}

function pressureLimitError() {
  const error = new RangeError("Stream source pressure limit");
  error.pressureLimit = true;
  return error;
}

function nodeDone(node) {
  if (!node || node.done) return true;
  if (!node.split) return false;
  const group = node.split.group;
  return nodeDone(group.left) && nodeDone(group.right);
}

function refreshPressure(node) {
  const group = node?.group;
  const source = group?.source;
  if (!source) return;
  const base = source.split?.base ?? 0;
  const next = base + Math.max(group.left.bytes, group.right.bytes);
  if (next > source.bytes) {
    source.bytes = next;
    refreshPressure(source);
  }
}

function chargePressure(node, bytes) {
  if (!node || !(bytes > 0)) return;
  node.bytes += bytes;
  refreshPressure(node);
}

function pressureBlocked(node) {
  if (!node || nodeDone(node)) return false;
  const group = node.group;
  if (!group) return false;
  const other = group.left === node ? group.right : group.left;
  if (other && !nodeDone(other) && node.bytes - other.bytes >= bodyLimit) return true;
  // A nested branch can catch up to its sibling without advancing the root.
  return group.source && node.bytes + group.source.split.base >= group.source.bytes &&
    pressureBlocked(group.source);
}

function splitPressureNodes(source) {
  const left = pressureNode(), right = pressureNode();
  const group = { left, right, source: source ?? null };
  left.group = group;
  right.group = group;
  if (source) source.split = { base: source.bytes, group };
  return [left, right];
}

function streamSlot(stream, consumed = 0, node = pressureNode(), inputNode = null) {
  return { stream, reader: null, byob: false, consumed, ended: false, split: false, node, inputNode };
}

function markSlotEnded(slot) {
  slot.ended = true;
  if (slot.node) slot.node.done = true;
  if (slot.inputNode) slot.inputNode.done = true;
}

function splitSource(slots, index = 0) {
  const source = slots[index];
  if (!source) return { code: 15 };
  if (source.stream.locked) return { code: 12 };
  if (slots.length >= 63) return { code: 7 };
  const [leftNode, rightNode] = splitPressureNodes(source.node);
  const [left, right] = source.stream.tee();
  source.split = true;
  slots.push(streamSlot(left, source.consumed, leftNode), streamSlot(right, source.consumed, rightNode));
  slots.at(-1).length = slots.at(-2).length = source.length;
  return { code: 0 };
}

function activePeer(slots, current) {
  return slots.some(slot => slot && slot !== current && !slot.split && !slot.ended);
}

function cancelSlot(slot, target, reason) {
  // The first tee cancellation may remain pending until its sibling ends.
  // Hand control back to Blood so the other branch can make progress.
  slot.cancellation = 5;
  markSlotEnded(slot);
  slot.settled = target.cancel(reason).then(
    () => { slot.cancellation = 6; },
    () => { slot.cancellation = 9; },
  );
}

function retireStreams(slots) {
  if (!slots.length) return false;
  for (const slot of slots) {
    if (!slot || slot.split) continue;
    if (!slot.ended || slot.reader || (slot.settled && slot.cancellation === 5)) return false;
  }
  slots.length = 0;
  return true;
}

async function settleRetiredStreams(scope) {
  const slots = scope.streams;
  if (retireStreams(slots) || !slots.length) return;
  if (!slots.every(slot => !slot || slot.split || (slot.ended && !slot.reader))) return;
  await Promise.all(slots.map(slot => slot?.settled).filter(Boolean));
  retireStreams(slots);
}

function makeReaderStream(scope, request, flags, state, source, upload, inputNode = null) {
  const node = pressureNode();
  const trace = flags & 8 ? openTrace(scope.trace, "worker.reader.stream") : undefined;
  try {
    const stream = liveBody(request, flags, state, trace, undefined, source, upload,
      { input: inputNode, output: node });
    return { stream, node, inputNode };
  } catch (error) {
    trace?.end("error");
    throw error;
  }
}

function readerSlot(created) {
  return streamSlot(created.stream, 0, created.node, created.inputNode);
}

async function streamOperation(scope, op, bytes, request) {
  const slots = scope.streams;
  const slot = slots[op.slot];
  const invalid = { code: 8 };
  const limit = { code: 7 };
  const ready = { code: 0 };
  try {
    if (op.kind === "limit") return limit;
    if (op.kind === "open" || op.kind === "pair") {
      await settleRetiredStreams(scope);
      if (slots.length || op.mode === 16) return { code: 15 };
      if ([op.exact_length, op.second_length].some(n => n != null && !Number.isSafeInteger(n))) return invalid;
      if (!(op.mode & 41) || ((op.mode & 8) && !HAS_PULL)) return invalid;
      const id = op.mode >>> 8;
      if ((op.mode & 1) && (id ? !scope.downloads.has(id) : !scope.pendingBody || request.body.locked)) return { code: 15 };
      const input = () => op.mode & 1 ? takeSource(scope, request, op.mode) : null;
      const upload = id ? undefined : scope;
      if (op.second === 64 || op.second === 65) {
        if (bytes.length > bodyLimit) return limit;
        const source = makeReaderStream(scope, request, op.mode & ~4, bytes, input(), upload);
        slots.push(readerSlot(source));
        const split = splitSource(slots);
        if (split.code) return split;
        const branch = op.second === 64 ? 1 : 2;
        const original = slots[branch];
        const decoded = makeReaderStream(scope, request, 3, empty, original.stream, undefined, original.node);
        slots[branch] = readerSlot(decoded);
        slots[1].length = op.exact_length;
        slots[2].length = op.second_length;
        return ready;
      }
      if (op.second) {
        if ((op.second & 8) && !HAS_PULL) return invalid;
        const n = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true);
        if (n > bodyLimit || bytes.length - 4 - n > bodyLimit) return limit;
        const local = op.mode === 32 && op.second === 32;
        if (!local && (!(op.mode & 1) || !(op.second & 1))) return invalid;
        // Distinct transforms run downstream of the native tee. Buffered
        // branches were split in Blood and already have separate positions.
        let inputs = [], branchNodes = [null, null];
        if (!local) {
          const root = makeReaderStream(scope, request, 1, empty, input(), upload);
          branchNodes = splitPressureNodes(root.node);
          inputs = root.stream.tee();
          slots.push({ ...streamSlot(root.stream, 0, root.node), split: true });
        } else {
          slots.push(null);
        }
        const left = makeReaderStream(scope, request, op.mode & ~4, bytes.slice(4, 4 + n),
          inputs[0], undefined, branchNodes[0]);
        slots.push(readerSlot(left));
        const right = makeReaderStream(scope, request, op.second & ~4, bytes.slice(4 + n),
          inputs[1], undefined, branchNodes[1]);
        slots.push(readerSlot(right));
        slots[1].length = op.exact_length;
        slots[2].length = op.second_length;
        return ready;
      }
      const source = makeReaderStream(scope, request, op.mode & ~4, bytes, input(), upload);
      slots.push(readerSlot(source));
      slots[0].length = op.exact_length;
      if (op.kind !== "pair") return ready;
      const split = splitSource(slots);
      if (!split.code) slots[2].length = op.second_length;
      return split;
    }
    if (!slot) return { code: 15 };
    const { stream, reader } = slot;
    switch (op.kind) {
      case "tee": return splitSource(slots);
      case "split": {
        const first = slots.length;
        const result = splitSource(slots, op.slot);
        return result.code ? result : { code: 11, bytes: encoder.encode(String(first)) };
      }
      case "status": return { code: stream.locked ? 3 : 4 };
      case "acquire": case "byob":
        if (stream.locked) return { code: 12 };
        slot.byob = op.kind === "byob";
        slot.reader = slot.byob ? stream.getReader({ mode: "byob" }) : stream.getReader();
        return ready;
      case "release":
        if (!reader) return { code: 13 };
        reader.releaseLock();
        slot.reader = null;
        return ready;
      case "cancel": case "readerCancel":
        if (op.kind === "cancel" && stream.locked) return { code: 12 };
        if (op.kind === "readerCancel" && !reader) return { code: 13 };
        if (!slot.settled) cancelSlot(slot, reader ?? stream, op.reason);
        if (!activePeer(slots, slot)) {
          await Promise.all(slots.map(other => other?.settled).filter(Boolean));
        }
        return { code: slot.cancellation };
      case "settled": return slot.settled ? { code: slot.cancellation } : invalid;
      case "read": case "into": {
        if (!reader) return { code: 13 };
        if (slot.byob !== (op.kind === "into")) return invalid;
        if (slot.byob && (!bytes?.length || !op.mode || op.mode > bytes.length)) return invalid;
        // Backpressure is measured in source bytes at each live tee, before
        // downstream transforms can expand or drop data.
        if (pressureBlocked(slot.node) || pressureBlocked(slot.inputNode)) return limit;
        let result;
        try {
          result = !slot.byob ? await reader.read()
            : op.mode === 1 ? await reader.read(bytes) : await reader.readAtLeast(op.mode, bytes);
        } catch (error) {
          // A rejected read is terminal. A failed branch must not keep its
          // sibling under pressure or prevent retirement after release.
          markSlotEnded(slot);
          if (error?.pressureLimit) return limit;
          throw error;
        }
        const { done, value } = result;
        if (done) {
          markSlotEnded(slot);
          if (!activePeer(slots, slot)) {
            await Promise.all(slots.map(other => other?.settled).filter(Boolean));
          }
          return { code: slot.length != null && slot.consumed !== slot.length ? 9 : 2 };
        }
        slot.consumed += value.byteLength;
        if (slot.length != null && slot.consumed > slot.length) {
          cancelSlot(slot, reader, "Declared length exceeded");
          return { code: 9 };
        }
        chargePressure(slot.node, value.byteLength);
        if (value.byteLength > bodyLimit) {
          cancelSlot(slot, reader, "SDK chunk limit");
          return limit;
        }
        return { code: 1, bytes: value };
      }
      default: return invalid;
    }
  } catch (error) {
    if (error?.pressureLimit) return limit;
    return { code: request.signal?.aborted ? 10 : 9 };
  }
}

function closeStreams(scope) {
  scope.discarding = true;
  for (const slot of scope.streams) {
    if (!slot) continue;
    if (!slot.ended && (slot.reader || !slot.stream.locked)) {
      cancelSlot(slot, slot.reader ?? slot.stream, "Invocation finished");
    }
    slot.reader?.releaseLock();
    slot.reader = null;
    if (slot.settled) scope.ctx.waitUntil(slot.settled);
  }
}

async function operation(scope, op, bytes, request, family) {
  const stream = family === stepFlag.stream;
  const r2 = family === stepFlag.r2;
  const d1 = family === stepFlag.d1;
  const kv = family === stepFlag.kv;
  const fetching = family === stepFlag.fetch;
  const name = stream ? "worker.reader" : d1 ? "worker.d1" : r2 ? "worker.r2" :
    kv ? kvSpan(op.kind) : fetching ? "worker.fetch" : "worker.cache";
  const trace = openTrace(scope.trace, name);
  try {
    let result;
    switch (family) {
      case stepFlag.stream: result = await streamOperation(scope, op, bytes, request); break;
      case stepFlag.d1: result = await databaseOperation(scope.env, op, bytes); break;
      case stepFlag.r2: result = await r2Operation(scope, op, bytes, request); break;
      case stepFlag.kv: result = await kvOperation(scope, op, bytes, request); break;
      case stepFlag.fetch: result = await outbound(op, bytes, scope, request); break;
      case stepFlag.cache: result = await cacheOperation(op, bytes, scope, request); break;
      default: throw new TypeError("Unknown continuation family");
    }
    const failed = d1 ? result.code !== d1Code.success :
      r2 ? result.code >= r2Code.limit && (result.code < r2Code.upload || result.code > r2Code.notStored) :
      stream ? result.code >= 7 && result.code !== 11 :
      result.code >= (kv ? kvCode.limit : cacheCode.used);
    trace?.end(result.code === cacheCode.aborted ? "cancelled" : failed ? "error" : "ok");
    return result;
  } catch (error) {
    trace?.end("error");
    throw error;
  }
}

async function runSteps(reply, invocation, request, scope, metadata) {
  const headOnly = request.method === "HEAD";
  let turn = 0, reads = 0;
  while (reply && isStep(reply.flags)) {
    const packet = reply.extra;
    const n = new DataView(packet.buffer, packet.byteOffset, packet.byteLength).getUint32(0, true);
    const state = packet.subarray(4, 4 + n);
    const command = packet.subarray(4 + n);
    const family = reply.flags;
    const op = wasm.worker_resume && command.length > metadataLimit ? null : JSON.parse(decoder.decode(command));
    // State cannot retain a stream. Release an ignored GET before starting
    // another resource operation, so idle bodies cannot exhaust connections.
    discardDownloads(scope, op?.mode >>> 8);
    if (reply.flags === stepFlag.store) {
      if (!op?.response) {
        return { flags: 0, body: headOnly ? null : encoder.encode("Store requires an unused buffered response within SDK limits"),
          extra: encoder.encode('{"status":500}') };
      }
      if (turn < 16) await operation(scope, op, reply.body, request, stepFlag.cache);
      else if (tracing) openTrace(scope.trace, "worker.cache").end("skipped");
      return { flags: 0, body: headOnly ? null : reply.body, extra: encoder.encode(JSON.stringify(op.response)) };
    }
    const reader = family === stepFlag.stream;
    const used = reader ? reads++ : turn++;
    const limit = reader ? 65536 : 16;
    if (used > limit) throw new RangeError("Continuation ignored the operation limit");
    const { code, info = empty, bytes = empty } = used === limit || !op
      ? { code: cacheCode.limit }
      : await operation(scope, op, reply.body, request, family);
    if (wasm.worker_resume) {
      reply = inScope(invocation, scope, () => exchange(state, info, bytes, (a, b, c, out, d) =>
          wasm.worker_resume(a, state.length, b, info.length, c, bytes.length, d, metadata.length,
            code, family, invocation, headOnly, out, out + 4, out + 8), metadata));
    } else {
      reply = inScope(invocation, scope, () => exchange(state, info, bytes, (a, b, c, out) =>
        wasm.worker_cache_resume(a, state.length, b, info.length, c, bytes.length,
          code, invocation, headOnly, out, out + 4, out + 8)));
    }
  }
  return reply;
}

return {
  get retired() { return retired; },
  async fetch(request, env, ctx) {
    if (!tracing) return handle(request, env, ctx);
    return withNative(ctx.tracing, "blood.handler", async native => {
      const trace = openTrace(null, "worker.invocation", native);
      try {
        const response = await handle(request, env, ctx, trace);
        trace.end(response.status >= 500 || !response.status ? "error" : "ok");
        return response;
      } catch (error) {
        trace.end(request.signal?.aborted ? "cancelled" : "error");
        throw error;
      }
    });
  },
};

function releaseSources(scope) {
  const timers = scope.timers;
  if (!timers) return;
  scope.timers = null;
  for (const detach of scope.transfers) detach();
  if (scope.requestId) {
    scope.signal?.removeEventListener("abort", scope.disconnect);
    if (!retired) wasm.worker_release_request(scope.requestId);
  }
  for (const timer of timers.values()) {
    clearTimeout(timer.handle);
    if (!retired) wasm.worker_release_timer(timer.id);
  }
  if (!retired) for (const id of scope.controllers) wasm.worker_release_controller(id);
}

async function handle(request, env, ctx, trace) {
    const head = encoder.encode(JSON.stringify({
      method: request.method, url: request.url, headers: [...request.headers],
      has_body: request.body !== null, redirect: request.redirect,
      aborted: request.signal?.aborted === true,
    }));
    const cf = encoder.encode(request.cf == null ? "" : JSON.stringify(request.cf));
    if ((wasm.worker_resume || wasm.worker_body) && head.length + cf.length > metadataLimit) {
      if (request.body) ctx.waitUntil(drain(request.body));
      return new Response("Request metadata exceeds 128 KiB", { status: 431 });
    }
    const invocation = nextInvocation++;
    const scope = { id: invocation, env, ctx, trace, signal: request.signal, tasks: 0,
      streams: [], controllers: [], timers: new Map(), transfers: new Set(), downloads: new Map(), nextSource: 1,
      pendingBody: request.body !== null };
    let stream, streamTrace;
    try {
      const live = scope.pendingBody && (!!wasm.worker_body || inScope(invocation, scope, () => wantsStream(head, cf, invocation)));
      const metadata = encoder.encode(JSON.stringify({
        props: contextJSON(ctx.props),
        version: ctx.version == null ? null : contextJSON(ctx.version),
      }));
      const begin = body => inScope(invocation, scope, () =>
        exchange(head, body, cf, (a, b, c, out, d) =>
          wasm.worker_fetch(a, head.length, b, body.length, c, cf.length, d, metadata.length,
            invocation, live, out, out + 4, out + 8), metadata));
      let reply = live || !request.body ? begin(empty) : await bufferRequest(request, scope, bodyLimit, begin);
      if (reply?.flags === bodyFlag.buffer || reply?.flags === bodyFlag.read) {
        scope.trace = openTrace(trace, reply.flags === bodyFlag.buffer ? "worker.buffer" : "worker.read");
        try {
          reply = await runBody(reply, invocation, request, scope, metadata, head, cf);
          scope.trace?.end(reply instanceof Response || !reply ? "error" : "ok");
        } catch (error) {
          scope.trace?.end(request.signal?.aborted ? "cancelled" : "error");
          throw error;
        } finally {
          scope.trace = trace;
        }
      }
      if (reply instanceof Response) return reply;
      if (isStep(reply?.flags)) reply = await runSteps(reply, invocation, request, scope, metadata);
      if (!reply) return Response.error();
      const init = JSON.parse(decoder.decode(reply.extra));
      if (!reply.flags) return new Response(reply.body, init);
      if ((reply.flags & 8) && !HAS_PULL) throw new TypeError("Missing Blood pull function for response stream");
      const native = tracing ? ctx.tracing?.startSpan?.("blood.stream") : undefined;
      streamTrace = openTrace(trace, "worker.stream", native, true);
      const input = reply.flags & 1 ? takeSource(scope, request, reply.flags) : null;
      stream = liveBody(request, reply.flags, reply.body, streamTrace, scope, input);
      if (request.method === "HEAD") {
        await stream.cancel();
        return new Response(null, init);
      }
      stream = fixedBody(scope, stream, init.exact_length);
      return new Response(stream, init);
    } catch (error) {
      scope.failedOpen = scope.passthrough;
      streamTrace?.end("error");
      if (stream && !stream.locked) await stream.cancel(error);
      throw error;
    } finally {
      // Only a transferred subrequest may keep its deadline through EOF.
      scope.handedOff = true;
      if (scope.timers && !scope.transfers.size) {
        for (const timer of scope.timers.values()) clearTimeout(timer.handle);
      }
      if (!stream) releaseSources(scope);
      closeStreams(scope);
      discardDownloads(scope);
      if (scope.pendingBody && !scope.failedOpen && !request.body.locked) {
        ctx.waitUntil(drain(request.body));
      }
    }
}
}

let runtime = createRuntime();
export default {
  fetch(request, env, ctx) {
    if (runtime.retired) runtime = createRuntime();
    return runtime.fetch(request, env, ctx);
  },
};
