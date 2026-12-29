import catalog from "./catalog.wasm";
import { session } from "../../workers/host.js";
import { executeKv } from "../../workers/kv.js";

export default {
  async fetch(request, env) {
    const call = session(catalog);
    let reply = call("catalog_start", request.method, new URL(request.url).pathname);
    if (reply.status === 0) {
      const result = await executeKv(env, JSON.parse(reply.text));
      reply = call("catalog_finish", JSON.stringify(result));
    }
    return new Response(reply.text, { status: reply.status });
  },
};
