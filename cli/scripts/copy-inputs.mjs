import { cpSync, mkdirSync, rmSync } from "node:fs";

const root = new URL("../", import.meta.url);
const dist = new URL("dist/", root);
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
cpSync(new URL("../runtime-ts/dist/", root), new URL("runtime/", dist), { recursive: true });
cpSync(new URL("../spec/schemas/", root), new URL("schemas/", dist), { recursive: true });
