const { createHash } = require("node:crypto");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { mkdir, open, rm } = require("node:fs/promises");
const { join } = require("node:path");

const feed = "https://shiritaibot.dev/download/";
const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function selectInstaller(manifest, current, platform, arch) {
  const { version, tag } = manifest;
  if (!stable.test(version) || (tag !== version && tag !== `v${version}`)) {
    throw new Error("Invalid stable version in the download manifest.");
  }
  const installed = current.split(".").map(BigInt);
  const difference = version.split(".").map((n, i) => BigInt(n) - installed[i]).find(n => n !== 0n);
  if (!difference || difference < 0n) return null;
  const windows = platform === "win32";
  const name = windows ? `ShiritaiBot-Setup-${version}-${arch}.exe` : `ShiritaiBot-${version}-mac-${arch}.dmg`;
  const key = `releases/${version}/${name}`;
  const file = manifest.files?.[`${windows ? "windows" : "mac"}-${arch}`];
  if (file?.name !== name || file.key !== key || !Number.isSafeInteger(file.size) || file.size <= 0 ||
      typeof file.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(file.sha256)) {
    throw new Error("Invalid installer in the download manifest.");
  }
  return { version, url: feed + key, size: file.size, sha256: file.sha256 };
}

async function download(fetch, file, path, progress) {
  const signal = AbortSignal.timeout(30 * 60_000);
  const response = await fetch(file.url, { redirect: "error", signal });
  if (!response.ok || !response.body) throw new Error(`Installer download failed (HTTP ${response.status}).`);
  const hash = createHash("sha256");
  let received = 0;
  let previous = 0;
  const output = await open(path, "wx", 0o600);
  try {
    for await (const chunk of response.body) {
      received += chunk.length;
      if (received > file.size) throw new Error("Installer exceeds its published size.");
      await output.writeFile(chunk);
      hash.update(chunk);
      const percent = Math.floor(received / file.size * 100);
      if (percent !== previous) progress(percent);
      previous = percent;
    }
  } finally {
    await output.close();
  }
  if (received !== file.size || hash.digest("hex") !== file.sha256) {
    throw new Error("Installer checksum or size did not match the download manifest.");
  }
}

async function launchWindowsInstaller(path, directory) {
  // NSIS requires /D= to be last and unquoted, including for directories containing spaces.
  const installer = spawn(path, ["/S", "--updated", "--force-run", "/D=" + directory], {
    detached: true, stdio: "ignore", windowsHide: true, windowsVerbatimArguments: true,
  });
  await once(installer, "spawn");
  installer.unref();
}

function createUpdater({ current, platform, arch, packaged, cache, fetch, notify, install }) {
  let state = { phase: "idle" };
  let candidate;
  let checking;
  const supported = packaged && stable.test(current) &&
    ((platform === "win32" && arch === "x64") || (platform === "darwin" && ["arm64", "x64"].includes(arch)));
  const path = join(cache, platform === "win32" ? "ShiritaiBot-Update.exe" : "ShiritaiBot-Update.dmg");
  const clearDownload = () => rm(path, { force: true });
  function publish(phase, percent) {
    state = { phase, version: candidate?.version, percent };
    notify(state);
    return state;
  }
  async function check() {
    if (!supported) return { phase: "manual" };
    if (checking) return checking;
    if (state.phase === "downloading" || state.phase === "installing") return state;
    publish("checking");
    checking = (async () => {
      try {
        const response = await fetch(feed + "latest.json", {
          cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) throw new Error(`Update check failed (HTTP ${response.status}).`);
        candidate = selectInstaller(await response.json(), current, platform, arch);
        return publish(candidate ? "available" : "current");
      } catch (error) {
        publish(candidate ? "available" : "idle");
        throw error;
      } finally {
        checking = undefined;
      }
    })();
    return checking;
  }
  async function apply() {
    if (state.phase !== "available" || !candidate) return;
    publish("downloading", 0);
    try {
      await mkdir(cache, { recursive: true });
      await clearDownload();
      await download(fetch, candidate, path, percent => publish("downloading", percent));
      publish("installing");
      await install(path, candidate.version);
    } catch (error) {
      try {
        await clearDownload();
      } finally {
        publish("available");
      }
      throw error;
    }
  }
  return { check, apply, clearDownload, snapshot: () => supported ? state : { phase: "manual" } };
}

module.exports = { createUpdater, launchWindowsInstaller };
