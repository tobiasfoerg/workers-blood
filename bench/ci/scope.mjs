import { cases } from "../workload.mjs"

export function affected(paths) {
  const routes = new Set()
  for (const path of paths) {
    // Match bloodBuild's archive roots. CI always takes its harness, example
    // binding seed and JS dependency graph from main.
    if (path !== "workspace.blood" && !/^(worker|worker_build|pkg\/(router|tracing|web_sys))\//.test(path)) continue
    if (path.endsWith(".md") || /^pkg\/web_sys\/(bench|fixtures|tests)\//.test(path)
      || /^pkg\/web_sys\/src\/\w+_tests\.blood$/.test(path)) continue
    if (/^(worker\/src\/kv\.blood|worker_build\/kv\.blood\.in)$/.test(path)) {
      for (const route of ["get", "use", "chain"]) routes.add(route)
    } else if (path === "pkg/web_sys/src/json_response.blood") {
      routes.add("json")
    } else {
      return [...cases.keys()]
    }
  }
  return [...cases.keys()].filter(id => routes.has(cases.get(id).route))
}
