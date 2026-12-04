# Monitoring

**English** | [Deutsch](README.de.md)

Monitoring of the Function App with Azure Monitor. All queries run live against the Log Analytics workspace that Application Insights writes to. Nothing is collected beyond what the Function App already logs.

| File | What it is |
| --- | --- |
| `circlecast-requests.kql` | Source of the workspace function `CircleCastRequests`: every request with a readable area (`Bereich`) and action (`Aktion`) |
| `circlecast-insights.workbook.json` | Workbook "CircleCast – Insights" with the tabs Überblick, Nachrichten and Betrieb |
| `alert-circlecast-health.kql` | Query of the alert rule `alert-circlecast-health` (cleanup missing, exceptions, errors in the log, delivery stopped during the day) |

The workbook needs the function, so create the function first.

## Function `CircleCastRequests`

Saving a function in the portal (Logs → Save → Save as function) failed with "Error code: Unknown", so it is created with the Azure CLI, e.g. in Cloud Shell (Bash):

```bash
az monitor log-analytics workspace saved-search create \
  --resource-group <WORKSPACE_RESOURCE_GROUP> \
  --workspace-name <WORKSPACE_NAME> \
  --name circlecast-requests \
  --display-name CircleCastRequests \
  --func-alias CircleCastRequests \
  --category CircleCast \
  --saved-query "$(cat monitoring/circlecast-requests.kql)"
```

Running the same command again overwrites the function (needed after Patch 51, which adds `health`). When a function is added or renamed in `backend/src/functions`, add it to `circlecast-requests.kql` and run the command again. Unknown functions still appear, under area "Sonstiges" with their raw name.

## Health check

`GET /api/health` (anonymous) answers whether CircleCast is up: Table Storage and IoT Hub reachable, and when the timers `dispatch` and `cleanup` last ran (heartbeats in the table `State`, rows `heartbeat-dispatch` and `heartbeat-cleanup`).

| Check | ok | degraded | fail |
| --- | --- | --- | --- |
| `tables`, `iothub` | reachable | – | not reachable |
| `dispatch` | last run at most 3 min ago, or quiet hours (plus 15 min after them) | 3–10 min | over 10 min |
| `cleanup` | last run at most 26 h ago | 26–50 h, or no run yet | over 50 h |

Status code 200 for ok and degraded, 503 for fail. The answer contains no device IDs or error texts; details go to the log as warnings (`Health: …`). `backend/scripts/smoke-test.mjs` uses it after every deploy (see `docs/RELEASE.md`). The availability test `avail-circlecast-health` in Application Insights calls it every 15 minutes from West Europe (status code 200 = success, retries on) and alerts through `ag-circlecast-alerts`.

The admin page shows the same checks: the tab *Übersicht* has a tile *Systemstatus* ("Alle Dienste erreichbar" / "Eingeschränkt" / "Störung", amber or red border on problems), the tab *Wartung* lists every service below the other with a dot and details: Datenbank (Table Storage), IoT Hub, Zustellung (dispatch, hollow dot during quiet hours), Aufräumen (cleanup) and Pager. Problems also appear under *Zu tun*. A single offline pager only colours its own dot; all pagers offline counts as a problem.

## Alerts

Both alert rules send e-mails through the action group `ag-circlecast-alerts` (email only, no webhook; `ag-circlecast-budget` would stop the Function App).

| Rule | Checks | Settings |
| --- | --- | --- |
| `alert-circlecast-daily-cap` | daily cap of the workspace reached (recommended rule, `_LogOperation`) | every hour, about 0.50 USD/month |
| `alert-circlecast-health` | `alert-circlecast-health.kql` | every hour, override query time range 2 days, automatically resolve, about 0.50 USD/month |

To change the health rule: test the query in Logs first (it should return no rows), then paste it into the rule's Condition. Don't use "Continue Editing Alert" from Logs unless you mean to replace the rule's query. The preview chart in the rule editor can show false hits because the checks use `now()`.

## Workbook

The file contains `<SUBSCRIPTION_ID>` instead of the real subscription ID. Replace it first:

```bash
sed 's/<SUBSCRIPTION_ID>/<your subscription id>/g' monitoring/circlecast-insights.workbook.json > /tmp/workbook.json
```

Then in the portal: Log Analytics workspace → Monitoring → Workbooks → open "CircleCast – Insights" (or **+ New**) → **Edit** → **{ }** (Advanced Editor) → replace the content with `/tmp/workbook.json` → **Apply** → **Done Editing** → **Save**.

Saving the other way round: **Edit** → **{ }** → copy the content into the file and replace the subscription ID with `<SUBSCRIPTION_ID>` again.

Notes:

- Query cells are type 3 with `"visualization"`. The newer "Add data source + visualization" cells (type 15) could not be switched to a chart; copy an existing type-3 cell instead.
- The workbook saves the current parameter values as defaults. Before saving, select the tab "Überblick" and "Last 7 days".
- Some queries read log lines (`Queued message from …`, `Cleanup done …`). Changing these texts in the backend means updating the queries.
