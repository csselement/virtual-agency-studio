# ComfyUI Cloud archive sync

The archive sync copies completed Comfy Cloud job outputs into:

`/Volumes/G-DRIVE/ComfyUI Cloud/YYYY-MM-DD/<job-id>/`

It is incremental and safe to run repeatedly. A manifest at `.comfy-cloud-sync.json` records each synced output by job and SHA-256, plus a completed-job cursor. After the first full run, the sync lists newest jobs first and stops at that cursor; already-recorded jobs never trigger a full job-details request. The source archive is never deleted or modified.

## First run

Create the destination folder on the mounted drive first, then create a Comfy Cloud API key and test without downloading:

```bash
export COMFY_CLOUD_API_KEY='...'
npm run sync:comfy-archive -- --dry-run
```

If the preview is correct, run:

```bash
npm run sync:comfy-archive
```

Use `--dest /some/other/folder` for a different mounted volume. `--page-size 250` can reduce API requests.

## Automatic macOS scheduling

Run `crontab -e` and add a six-hour sync (keep the API key in the shell environment used to launch it, or use a Keychain-backed wrapper):

```cron
0 */6 * * * cd '/path/to/virtual-agency-studio' && /usr/bin/env COMFY_CLOUD_API_KEY='YOUR_KEY' /usr/local/bin/npm run sync:comfy-archive >> '/Volumes/G-DRIVE/ComfyUI Cloud/sync.log' 2>&1
```

Keep the drive mounted. If it is unavailable, the command fails before writing outside the configured destination.
