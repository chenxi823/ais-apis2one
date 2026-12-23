import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error("Please install Node.js 22.13 or newer.");
  process.exit(1);
}

process.chdir(fileURLToPath(new URL(".", import.meta.url)));
if (!existsSync("dist/index.js")) {
  console.error("Missing dist/index.js. Run npm ci and npm run build, or download the main branch.");
  process.exit(1);
}

if (process.platform !== "win32") process.umask(0o077);
if (!existsSync(".env") && !process.env.AUTH_KEY?.trim()) {
  const secret = () => randomBytes(32).toString("hex");
  writeFileSync(".env", `AUTH_KEY=${secret()}\nADMIN_KEY=${secret()}\n`, {
    flag: "wx",
    mode: 0o600,
  });
  console.log("Created .env. Use ADMIN_KEY to sign in and AUTH_KEY for API requests. Keep this file private.");
}

await import("./dist/index.js");
