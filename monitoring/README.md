# Monitoring

**English** | [Deutsch](README.de.md)

Monitoring of the Function App with Azure Monitor. All queries run live against the Log Analytics workspace that Application Insights writes to. Nothing is collected beyond what the Function App already logs.

| File | What it is |
| --- | --- |
| `circlecast-requests.kql` | Source of the workspace function `CircleCastRequests`: every request with a readable area (`Bereich`) and action (`Aktion`) |
| `circlecast-insights.workbook.json` | Workbook "CircleCast – Insights" with the tabs Überblick, Nachrichten and Betrieb |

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

Running the same command again overwrites the function. When a function is added or renamed in `backend/src/functions`, add it to `circlecast-requests.kql` and run the command again. Unknown functions still appear, under area "Sonstiges" with their raw name.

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
