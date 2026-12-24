import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, linkSync, lstatSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const env = { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" };
const source = fileURLToPath(new URL("./keychain-helper.m", import.meta.url));

// Keep a single executable across marketplace upgrades. The login keychain
// associates its default application ACL with the executable that added the item.
export class PrivateKeychain {
  constructor(directory) {
    this.path = join(directory, "metaso-keychain-v1");
  }

  install() {
    try { lstatSync(this.path); return; }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    const temp = this.path + "." + randomBytes(12).toString("hex");
    try {
      if (spawnSync("/usr/bin/xcode-select", ["-p"], { env, stdio: "ignore" }).status !== 0)
        throw new Error("Developer tools unavailable");
      const build = spawnSync("/usr/bin/xcrun", ["clang", "-fobjc-arc", "-O2", source,
        "-framework", "Foundation", "-framework", "LocalAuthentication", "-framework", "Security",
        "-o", temp], { env, timeout: 60000, stdio: "ignore" });
      if (build.status !== 0) throw new Error("Keychain helper build failed");
      chmodSync(temp, 0o700);
      linkSync(temp, this.path);
    } finally {
      try { unlinkSync(temp); } catch {}
    }
  }

  run(action, id, input = "") {
    const file = lstatSync(this.path);
    if (!file.isFile() || file.uid !== process.getuid() || (file.mode & 0o077) || file.nlink !== 1)
      throw new Error("Unsafe Keychain helper");
    const result = spawnSync(this.path, [action, id], {
      input, env, encoding: "utf8", timeout: 5000, maxBuffer: 1024, stdio: ["pipe", "pipe", "ignore"],
    });
    if (result.status !== 0) throw new Error("Silent Keychain operation unavailable");
    return result.stdout;
  }
}
