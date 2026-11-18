# Diagnostic secret hygiene

**Incident (contained, 2026-11-09).** A previous investigation inspected the process environment
to check how a provider was configured and printed the expanded value of an API key into tool
output.

**Affected provider: DeepSeek Direct (`DEEPSEEK_API_KEY`).**

- The credential was present at **Process** and **User** scope (not Machine) and is also held in
  Kilo's local auth store. The key itself is **not** repeated here, in any test, or in any committed
  evidence.
- **No rotation was performed.** Rotating a production credential requires the owner's explicit
  authorization; this document records the containment, not a rotation.
- The exposure was environmental (a diagnostic command), not a provider request, a log the app
  writes, or a committed file.

## Rules for every future diagnostic

1. **Never print a whole environment.** No `JSON.stringify(process.env)`, no
   `Object.entries(process.env)`, no `Get-ChildItem Env:`, no `printenv`. Read ONE named variable
   when you must, and print only whether it is present and its length if that is material.
2. **Never print credential contents, prefixes, or suffixes.** A fragment is still a secret. Report
   the provider name and the failure cause instead.
3. **Never print authentication headers** (`Authorization`, `x-api-key`, bearer values).
4. **Redact before display.** `redactForDisplay()` (`lib/cloudModelCatalog.ts`) masks `sk-…`,
   `AIza…`, `Bearer …`, `?key=` and an exact supplied key. Provider-facing diagnostics use
   app-authored reasons (`cloudErrors.ts`), never a raw provider body.
5. **Identify by provider, not by value.** "DeepSeek Direct" is enough for the owner to act.
6. **Rotation is an owner decision.** If a key is ever exposed in a way that leaves it readable
   (a committed file, a shared log), stop and ask the owner before rotating or touching DPAPI.

## Guard

`src/renderer/tests/secretHygiene.test.ts` fails on a wholesale environment dump in any harness,
script or renderer file, and asserts the display redactor masks the key shapes it exists for.
`openRouterService` logs only presence and length, never the key.
