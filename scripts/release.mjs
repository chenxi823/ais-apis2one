import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const read = path => readFileSync(path, "utf8");
const pkg = JSON.parse(read("package.json"));
const output = "release";
// Always start with an empty directory. Never package a running instance or its data.
mkdirSync(output);
for (const file of [
  ".env.example", ".gitattributes", "README.md", "LICENSE", "start.cmd", "start.mjs",
  "compose.yaml", "deploy/ais-apis2one.service", "deploy/Caddyfile.example",
  "deploy/nginx.conf.example", "docs/deploy-linux.md",
]) {
  const target = join(output, file);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(file, target);
}

const write = (file, content) => writeFileSync(join(output, file), content);
write(".gitignore", read(".gitignore").replace(/^dist\/\r?\n/m, ""));
write(".dockerignore", "**\n!dist/\n!dist/index.js\n!THIRD_PARTY_NOTICES.md\n!LICENSE\n");
copyFileSync("scripts/Dockerfile.runtime", join(output, "Dockerfile"));
write("package.json", JSON.stringify({
  name: pkg.name,
  version: pkg.version,
  private: true,
  description: pkg.description,
  engines: pkg.engines,
  main: pkg.main,
  type: "commonjs",
  scripts: { start: pkg.scripts.start },
  license: pkg.license,
}, null, 2) + "\n");

const licenses = Object.keys(pkg.dependencies).map(name => {
  const dir = join("node_modules", name);
  const { version } = JSON.parse(read(join(dir, "package.json")));
  return [name + " " + version, read(join(dir, "LICENSE"))];
});
licenses.push(["undici / Web Fetch", read("node_modules/undici/lib/web/fetch/LICENSE")]);
write("THIRD_PARTY_NOTICES.md", "# Third-party notices\n\n" +
  licenses.map(([name, license]) => "## " + name + "\n\n" + license.trim() + "\n").join("\n"));

await build({
  entryPoints: ["src/index.ts"],
  outfile: join(output, pkg.main),
  platform: "node",
  target: "node22.13",
  format: "cjs",
  bundle: true,
  charset: "utf8",
  minify: true,
  keepNames: true,
  legalComments: "inline",
  logLevel: "info",
});
