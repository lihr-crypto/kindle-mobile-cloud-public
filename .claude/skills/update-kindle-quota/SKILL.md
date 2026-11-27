---
name: update-kindle-quota
description: Read the account's Claude plan usage (5-hour and weekly) from the Claude desktop app and push it to the Kindle dashboard's Claude quota source. Use when the user says 更新 Kindle 额度, 刷新 Claude 额度, or runs /update-kindle-quota, and in the scheduled refresh task.
---

# Update the Kindle dashboard's Claude quota

The dashboard shows either Codex or Claude quota (phone → 设置 → AI 额度来源). Codex is read automatically on the Mac. Claude has no command that can be polled in the background, so this skill takes a snapshot of the usage card and pushes it.

1. Call the `get_usage` tool (`mcp__ccd_session_mgmt__get_usage`; load it with ToolSearch first if it is only listed by name). Its `plan` holds the 5-hour and weekly windows. If `plan.status` is not `ok`, tell the user why and stop.
2. From the repository root, pipe the result to the pusher on standard input. Paste the numbers exactly as returned:

   ```sh
   node scripts/push-claude-usage.mjs <<'JSON'
   {"plan": { ...the plan object from get_usage... }}
   JSON
   ```

   The script reads the collector credential from `~/Library/Application Support/PapercalDashboard/collector-config.json` itself. Never print or open that file.
3. Report the line the script prints (the two used percentages and the time). If it fails, report its error message as is. A partial reading is never pushed.

Notes
- The reading is a snapshot. It stays on the dashboard, labelled "截至 …", until the next push, and is hidden after 12 hours.
- Each run costs a little of the user's own quota. Do not loop or repeat it.
