# Node logging bridge examples

From `sdk-node/`, run `npm ci` and `npm run build`. The fixtures accept an
explicit local fake gateway URL and use only a dummy ingest key:

```sh
node examples/console.mjs http://127.0.0.1:<port>
node examples/pino.mjs http://127.0.0.1:<port>
node examples/winston.cjs http://127.0.0.1:<port>
```

`npm test` starts the repository's fake gateway on an ephemeral loopback port,
launches each application and checks the exact records received over HTTP.
The apps also retain their normal local console output.
