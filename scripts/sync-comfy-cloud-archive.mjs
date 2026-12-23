#!/usr/bin/env node

import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile, access, stat } from "node:fs/promises";
import path from "node:path";

const DEFAULT_DESTINATION = "/Volumes/G-DRIVE/ComfyUI Cloud";
const BASE_URL = (process.env.COMFY_CLOUD_BASE_URL ?? "https://cloud.comfy.org").replace(/\/$/, "");
const API_KEY = process.env.COMFY_CLOUD_API_KEY ?? process.env.COMFYUI_CLOUD_API_KEY;

const args = new Set(process.argv.slice(2));
const valueFor = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
};
const destination = path.resolve(valueFor("--dest", DEFAULT_DESTINATION));
const dryRun = args.has("--dry-run");
const limit = Math.min(Math.max(Number(valueFor("--page-size", "100")), 1), 1000);
const statePath = path.join(destination, ".comfy-cloud-sync.json");

if (!API_KEY) {
  console.error("Missing COMFY_CLOUD_API_KEY (or COMFYUI_CLOUD_API_KEY).");
  process.exit(2);
}

const headers = { "X-API-Key": API_KEY };
const json = async (url) => {
  const response = await fetch(url, { headers });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}: ${url}`);
  return response.json();
};

const safeName = (name) => path.basename(name).replace(/[^a-zA-Z0-9._-]/g, "_") || "output.bin";
const outputEntries = (value, entries = []) => {
  if (!value || typeof value !== "object") return entries;
  if (Array.isArray(value)) return value.flatMap((item) => outputEntries(item, entries));
  if (typeof value.filename === "string") {
    entries.push({ filename: value.filename, subfolder: typeof value.subfolder === "string" ? value.subfolder : "", type: typeof value.type === "string" ? value.type : "output" });
  }
  for (const child of Object.values(value)) outputEntries(child, entries);
  return entries;
};
const createdAtMilliseconds = (value) => {
  const timestamp = Number(value ?? 0);
  return timestamp < 10_000_000_000 ? timestamp * 1000 : timestamp;
};
const jobIdsFromLegacyState = (state) => new Set(
  Object.values(state.files ?? {})
    .map((file) => file?.jobId)
    .filter((jobId) => typeof jobId === "string")
);

const loadState = async () => {
  try {
    const state = JSON.parse(await readFile(statePath, "utf8"));
    return { version: 2, files: state.files ?? {}, syncedJobs: state.syncedJobs ?? {}, cursor: state.cursor };
  } catch {
    return { version: 2, files: {}, syncedJobs: {}, cursor: undefined };
  }
};
const saveState = async (state) => {
  if (dryRun) return;
  const temporary = `${statePath}.tmp`;
  await writeFile(temporary, JSON.stringify(state, null, 2) + "\n");
  await rename(temporary, statePath);
};
const download = async (entry, target) => {
  const query = new URLSearchParams({ filename: entry.filename, subfolder: entry.subfolder, type: entry.type });
  const response = await fetch(`${BASE_URL}/api/view?${query}`, { headers, redirect: "manual" });
  if (response.status !== 302 && response.status !== 301) throw new Error(`Output download returned HTTP ${response.status}`);
  const signedUrl = response.headers.get("location");
  if (!signedUrl) throw new Error("Output download did not return a signed URL.");
  const fileResponse = await fetch(signedUrl);
  if (!fileResponse.ok) throw new Error(`Signed output download returned HTTP ${fileResponse.status}`);
  const bytes = Buffer.from(await fileResponse.arrayBuffer());
  const temporary = `${target}.part`;
  await writeFile(temporary, bytes);
  await rename(temporary, target);
  return { bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
};

try {
  await access(destination);
  if (!(await stat(destination)).isDirectory()) throw new Error("destination is not a directory");
} catch {
  console.error(`Destination is unavailable or not mounted: ${destination}`);
  process.exit(3);
}
const state = await loadState();
const legacyJobIds = jobIdsFromLegacyState(state);
const previousCursor = state.cursor?.createTimeMs && Array.isArray(state.cursor.jobIds)
  ? { createTimeMs: state.cursor.createTimeMs, jobIds: new Set(state.cursor.jobIds) }
  : undefined;
let nextCursor = previousCursor
  ? { createTimeMs: previousCursor.createTimeMs, jobIds: new Set(previousCursor.jobIds) }
  : undefined;
let offset = 0;
let jobsSeen = 0;
let filesDownloaded = 0;
let pages = 0;
let jobDetailsRequested = 0;
let jobsSkipped = 0;
let reachedCursor = false;

const recordCursor = (job, createTimeMs) => {
  if (!nextCursor || createTimeMs > nextCursor.createTimeMs) {
    nextCursor = { createTimeMs, jobIds: new Set([job.id]) };
  } else if (createTimeMs === nextCursor.createTimeMs) {
    nextCursor.jobIds.add(job.id);
  }
};

while (true) {
  const page = await json(`${BASE_URL}/api/jobs?status=completed&sort_by=create_time&sort_order=desc&offset=${offset}&limit=${limit}`);
  pages += 1;
  const jobs = page.jobs ?? [];
  for (const job of jobs) {
    jobsSeen += 1;
    const createTimeMs = createdAtMilliseconds(job.create_time);
    if (previousCursor && createTimeMs < previousCursor.createTimeMs) {
      reachedCursor = true;
      break;
    }
    const knownAtCursor = previousCursor
      && createTimeMs === previousCursor.createTimeMs
      && previousCursor.jobIds.has(job.id);
    if (knownAtCursor || state.syncedJobs[job.id] || legacyJobIds.has(job.id)) {
      jobsSkipped += 1;
      recordCursor(job, createTimeMs);
      continue;
    }
    jobDetailsRequested += 1;
    const details = await json(`${BASE_URL}/api/jobs/${encodeURIComponent(job.id)}`);
    for (const entry of outputEntries(details.outputs)) {
      const relative = path.join(new Date(createTimeMs).toISOString().slice(0, 10), job.id, safeName(entry.filename));
      const target = path.join(destination, relative);
      const key = `${job.id}:${entry.type}:${entry.subfolder}:${entry.filename}`;
      if (state.files[key]?.sha256) continue;
      console.log(`${dryRun ? "Would sync" : "Syncing"} ${relative}`);
      if (!dryRun) {
        await mkdir(path.dirname(target), { recursive: true });
        const result = await download(entry, target);
        state.files[key] = { ...entry, jobId: job.id, relative, ...result, syncedAt: new Date().toISOString() };
        filesDownloaded += 1;
      }
    }
    if (!dryRun) state.syncedJobs[job.id] = { createTimeMs, syncedAt: new Date().toISOString() };
    recordCursor(job, createTimeMs);
  }
  if (reachedCursor || !page.pagination?.has_more || jobs.length === 0) break;
  offset += jobs.length;
}

if (!dryRun && nextCursor) state.cursor = { createTimeMs: nextCursor.createTimeMs, jobIds: [...nextCursor.jobIds] };
await saveState(state);
console.log(`${dryRun ? "Dry run" : "Sync"} complete: ${jobsSeen} jobs checked, ${jobDetailsRequested} job details requested, ${jobsSkipped} known jobs skipped, ${filesDownloaded} new files, ${pages} page(s).`);
