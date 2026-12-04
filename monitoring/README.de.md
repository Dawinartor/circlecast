# Monitoring

[English](README.md) | **Deutsch**

Monitoring der Function App mit Azure Monitor. Alle Abfragen laufen live gegen den Log-Analytics-Workspace, in den Application Insights schreibt. Es wird nichts zusätzlich gesammelt, nur genutzt, was die Function App ohnehin loggt.

| Datei | Was es ist |
| --- | --- |
| `circlecast-requests.kql` | Quelltext der Workspace-Funktion `CircleCastRequests`: jeder Request mit lesbarem Bereich (`Bereich`) und Aktion (`Aktion`) |
| `circlecast-insights.workbook.json` | Workbook „CircleCast – Insights“ mit den Tabs Überblick, Nachrichten und Betrieb |
| `alert-circlecast-health.kql` | Abfrage der Alert-Regel `alert-circlecast-health` (Aufräumen fehlt, Exceptions, Fehler im Log, Zustellung steht tagsüber) |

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

Derselbe Befehl noch einmal überschreibt die Funktion (nach Patch 51 nötig, der `health` ergänzt). Kommt in `backend/src/functions` eine Funktion dazu oder wird umbenannt, in `circlecast-requests.kql` eintragen und den Befehl erneut ausführen. Unbekannte Funktionen erscheinen trotzdem, im Bereich „Sonstiges“ mit ihrem Rohnamen.

## Health-Check

`GET /api/health` (anonym) beantwortet, ob CircleCast läuft: Table Storage und IoT Hub erreichbar, und wann die Timer `dispatch` und `cleanup` zuletzt liefen (Heartbeats in der Tabelle `State`, Zeilen `heartbeat-dispatch` und `heartbeat-cleanup`).

| Prüfung | ok | degraded | fail |
| --- | --- | --- | --- |
| `tables`, `iothub` | erreichbar | – | nicht erreichbar |
| `dispatch` | letzter Lauf höchstens 3 Min. her, oder Nachtruhe (plus 15 Min. danach) | 3–10 Min. | über 10 Min. |
| `cleanup` | letzter Lauf höchstens 26 Std. her | 26–50 Std. oder noch kein Lauf | über 50 Std. |

Statuscode 200 bei ok und degraded, 503 bei fail. Die Antwort enthält keine Geräte-IDs und keine Fehlertexte; Details landen als Warnung im Log (`Health: …`). `backend/scripts/smoke-test.mjs` nutzt ihn nach jedem Deploy (siehe `docs/RELEASE.de.md`). Der Availability Test `avail-circlecast-health` in Application Insights ruft ihn alle 15 Minuten aus West Europe auf (Statuscode 200 = Erfolg, mit Wiederholung) und alarmiert über `ag-circlecast-alerts`.

Die Admin-Seite zeigt dieselben Prüfungen: Im Tab *Übersicht* eine Kachel *Systemstatus* („Alle Dienste erreichbar“ / „Eingeschränkt“ / „Störung“, bei Problemen mit amber oder rotem Rahmen), im Tab *Wartung* jeden Dienst untereinander mit Punkt und Details: Datenbank (Table Storage), IoT Hub, Zustellung (`dispatch`, leerer Punkt in der Nachtruhe), Aufräumen (`cleanup`) und Pager. Probleme stehen zusätzlich unter *Zu tun*. Ein einzelner Pager offline färbt nur seinen eigenen Punkt; alle Pager offline zählt als Problem.

## Alerts

Beide Alert-Regeln schicken E-Mails über die Aktionsgruppe `ag-circlecast-alerts` (nur E-Mail, kein Webhook; `ag-circlecast-budget` würde die Function App stoppen).

| Regel | Prüft | Einstellungen |
| --- | --- | --- |
| `alert-circlecast-daily-cap` | Tageslimit des Workspaces erreicht (empfohlene Regel, `_LogOperation`) | stündlich, ca. 0,50 USD/Monat |
| `alert-circlecast-health` | `alert-circlecast-health.kql` | stündlich, Override query time range 2 Tage, automatisch auflösen, ca. 0,50 USD/Monat |

Health-Regel ändern: Abfrage zuerst in Logs testen (sollte keine Zeilen liefern), dann in die Condition der Regel einfügen. Aus Logs heraus nicht „Continue Editing Alert“ klicken, außer man will die Abfrage der Regel ersetzen. Das Vorschau-Diagramm im Regel-Editor kann falsche Treffer zeigen, weil die Prüfungen `now()` verwenden.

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
