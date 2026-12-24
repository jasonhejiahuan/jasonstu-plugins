import { validateCredentialMetadata } from "./account-profile.mjs";
import { PrivateKeychain } from "./private-keychain.mjs";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  closeSync, constants, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync,
  openSync, readFileSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { isLikelyMetaSoApiKey } from "./metaso-keychain.mjs";

export const SSH_DPAPI_CODE = "WINDOWS_SSH_DPAPI_UNAVAILABLE";
export const SSH_DPAPI_MESSAGE = "Windows DPAPI could not decrypt the saved MetaSo key in this SSH session. The key remains encrypted. Check metaso_auth_status in the original Windows desktop session or use a securely provisioned METASO_API_KEY for the MCP process. Do not replace the saved key or retry automatically.";

export class CredentialStoreError extends Error {
  constructor(message, code = "CREDENTIAL_STORE_UNAVAILABLE") {
    super(message);
    this.name = "CredentialStoreError";
    this.code = code;
  }
}

function fail(message, code) {
  throw new CredentialStoreError(message, code);
}

function absoluteDirectory(value) {
  if (typeof value !== "string" || !isAbsolute(value)) {
    fail("The credential directory must be an absolute path.", "INVALID_DIRECTORY");
  }
  return resolve(value);
}

function defaultDirectory(environment) {
  if (environment.METASO_CREDENTIALS_DIR) return absoluteDirectory(environment.METASO_CREDENTIALS_DIR);
  if (environment.PLUGIN_DATA) return join(absoluteDirectory(environment.PLUGIN_DATA), "credentials");
  const codexHome = environment.CODEX_HOME
    ? absoluteDirectory(environment.CODEX_HOME)
    : join(homedir(), ".codex");
  return join(codexHome, "state", "metaso-search-neo", "credentials");
}

function statIfPresent(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    fail("The credential storage path cannot be inspected.");
  }
}

function validName(name) {
  return typeof name === "string" && name.trim().length > 0 && name.trim().length <= 20 &&
    !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name.trim()) && !/mk-[A-Za-z0-9]{16,}/.test(name);
}

function assertNoSymlinkPath(path) {
  let current = path;
  while (true) {
    const metadata = statIfPresent(current);
    // macOS exposes these root-owned system aliases even for ordinary tmpdir paths.
    const systemAlias = process.platform === "darwin" && metadata?.uid === 0 &&
      ["/var", "/tmp", "/etc"].includes(current) && current !== path;
    if (metadata?.isSymbolicLink() && !systemAlias) {
      fail("The credential storage path cannot traverse a symbolic link.", "UNSAFE_CREDENTIAL_STORAGE");
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
}

function windowsPowerShellEnvironment(extra = {}) {
  // Rebuild the selected engine's own module paths. ACL helpers need no API Key.
  const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    !["PSMODULEPATH", "METASO_API_KEY"].includes(name.toUpperCase())));
  return { ...environment, ...extra };
}

function windowsPowerShellCandidates() {
  const value = (name) => Object.entries(process.env).find(([key]) => key.toUpperCase() === name)?.[1];
  const programFiles = value("PROGRAMFILES");
  const systemRoot = value("SYSTEMROOT");
  return [...new Set([
    ...(programFiles && isAbsolute(programFiles) ? [join(programFiles, "PowerShell", "7", "pwsh.exe")] : []),
    "pwsh.exe",
    ...(systemRoot && isAbsolute(systemRoot) ? [join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")] : []),
    "powershell.exe",
  ])];
}

const fallbackWarning = "macOS Keychain unavailable. The API key is stored in a private plaintext file. Reimport when Keychain is available.";
function storageInfo(storage, fallback) {
  return { storage, encrypted: storage !== "file", ...(fallback ? { warning: fallbackWarning } : {}) };
}
export class CredentialStore {
  constructor(options = {}) {
    this.environment = options.environment ?? process.env;
    this.platform = options.platform ?? process.platform;
    this.directory = options.directory === undefined
      ? defaultDirectory(this.environment)
      : absoluteDirectory(options.directory);
    this.path = join(this.directory, "credential.json");
    this.vault = options.vault ?? new PrivateKeychain(this.directory);
    this.spawnSync = options.spawnSync ?? spawnSync;
    // Constructor injection is for native tests; no runtime-selection env option.
    this.powershellCandidates = options.powershellCandidates ?? windowsPowerShellCandidates();
    this.uid = typeof process.getuid === "function" ? process.getuid() : undefined;
  }

  dpapi(value, protect) {
    // Static script only. Neither the credential nor its ciphertext is in argv.
    const script = "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; " +
      "$s=[Console]::In.ReadToEnd(); $scope=[Security.Cryptography.DataProtectionScope]::CurrentUser; " +
      (protect
        ? "$b=[Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($s),$null,$scope); [Console]::Out.Write([Convert]::ToBase64String($b))"
        : "$data=[Convert]::FromBase64String($s); try { $b=[Security.Cryptography.ProtectedData]::Unprotect($data,$null,$scope) } " +
          "catch [System.Security.Cryptography.CryptographicException] { exit 42 }; [Console]::Out.Write([Text.Encoding]::UTF8.GetString($b))");
    const result = this.spawnSync(this.windowsPowerShell(), [
      "-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64"),
    ], { input: value, encoding: "utf8", env: windowsPowerShellEnvironment(), windowsHide: true,
      timeout: 10000, maxBuffer: 4096, stdio: ["pipe", "pipe", "ignore"] });
    // SSH markers describe the session, not its auth method or the underlying cause.
    if (!protect && result.status === 42 && (this.environment.SSH_CONNECTION || this.environment.SSH_CLIENT))
      fail(SSH_DPAPI_MESSAGE, SSH_DPAPI_CODE);
    if (result.status !== 0 || !result.stdout) fail("Windows DPAPI is unavailable.", "PROTECTED_KEY_UNAVAILABLE");
    return result.stdout;
  }

  protect(key) {
    if (this.platform === "win32") {
      const ciphertext = this.dpapi(key, true);
      if (ciphertext === key || this.dpapi(ciphertext, false) !== key) fail("DPAPI verification failed.");
      return { version: 2, storage: "windows_dpapi", ciphertext };
    }
    if (this.platform !== "darwin") return { version: 1, key };
    const id = randomBytes(16).toString("hex");
    let added = false;
    try {
      if (this.environment.METASO_DISABLE_KEYCHAIN === "true") throw new Error();
      this.vault.install();
      this.vault.run("add", id, key);
      added = true;
      if (this.vault.run("get", id) !== key) throw new Error();
      return { version: 2, storage: "macos_keychain", id };
    } catch {
      if (added) this.discard(id);
      return { version: 1, key, fallback: true };
    }
  }

  discard(id) {
    if (id) { try { this.vault.run("delete", id); } catch { /* Never roll back a published record. */ } }
  }

  unprotect(data) {
    if (data.version === 1) return data.key;
    if (data.version === 2 && !Object.hasOwn(data, "key")) {
      if (data.storage === "windows_dpapi" && this.platform === "win32" && typeof data.ciphertext === "string")
        return this.dpapi(data.ciphertext, false);
      if (data.storage === "macos_keychain" && this.platform === "darwin" &&
          this.environment.METASO_DISABLE_KEYCHAIN !== "true" && typeof data.id === "string" && /^[a-f0-9]{32}$/.test(data.id)) {
        try { return this.vault.run("get", data.id); } catch {}
      }
      fail("Protected credential unavailable. Unlock the original account or reconnect.", "PROTECTED_KEY_UNAVAILABLE");
    }
  }

  windowsSid() {
    if (this.sid) return this.sid;
    const result = this.spawnSync("whoami.exe", ["/user", "/fo", "csv", "/nh"], {
      encoding: "utf8", windowsHide: true, timeout: 10_000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const sid = String(result.stdout ?? "").match(/\bS-1-5-\d+(?:-\d+)+\b/)?.[0];
    if (result.error || result.status !== 0 || !sid) {
      fail("The current Windows account could not be identified for private credential storage.");
    }
    this.sid = sid;
    return sid;
  }

  windowsPowerShell() {
    if (this.powershellPath) return this.powershellPath;
    const script = "$ErrorActionPreference='Stop'; if($PSVersionTable.PSVersion.Major -lt 5){exit 1}; " +
      "Import-Module Microsoft.PowerShell.Security -ErrorAction Stop; " +
      "$null=Get-Command -Name Get-Acl,Set-Acl -CommandType Cmdlet -ErrorAction Stop; " +
      "[Console]::Out.Write('metaso-acl-runtime-v1')";
    for (const candidate of this.powershellCandidates) {
      const result = this.spawnSync(candidate, [
        "-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64"),
      ], {
        encoding: "utf8", windowsHide: true, timeout: 10_000,
        stdio: ["ignore", "pipe", "ignore"], env: windowsPowerShellEnvironment(),
      });
      if (!result.error && result.status === 0 && String(result.stdout ?? "").trim() === "metaso-acl-runtime-v1") {
        this.powershellPath = candidate;
        return candidate;
      }
    }
    fail("No functional PowerShell ACL runtime is available. Install or enable PowerShell 7, then retry.");
  }

  verifyWindowsAcl(paths) {
    const sid = this.windowsSid();
    // Only metadata is returned. Neither the path nor a credential is interpolated into code.
    const script = "$ErrorActionPreference='Stop'; $paths=ConvertFrom-Json -InputObject $env:METASO_ACL_TARGETS; " +
      "$s=[System.Security.Principal.SecurityIdentifier]::new($env:METASO_ACL_SID); " +
      "foreach($p in $paths){$a=Get-Acl -LiteralPath $p; " +
      "$ok=$a.AreAccessRulesProtected -and ($a.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -eq $s.Value); " +
      "$rules=@($a.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier])); " +
      "if($rules.Count -eq 0){$ok=$false}; foreach($r in $rules){if($r.IdentityReference.Value -ne $s.Value -or $r.AccessControlType -ne 'Allow'){$ok=$false}}; " +
      "if(-not $ok){exit 1}}; Write-Output 'private'";
    const result = this.spawnSync(this.windowsPowerShell(), ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], {
      encoding: "utf8", windowsHide: true, timeout: 10_000,
      stdio: ["ignore", "pipe", "ignore"],
      env: windowsPowerShellEnvironment({ METASO_ACL_TARGETS: JSON.stringify(Array.isArray(paths) ? paths : [paths]), METASO_ACL_SID: sid }),
    });
    if (result.error || result.status !== 0 || String(result.stdout ?? "").trim() !== "private") {
      fail("Credential storage must be owned by and accessible only to the current Windows account.", "UNSAFE_CREDENTIAL_STORAGE");
    }
  }

  applyWindowsAcl(path, directory) {
    const sid = this.windowsSid();
    // Callers reach this only after their own successful mkdir or exclusive open.
    // Never repair permissions on an existing user directory or credential file.
    const metadata = statIfPresent(path);
    if (!metadata || metadata.isSymbolicLink() || (directory
      ? !metadata.isDirectory() || readdirSync(path).length !== 0
      : !metadata.isFile() || metadata.nlink !== 1 || metadata.size !== 0)) {
      fail("Private Windows permissions may only be initialized on a new empty storage object.", "UNSAFE_CREDENTIAL_STORAGE");
    }
    // /inheritance:r does not remove explicit defaults (for example elevated
    // runner Administrators/SYSTEM ACEs). A new security descriptor gives this
    // fresh object exactly one current-user ACE without inheriting those grants.
    const script = "$ErrorActionPreference='Stop'; $p=$env:METASO_ACL_TARGET; " +
      "$s=[System.Security.Principal.SecurityIdentifier]::new($env:METASO_ACL_SID); " +
      "$rights=[System.Security.AccessControl.FileSystemRights]::FullControl; " +
      "$allow=[System.Security.AccessControl.AccessControlType]::Allow; " +
      "if($env:METASO_ACL_FRESH_KIND -eq 'directory'){ " +
      "$a=[System.Security.AccessControl.DirectorySecurity]::new(); " +
      "$inherit=[System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [System.Security.AccessControl.InheritanceFlags]::ObjectInherit; " +
      "$rule=[System.Security.AccessControl.FileSystemAccessRule]::new($s,$rights,$inherit,[System.Security.AccessControl.PropagationFlags]::None,$allow) " +
      "}else{ $a=[System.Security.AccessControl.FileSecurity]::new(); " +
      "$rule=[System.Security.AccessControl.FileSystemAccessRule]::new($s,$rights,$allow) }; " +
      "$a.SetAccessRuleProtection($true,$false); $a.SetOwner($s); $a.AddAccessRule($rule); " +
      "Set-Acl -LiteralPath $p -AclObject $a -ErrorAction Stop; " +
      "[Console]::Out.Write('applied')";
    // Runtime fallback is confined to the read-only probe. Never retry an ACL
    // mutation or failed verification in a different PowerShell executable.
    const result = this.spawnSync(this.windowsPowerShell(), [
      "-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64"),
    ], {
      encoding: "utf8", windowsHide: true, timeout: 10_000, stdio: ["ignore", "pipe", "ignore"],
      env: windowsPowerShellEnvironment({
        METASO_ACL_TARGET: path, METASO_ACL_TARGETS: JSON.stringify([path]),
        METASO_ACL_SID: sid, METASO_ACL_FRESH_KIND: directory ? "directory" : "file",
      }),
    });
    if (result.error || result.status !== 0 || String(result.stdout ?? "").trim() !== "applied") {
      fail("Private Windows credential permissions could not be applied.", "UNSAFE_CREDENTIAL_STORAGE");
    }
    this.verifyWindowsAcl(path);
  }

  assertPrivate(path, metadata, directory, checkWindowsAcl = true) {
    if (!metadata || metadata.isSymbolicLink() ||
      (directory ? !metadata.isDirectory() : !metadata.isFile() || metadata.nlink !== 1)) {
      fail("Credential storage cannot use links or an unexpected file type.", "UNSAFE_CREDENTIAL_STORAGE");
    }
    if (this.platform === "win32") {
      if (checkWindowsAcl) this.verifyWindowsAcl(path);
    } else if (metadata.uid !== this.uid || (metadata.mode & 0o077) !== 0) {
      fail("Credential storage must be owned by and accessible only to the current user.", "UNSAFE_CREDENTIAL_STORAGE");
    }
  }

  ensureDirectory() {
    assertNoSymlinkPath(this.directory);
    let metadata = statIfPresent(this.directory);
    if (metadata) {
      this.assertPrivate(this.directory, metadata, true);
      return this.directory;
    }
    const missing = [];
    let current = this.directory;
    while (!statIfPresent(current)) {
      missing.push(current);
      current = dirname(current);
    }
    const parent = statIfPresent(current);
    if (parent.isSymbolicLink() || !parent.isDirectory()) {
      fail("The credential directory cannot be created through a symbolic link.", "UNSAFE_CREDENTIAL_STORAGE");
    }
    try {
      for (const path of missing.reverse()) {
        let created = false;
        try {
          mkdirSync(path, { mode: 0o700 });
          created = true;
        } catch (error) {
          if (error.code !== "EEXIST") throw error;
        }
        if (created && this.platform === "win32") this.applyWindowsAcl(path, true);
        this.assertPrivate(path, statIfPresent(path), true, !created);
      }
    } catch (error) {
      if (error instanceof CredentialStoreError) throw error;
      fail("The private credential directory could not be created.");
    }
    return this.directory;
  }

  read() {
    assertNoSymlinkPath(this.directory);
    const directory = statIfPresent(this.directory);
    if (!directory) return null;
    this.assertPrivate(this.directory, directory, true, false);
    const metadata = statIfPresent(this.path);
    if (!metadata) {
      if (this.platform === "win32") this.verifyWindowsAcl(this.directory);
      return null;
    }
    this.assertPrivate(this.path, metadata, false, false);
    let descriptor;
    try {
      descriptor = openSync(this.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      const opened = fstatSync(descriptor);
      this.assertPrivate(this.path, opened, false, false);
      if (opened.dev !== metadata.dev || opened.ino !== metadata.ino || opened.size > 4096) {
        fail("The credential file changed while being opened or exceeds the permitted size.", "UNSAFE_CREDENTIAL_STORAGE");
      }
      if (this.platform === "win32") this.verifyWindowsAcl([this.directory, this.path]);
      const data = JSON.parse(readFileSync(descriptor, "utf8"));
      const key = this.unprotect(data);
      if (!isLikelyMetaSoApiKey(key) || !validName(data.name) ||
        typeof data.createdAt !== "string" || !Number.isFinite(Date.parse(data.createdAt))) {
        fail("The credential file is invalid. Run the MetaSo connection setup again.", "INVALID_CREDENTIAL");
      }
      const credentialMetadata = validateCredentialMetadata(data.metadata);
      return { key, ...storageInfo(data.version === 2 ? data.storage : "file", data.fallback === true),
        ...(data.version === 2 && data.storage === "macos_keychain" ? { id: data.id } : {}), name: data.name, createdAt: data.createdAt, ...(credentialMetadata ? { metadata: credentialMetadata } : {}) };
    } catch (error) {
      if (error instanceof CredentialStoreError) throw error;
      fail("The credential file could not be read. Run the MetaSo connection setup again.", "INVALID_CREDENTIAL");
    } finally {
      if (descriptor !== undefined) closeSync(descriptor);
    }
  }

  status() {
    const credential = this.read();
    return {
      configured: Boolean(credential),
      ...(credential ? { name: credential.name, ...(credential.metadata ? { metadata: credential.metadata } : {}) } : {}),
      path: this.path,
      ...storageInfo(credential?.storage ?? "file", Boolean(credential?.warning)),
    };
  }

  write({ key, name, metadata, replace = false } = {}) {
    try { metadata = validateCredentialMetadata(metadata); }
    catch { fail("Invalid credential metadata.", "INVALID_CREDENTIAL"); }
    if (!isLikelyMetaSoApiKey(key) || !validName(name) || typeof replace !== "boolean") {
      fail("A valid MetaSo API Key and a name of 1–20 characters without control characters or API Keys are required.", "INVALID_CREDENTIAL");
    }
    this.ensureDirectory();
    const lock = join(this.directory, ".write-lock");
    try {
      mkdirSync(lock, { mode: 0o700 });
    } catch (error) {
      if (error.code === "EEXIST") fail("Another credential write is active or an interrupted write needs inspection. See docs/auth.md#interrupted-setup-and-writes before removing .write-lock.", "CREDENTIAL_STORE_BUSY");
      fail("The credential store could not be locked.");
    }
    const temporary = join(this.directory, `.credential-${randomBytes(16).toString("hex")}.tmp`);
    let descriptor;
    let temporaryCreated = false;
    let previousId, pendingId;
    try {
      const existing = statIfPresent(this.path);
      if (existing) {
        this.assertPrivate(this.path, existing, false);
        if (!replace) fail("A MetaSo credential already exists. Explicit replacement is required.", "CREDENTIAL_EXISTS");
      }
      if (existing && this.platform === "darwin") {
        try { previousId = this.read()?.id; }
        catch (error) { if (!["INVALID_CREDENTIAL", "PROTECTED_KEY_UNAVAILABLE"].includes(error.code)) throw error; }
      }
      descriptor = openSync(temporary, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0), 0o600);
      temporaryCreated = true;
      if (this.platform === "win32") this.applyWindowsAcl(temporary, false);
      this.assertPrivate(temporary, fstatSync(descriptor), false, false);
      const createdAt = new Date().toISOString();
      const record = this.protect(key);
      pendingId = record.id;
      writeFileSync(descriptor, `${JSON.stringify({ ...record, name: name.trim(), createdAt, ...(metadata ? { metadata } : {}) })}\n`, "utf8");
      fsyncSync(descriptor);
      closeSync(descriptor);
      descriptor = undefined;
      if (replace) {
        renameSync(temporary, this.path);
        temporaryCreated = false;
      } else {
        // Hard-link publication is atomic and cannot replace an existing destination.
        linkSync(temporary, this.path);
        pendingId = undefined;
        unlinkSync(temporary);
        temporaryCreated = false;
      }
      pendingId = undefined;
      this.discard(previousId);
      if (this.platform !== "win32") {
        const directoryDescriptor = openSync(this.directory, constants.O_RDONLY);
        try { fsyncSync(directoryDescriptor); } finally { closeSync(directoryDescriptor); }
      }
      return { configured: true, name: name.trim(), createdAt, ...(metadata ? { metadata } : {}), path: this.path, ...storageInfo(record.storage ?? "file", record.fallback) };
    } catch (error) {
      if (error instanceof CredentialStoreError) throw error;
      if (error.code === "EEXIST") fail("A MetaSo credential already exists. Explicit replacement is required.", "CREDENTIAL_EXISTS");
      fail("The credential could not be stored privately.");
    } finally {
      if (descriptor !== undefined) closeSync(descriptor);
      this.discard(pendingId);
      if (temporaryCreated) {
        try { unlinkSync(temporary); } catch { /* A failed temporary write stays private. */ }
      }
      try { rmdirSync(lock); } catch { /* Never remove a lock recursively. */ }
    }
  }
}
