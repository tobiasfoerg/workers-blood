import { expect, test } from "vite-plus/test"
import { affected, smoke } from "../../../bench/ci/scope.mjs"
import { bloodsDependencies, webNamespace } from "../../../bench/bloods.mjs"

test("locked Workers must declare exactly one Git web_sys dependency", () => {
  const old = 'Dep { name: "web_api", caps: [] }'
  const current = 'Dep { name: "web_sys", source: .Git { } }'
  expect(webNamespace(old, false)).toBe("web_api")
  expect(webNamespace(current, true)).toBe("web_sys")
  expect(() => webNamespace(current, false)).toThrow()
  for (const bad of [
    "",
    old,
    "// " + current,
    'Dep { name: "web_sys" }',
    current + current,
    current + old,
  ]) {
    expect(() => webNamespace(bad, true)).toThrow()
  }
})

test("the Blood lock selects all routes and pins both fixture dependencies", () => {
  expect(affected(["package.lock"])).toEqual(affected(["workspace.blood"]))
  const pin = `commit: "${"a".repeat(40)}"`
  const deps = bloodsDependencies(`${pin}\n${pin}`)
  for (const [index, name] of ["web_sys", "router"].entries()) {
    expect(deps[index]).toContain(
      `url: "https://github.com/tobiasfoerg/bloods.git", rev: "${"a".repeat(40)}", path: "pkg/${name}"`,
    )
    expect(deps[index]).toContain("caps: []")
  }
  for (const lock of [pin, `${pin}\ncommit: "main"`, `${pin}\ncommit: "${"b".repeat(40)}"`]) {
    expect(() => bloodsDependencies(lock)).toThrow(/immutable commit/)
  }
})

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
