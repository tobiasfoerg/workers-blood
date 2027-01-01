import { expect, test } from "vite-plus/test"
import { affected, smoke } from "../../../bench/ci/scope.mjs"

test("test-only edits keep the PR benchmark scope empty", () => {
  expect(affected(["pkg/web_sys/tests/scope.test.ts", "vite.config.ts"])).toEqual([])
})

test("combining route edits preserves coverage without timing a route twice", () => {
  const paths = ["worker/src/kv.blood", "pkg/web_sys/src/json_response.blood"]
  const selected = smoke(affected([...paths, ...paths]))
  expect(selected).toEqual(smoke(affected(paths.toReversed())))
  expect(selected).toHaveLength(5)
  expect(new Set(selected).size).toBe(5)
})
