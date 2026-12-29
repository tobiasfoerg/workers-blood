// Host-side oracle: Wrangler CLI and HTTP only. The Worker assertions run in Blood.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as deadline } from "node:timers/promises";

export async function run({ state, token, command, serve }) {
  const metadata = { run: token, nested: { ok: true } };
  const input = join(state, "seed.json");
  writeFileSync(input, JSON.stringify([
    { key: "external", value: `café:${token}`, metadata },
    { key: "nested", value: JSON.stringify({ data: [1, { id: token }], ok: false }), metadata },
    { key: "null", value: "null", metadata },
    { key: "blank", value: "", metadata },
    ...["é", "a", "z"].map(name => ({ key: `page/${name}`, value: name })),
  ]));
  const cli = (...args) => command("kv", "kv", ...args, "--binding", "SUBJECT");
  const get = key => cli("key", "get", key);
  const list = prefix => JSON.parse(cli("key", "list", "--prefix", prefix));
  cli("bulk", "put", input);

  let count = 0;
  function phase(store, fn) {
    return serve(store, async request => {
      async function check(...names) {
        for (const name of names) {
          assert.equal(await request(name), `${name}:${token}`, name);
          count++;
        }
      }
      await fn(check, request);
    });
  }
  let expires;
  await phase("kv", async (check, request) => {
    await check("get-default", "meta-default", "unbound", "absent", "absentMeta");
    await check("putTtl", "putAt", "ttl", "at", "times");
    expires = Date.now() + 67000;
    await check("put", "written", "putBlank", "empty", "putBuffer", "putStream", "putView", "view");
    for (const method of ["get", "meta", "many", "manyMeta"]) {
      const modes = ["default", "cache", "text", "textOptions", "json", "jsonOptions"];
      if (!method.startsWith("many")) modes.push("buffer", "bufferOptions", "stream", "streamOptions");
      for (const mode of modes) await check(`${method}-${mode}`);
    }
    await check("blank", "blankMeta", "null", "nullMeta", "badJson", "badManyJson");
    await check("shortCache", "shortManyCache", "hundred", "tooMany", "zero");
    await check("key512", "read512", "key513", "emptyKey", "dot", "dotdot");
    await check("meta1024", "meta1025", "read1024", "shortTtl", "shortAt");
    await check("inventory", "all", "none", "limit1001", "limitZero");
    const cursor = await request("first");
    assert.ok(cursor);
    assert.equal(await request("next", cursor), `next:${token}`);
    count += 2;
    for (let i = 0; i < 3; i++) {
      await Promise.all(["get-stream", "meta-json", "blank", "many-text"].map(name => check(name)));
    }
  });
  console.log(`KV: ${count} HTTP cases before restart`);
  assert.equal(get("written").toString(), `first:${token}`);
  assert.deepEqual(list("written"), [{ name: "written", metadata }]);
  assert.deepEqual(get("bytes"), Buffer.from([0, 255, 128, 1]));
  assert.deepEqual(get("slice"), Buffer.from([0, 255, 2]));
  assert.deepEqual(get("stream"), Buffer.from([3, 0, 254, 4]));
  assert.equal(get("empty").length, 0);
  assert.equal(list("expire/").length, 2);

  await phase("fresh", check => check("isolated", "isolatedBytes", "deleted"));
  await phase("kv", check => check("written", "get-default", "overwrite", "overwritten"));
  assert.equal(get("written").toString(), `second:${token}`);
  assert.deepEqual(list("written"), [{ name: "written" }]);
  await phase("kv", check => check("overwritten", "delete", "deleted", "delete", "deleted"));
  assert.deepEqual(list("written"), []);
  assert.match(get("written").toString(), /^Value not found\s*$/);
  console.log("KV: independent CLI oracle, restart and isolation passed");

  // Wrangler dev has no exposed virtual clock. One absolute deadline, no polling.
  if (expires > Date.now()) await deadline(expires - Date.now());
  await phase("kv", check => check("expiredTtl", "expiredAt", "expiredList", "meta-default"));
  assert.deepEqual(list("expire/"), []);
  console.log(`KV: ${count} HTTP checks including TTL and absolute expiration`);
}
