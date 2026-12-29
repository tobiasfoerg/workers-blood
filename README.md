# workers-blood

> **Experimental · unstable · incomplete · not production-ready.**
> This first commit is a design outline. No SDK code or runtime support yet.

The goal is to make every [Cloudflare Workers binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/)
available through a typed [Blood](https://github.com/anomalyco/blood) API.
[workers-rs](https://github.com/cloudflare/workers-rs) is a reference for
coverage. Binding types and application logic belong in Blood. Any future
host glue needs a demonstrated runtime requirement.

## Roadmap

1. Inventory binding families and build a local Fetch example with Blood
   0.0.26. A handler will read text from a named KV namespace and distinguish
   an empty value, a missing key, and a failed read. Check that the compiler
   rejects the wrong binding type.
2. Investigate how a Workers host can invoke Blood and complete asynchronous
   KV reads. Run the same cases across that boundary before claiming runtime
   support.
3. Expand binding coverage one operation at a time. Track declarations,
   native fixture tests, runtime integration and hosted verification separately.

The first example will use synthetic data. It will require no account,
credentials or deployment.
