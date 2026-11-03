/**
 * Builds the Samsung TV (Tizen) web app into dist/tizen.
 *
 *   bun run tv:build                       # app calls Kick directly from the TV
 *   CHUTE_SERVER=http://host:3000 bun run tv:build   # app proxies through a chute server
 *   bun run tv:package                     # build + sign into a .wgt (needs Tizen Studio CLI)
 *   bun run tv:install <tv-ip>             # build + sign + install on a TV in Developer Mode
 *
 * Bun doesn't lower syntax, so the bundle is downleveled to ES2017 with tsc: Tizen 4.0 (2018 TVs)
 * runs Chromium 56.
 */
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import pkg from "../package.json";
import { renderIcon } from "./icon";

const ROOT = join(import.meta.dir, "..");
const SRC = join(ROOT, "src/tv");
const OUT = join(ROOT, "dist/tizen");
const STAGE = join(ROOT, "dist/.tizen-stage");
const SCRIPT_TAG = '<script type="module" src="./app.ts"></script>';
const VERSION_ATTR = /(<widget\b[^>]*\sversion=")[^"]*(")/;
const SDB_PORT = 26101;

const fail = (message: string): never => {
  process.stderr.write(`tv:build: ${message}\n`);
  process.exit(1);
};

const run = (cmd: string[]): void => {
  const { exitCode } = Bun.spawnSync(cmd, { cwd: ROOT, stdout: "inherit", stderr: "inherit" });
  if (exitCode !== 0) fail(`\`${cmd.join(" ")}\` exited with ${exitCode}`);
};

const escapeAttr = (value: string): string => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

const serverMeta = (): string => {
  const server = process.env.CHUTE_SERVER;
  if (!server) return "";
  if (!/^https?:\/\/[^\s]+$/.test(server)) fail(`CHUTE_SERVER must be an http(s) URL, got "${server}"`);
  return `\n    <meta name="chute-server" content="${escapeAttr(server)}" />`;
};

const bundle = async (): Promise<void> => {
  const result = await Bun.build({
    entrypoints: [join(SRC, "app.ts")],
    outdir: STAGE,
    target: "browser",
    format: "iife",
    minify: true,
  });
  if (!result.success) fail(result.logs.map(String).join("\n"));
  // Run tsc's launcher with Bun itself: its `#!/usr/bin/env node` shebang would require Node.
  run([process.execPath, join(ROOT, "node_modules/.bin/tsc"), "--ignoreConfig", "--allowJs", "--noCheck", "--skipLibCheck", "--target", "es2017",
    "--outDir", OUT, join(STAGE, "app.js")]);
};

const writeHtml = async (): Promise<void> => {
  const html = await Bun.file(join(SRC, "index.html")).text();
  if (!html.includes(SCRIPT_TAG)) fail(`src/tv/index.html no longer contains ${SCRIPT_TAG}`);
  const out = html
    .replace(SCRIPT_TAG, '<script src="app.js"></script>') // classic script: no ES modules on old Tizen
    .replace('<meta charset="utf-8" />', `<meta charset="utf-8" />${serverMeta()}`);
  await Bun.write(join(OUT, "index.html"), out);
};

/** The TV app's version follows package.json (Tizen wants x.y.z). */
const writeConfig = async (): Promise<void> => {
  const xml = await Bun.file(join(SRC, "config.xml")).text();
  if (!VERSION_ATTR.test(xml)) fail("src/tv/config.xml has no <widget version=\"…\">");
  await Bun.write(join(OUT, "config.xml"), xml.replace(VERSION_ATTR, `$1${pkg.version}$2`));
};

const build = async (): Promise<void> => {
  await rm(OUT, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });
  await bundle();
  await rm(STAGE, { recursive: true, force: true });
  await writeHtml();
  await Bun.write(join(OUT, "styles.css"), Bun.file(join(SRC, "styles.css")));
  await writeConfig();
  await Bun.write(join(OUT, "icon.png"), renderIcon());
  process.stdout.write(`tv:build: wrote ${OUT} (${process.env.CHUTE_SERVER ? `proxy: ${process.env.CHUTE_SERVER}` : "direct to Kick"})\n`);
};


const requireCli = (name: string): void => {
  if (!Bun.which(name)) fail(`\`${name}\` not found — install Tizen Studio and add tizen-studio/tools and tizen-studio/tools/ide/bin to PATH`);
};

/** `--install <tv-ip>` (optionally `<ip>:<port>`), or null when not installing. */
const installTarget = (): string | null => {
  const i = process.argv.indexOf("--install");
  if (i === -1) return null;
  const tv = process.argv[i + 1];
  if (!tv || tv.startsWith("-")) return fail("usage: bun run tv:install <tv-ip>");
  return tv.includes(":") ? tv : `${tv}:${SDB_PORT}`;
};

const tv = installTarget(); // validate args before building
await build();

if (tv || process.argv.includes("--package")) {
  requireCli("tizen");
  run(["tizen", "package", "-t", "wgt", "-s", process.env.TIZEN_PROFILE ?? "chute", "--", OUT]);
}

if (tv) {
  requireCli("sdb");
  run(["sdb", "connect", tv]);
  run(["tizen", "install", "-n", "chute.wgt", "-s", tv, "--", OUT]);
}
