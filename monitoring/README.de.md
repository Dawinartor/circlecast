# Monitoring

[English](README.md) | **Deutsch**

Monitoring der Function App mit Azure Monitor. Alle Abfragen laufen live gegen den Log-Analytics-Workspace, in den Application Insights schreibt. Es wird nichts zusätzlich gesammelt, nur genutzt, was die Function App ohnehin loggt.

| Datei | Was es ist |
| --- | --- |
| `circlecast-requests.kql` | Quelltext der Workspace-Funktion `CircleCastRequests`: jeder Request mit lesbarem Bereich (`Bereich`) und Aktion (`Aktion`) |
| `circlecast-insights.workbook.json` | Workbook „CircleCast – Insights“ mit den Tabs Überblick, Nachrichten und Betrieb |

Das Workbook braucht die Funktion, also zuerst die Funktion anlegen.

## Funktion `CircleCastRequests`

Speichern im Portal (Logs → Save → Save as function) scheiterte mit „Error code: Unknown“. Deshalb wird die Funktion mit der Azure CLI angelegt, z. B. in der Cloud Shell (Bash):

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

Derselbe Befehl noch einmal überschreibt die Funktion. Kommt in `backend/src/functions` eine Funktion dazu oder wird umbenannt, in `circlecast-requests.kql` eintragen und den Befehl erneut ausführen. Unbekannte Funktionen erscheinen trotzdem, im Bereich „Sonstiges“ mit ihrem Rohnamen.

## Workbook

Die Datei enthält `<SUBSCRIPTION_ID>` statt der echten Abonnement-ID. Zuerst ersetzen:

```bash
sed 's/<SUBSCRIPTION_ID>/<deine Abonnement-ID>/g' monitoring/circlecast-insights.workbook.json > /tmp/workbook.json
```

Dann im Portal: Log-Analytics-Workspace → Monitoring → Workbooks → „CircleCast – Insights“ öffnen (oder **+ New**) → **Edit** → **{ }** (Advanced Editor) → Inhalt durch `/tmp/workbook.json` ersetzen → **Apply** → **Done Editing** → **Save**.

Umgekehrt sichern: **Edit** → **{ }** → Inhalt in die Datei kopieren und die Abonnement-ID wieder durch `<SUBSCRIPTION_ID>` ersetzen.

Hinweise:

- Abfragezellen sind Typ 3 mit `"visualization"`. Die neueren Zellen „Add data source + visualization“ (Typ 15) ließen sich nicht auf ein Diagramm umstellen; stattdessen eine vorhandene Typ-3-Zelle kopieren.
- Das Workbook speichert die aktuellen Parameterwerte als Standard. Vor dem Speichern Tab „Überblick“ und „Last 7 days“ wählen.
- Einige Abfragen lesen Log-Zeilen (`Queued message from …`, `Cleanup done …`). Wer diese Texte im Backend ändert, muss die Abfragen nachziehen.
