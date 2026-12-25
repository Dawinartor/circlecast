# Monitoring

**English** | [Deutsch](README.de.md)

Monitoring of the Function App with Azure Monitor. All queries run live against the Log Analytics workspace that Application Insights writes to. Nothing is collected beyond what the Function App already logs.

| File | What it is |
| --- | --- |
| `circlecast-requests.kql` | Source of the workspace function `CircleCastRequests`: every request with a readable area (`Bereich`) and action (`Aktion`) |
| `circlecast-insights.workbook.json` | Workbook "CircleCast – Insights" with the tabs Überblick, Nachrichten and Betrieb (with the IoT Hub usage) |
| `alert-circlecast-health.kql` | Query of the alert rule `alert-circlecast-health` (cleanup missing, exceptions, errors in the log, delivery stopped during the day) |

The workbook needs the function, so create the function first.

## Function `CircleCastRequests`

Saving a function in the portal (Logs → Save → Save as function) failed with "Error code: Unknown", so it is created with the Azure CLI, from the repo folder: on your own computer (`az login` first) or in Cloud Shell (Bash) after cloning the repo there. Cloud Shell without storage forgets the clone when it closes. `test -s` stops the command if the file is not there; without it, `az` saves an empty function, and every query on it fails with "Body of the callable expression cannot be empty".

```bash
test -s monitoring/circlecast-requests.kql && az monitor log-analytics workspace saved-search create \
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

The operator page shows the same checks: the tab *Übersicht* has a tile *Systemstatus* ("Alle Dienste erreichbar" / "Eingeschränkt" / "Störung", amber or red border on problems), the tab *System* lists every service below the other with a dot and details: Datenbank (Table Storage), IoT Hub, Zustellung (dispatch, hollow dot during quiet hours), Aufräumen (cleanup) and Pager. Problems also appear under *Zu tun*. A single offline pager only colours its own dot; all pagers offline counts as a problem.

## Alerts

All alert rules send e-mails through the action group `ag-circlecast-alerts` (email only, no webhook; `ag-circlecast-budget` would stop the Function App).

| Rule | Checks | Settings |
| --- | --- | --- |
| `alert-circlecast-daily-cap` | daily cap of the workspace reached (recommended rule, `_LogOperation`) | every hour, about 0.50 USD/month |
| `alert-circlecast-health` | `alert-circlecast-health.kql` | every hour, override query time range 2 days, automatically resolve, about 0.50 USD/month |
| `alert-circlecast-iothub-quota` | IoT Hub used more than 6,000 of its 8,000 daily messages (metric alert, see below) | every hour, lookback 1 hour |

To change the health rule: test the query in Logs first (it should return no rows), then paste it into the rule's Condition. Don't use "Continue Editing Alert" from Logs unless you mean to replace the rule's query. The preview chart in the rule editor can show false hits because the checks use `now()`.

### IoT Hub quota

`alert-circlecast-iothub-quota` is a metric alert on the IoT Hub itself: it fires when **Total number of messages used** (`dailyMessageQuotaUsed`, Maximum) goes above 6,000 of the free tier's 8,000 a day, before the hub throttles. Metric alerts don't need the Log Analytics workspace and are much cheaper than log alerts. Create it once with the Azure CLI (the action group may sit in another resource group, so use its ID):

```bash
HUB_ID=$(az iot hub show --name <iot-hub> --query id -o tsv)
AG_ID=$(az monitor action-group list --query "[?name=='ag-circlecast-alerts'].id" -o tsv)
az monitor metrics alert create --name alert-circlecast-iothub-quota --resource-group rg-pager-dev-gwc-001 \
  --scopes "$HUB_ID" --condition "max dailyMessageQuotaUsed > 6000" \
  --window-size 1h --evaluation-frequency 1h --severity 2 --action "$AG_ID" \
  --description "IoT Hub: more than 6,000 of 8,000 messages used today"
```

Or in the portal: IoT Hub → Monitoring → **Alerts** → **Create** → **Alert rule** → signal **Total number of messages used**, aggregation **Maximum**, operator **Greater than**, threshold **6000**, check every **1 hour**, lookback **1 hour** → action group `ag-circlecast-alerts`.

**Per circle:** the backend also counts the units its deliveries cause per circle and UTC day (table `Throttle`, partition `iot`, rows `<date>-<circle>`, `system` for what belongs to no circle, kept 7 days). Only cloud-to-device messages and `lastMessage` twin updates are counted (one unit per started 0.5 KB); reconnects, twin reads and queries and other twin updates are not. The metric above stays the real total.

### Cost of a circle message

Every circle message goes to each pager twice today: as cloud-to-device message (shown at once) and as desired property `lastMessage` in the twin (for pagers that were off longer than IoT Hub keeps the message). `backend/scripts/iot-cost-test.mjs` measures what each path costs, with the same functions `dispatch` uses, sending test messages to **one** test pager:

```bash
cd backend
export IOTHUB_HOST=<iot-hub>.azure-devices.net    # az login first; needs "IoT Hub Data Contributor" on the hub
node scripts/iot-cost-test.mjs <deviceId> c2d     # 1. pager on
node scripts/iot-cost-test.mjs <deviceId> twin    # 2. pager off (only the update itself)
node scripts/iot-cost-test.mjs <deviceId> twin    # 3. pager on (update + notification to the pager)
node scripts/iot-cost-test.mjs <deviceId> restore # afterwards: the real last message again
```

- Turn the second test pager off, so it doesn't add reconnects. Leave about 10 minutes between the runs and avoid the full hour (token renewal).
- The first run saves the pager's real last message (one twin read) and waits 60 s, so that read is outside the measured window.
- Each run prints its time window and an `az monitor metrics list` command. Compare per window: **Total number of messages used** (`dailyMessageQuotaUsed`, difference of the maximum), **C2D messages delivered** (`c2d.commands.egress.complete.success`), **Successful twin updates from back end** (`c2d.twin.update.success`) and **Successful twin reads from devices** (`d2c.twin.read.success`, should stay 0). The tab "Betrieb" of the workbook shows the same metrics.
- Run 1 + run 3 = what a message costs per pager today. Run 3 alone = the cost with delivery only through the twin (app setting `TWIN_ONLY`, from firmware v0.6.0), so that saves about run 1. Run 3 minus run 2 shows whether the notification to a connected pager is counted extra; if it is about 0, a message costs one unit per pager instead of two.
- `restore` sends the saved message again with a new ID (the pager shows it as newest, its retention period starts again).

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
- The tab "Betrieb" starts with the section **IoT Hub**: daily usage against the 8,000 (highest value per day and per hour), who uses it (twin reads from back end and devices, twin queries, twin updates, C2D messages, direct methods, per hour) and the average size per operation (512 bytes = 1 unit). These charts read the hub's platform metrics directly, no diagnostic setting or Log Analytics needed. The parameter **IoT Hub** picks the first IoT hub you can see (Resource Graph), so no hub name is stored in the file. The charts count operations, not 0.5 KB blocks.
