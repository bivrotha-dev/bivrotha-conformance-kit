# @bivrotha/conformance

The conformance kit for Bivrotha clients: the versioned fixtures every official SDK is tested with, and a runner that checks any client, in any language, against them. Write a driver of about thirty lines for your client; the runner starts a local mock of the edge, drives the driver through the cases, and compares what reached the edge with what the case expects.

```
npm i -D @bivrotha/conformance
npx bivrotha-conformance run --section server --driver 'python3 my_driver.py'
```

```
  ok       consent denied by default sends nothing
  FAILED   purpose outside granted set is dropped
           expected 0 request(s) to the edge, saw 1
           requests the edge saw:
             1. POST /v1/events -> 200 {"eventId":"0193…","eventName":"x","purposes":["PURPOSE_ADVERTISING"]}
bivrotha-conformance server, fixtures 1.0.0: 6 passed, 1 failed, 0 skipped
```

The exit code is 0 when every case passes, 1 when a case fails and 2 for a usage or setup error. Cases a driver cannot run (it lacks an ability the case needs) are skipped, and do not fail the run.

## Sections

| `--section` | Client                                                                          | Cases                                |
| ----------- | ------------------------------------------------------------------------------- | ------------------------------------ |
| `server`    | Server SDKs: authenticated, consent-gated `track`, `batch`, `identify`, retries | `fixtures/conformance.json` `server` |
| `browser`   | Browser SDK: nothing sent or stored before consent                              | `browser`                            |
| `mobile`    | Mobile SDKs: queue, restart, offline, flush timer                               | `mobile`                             |

`npx bivrotha-conformance list --section server` prints the case names; `--case <name>` runs one.

## The driver protocol

The runner starts your command once per case with these environment variables: `BIVROTHA_ENDPOINT` (the mock edge), `BIVROTHA_PROPERTY` (public key), `BIVROTHA_SECRET` and `BIVROTHA_KEY` (secret), `BIVROTHA_SECTION`, `BIVROTHA_CASE`. It writes one JSON step per line on stdin and reads one JSON reply per line on stdout. What the driver writes to stderr is shown when it exits or stops answering.

| Step       | Fields                                                                     | Meaning                                                                                                                                                                                                      |
| ---------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `consent`  | `state`                                                                    | The client is given this consent (a list of purposes for `server`; `granted`, `denied` or `unknown` for `browser` and `mobile`). Configure the client lazily: the first step that needs a client creates it. |
| `track`    | `name`, `props`, `subject`, `purpose` (`server`); `name`, `times` (client) | Send an event.                                                                                                                                                                                               |
| `batch`    | `events: [{event, purpose}]`                                               | Send a batch (server).                                                                                                                                                                                       |
| `identify` | `accountId`, `contact`                                                     | Identify (server).                                                                                                                                                                                           |
| `flush`    |                                                                            | Send what is queued.                                                                                                                                                                                         |
| `restart`  |                                                                            | Stop the client and start a new one on the same storage.                                                                                                                                                     |
| `advance`  | `ms`                                                                       | Move the client's clock; only sent to drivers started with `--ability timer`.                                                                                                                                |
| `storage`  |                                                                            | Report what the client keeps.                                                                                                                                                                                |

The reply is `{"ok": true}`. A `storage` reply adds `storageEmpty`, `queueEmpty` and `errors` (the `kind` of each error the client handed to its error callback). When the client reports an error for a step, reply `{"ok": false, "error": {"status": 400, "message": "…"}}`. A step the client cannot do is `{"ok": false, "error": {"kind": "unsupported"}}`, and the case is reported as failed with the step named. The network states in the cases (`net`: `ok`, `offline`, `503`) are the runner's: it changes how the mock edge answers; the driver sees only failed requests.

`drivers/node.mjs` (for `@bivrotha/node`), `drivers/js.mjs` (for `@bivrotha/sdk` under happy-dom) and `drivers/example.py` (a toy client in Python, standard library only) are working examples; copy the one closest to your language.

## Against the real edge

```
BIVROTHA_LIVE_PROPERTY=… BIVROTHA_LIVE_SECRET=… \
  npx bivrotha-conformance run --section server --driver '…' --live
```

`--live` runs only the cases marked `live` (the ones that do not script the edge's answers), sends through a recording proxy to a sandbox property (`--endpoint`, default `https://edge.bivrotha.com`) and then checks each event with `GET /v1/events/{id}`: its status must be `test`. Use a sandbox property: it sends real requests.

## Versions

`fixtures/conformance.json` has a `version`. A new case, or a case that gets stricter, bumps the minor version; a case that changes meaning, or a protocol step that is renamed or removed, bumps the major version. The npm package version is separate and follows the package's own changes. The same files are published as static files for runtimes that do not use npm:

- `https://bivrotha.com/schemas/conformance/<version>/conformance.json` (and `conformance.schema.json`, `envelope.json`, `flags-v2-vectors.json`)
- `https://bivrotha.com/schemas/conformance/latest/…`, and as assets of each GitHub release of this package.

`conformance.schema.json` is the JSON Schema of the file. The full protocol, a worked Python driver and how to run it in CI are in the [conformance guide](https://bivrotha.com/docs/sdk-conformance).

## Reporters

`--reporter text` (default), `json` (the whole report) or `junit` (XML for CI).

## License

Apache-2.0.

Found a problem with this package or its docs? [Open an issue](https://github.com/bivrotha-dev/bivrotha-conformance-kit/issues/new?template=sdk.yml).
