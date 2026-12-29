import module from "./bindings.wasm";
import { session } from "../../workers/host.js";
import { executeKv } from "../../workers/kv.js";

const adapters = { kv: executeKv };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname !== "127.0.0.1" || !env.LOCAL_RUN || request.method !== "POST" ||
        request.headers.get("x-local-run") !== env.LOCAL_RUN) {
      return new Response(null, { status: 404 });
    }
    const [, suite, name] = url.pathname.split("/");
    const call = session(module);
    const context = JSON.stringify({
      suite, name, token: env.LOCAL_RUN, now: Math.floor(Date.now() / 1000),
      cursor: url.searchParams.get("cursor") ?? "",
    });
    let reply = call("bindings_step", context, "");
    if (!reply.status) {
      const result = await adapters[suite](env, JSON.parse(reply.text));
      reply = call("bindings_step", context, JSON.stringify(result));
    }
    return new Response(reply.text, { status: reply.status });
  },
};
