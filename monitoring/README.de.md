# Monitoring

[English](README.md) | **Deutsch**

Monitoring der Function App mit Azure Monitor. Alle Abfragen laufen live gegen den Log-Analytics-Workspace, in den Application Insights schreibt. Es wird nichts zusätzlich gesammelt, nur genutzt, was die Function App ohnehin loggt.

| Datei | Was es ist |
| --- | --- |
| `circlecast-requests.kql` | Quelltext der Workspace-Funktion `CircleCastRequests`: jeder Request mit lesbarem Bereich (`Bereich`) und Aktion (`Aktion`) |
| `circlecast-insights.workbook.json` | Workbook „CircleCast – Insights“ mit den Tabs Überblick, Nachrichten und Betrieb (mit dem IoT-Hub-Verbrauch) |
| `alert-circlecast-health.kql` | Abfrage der Alert-Regel `alert-circlecast-health` (Aufräumen fehlt, Exceptions, Fehler im Log, Zustellung steht tagsüber) |

Das Workbook braucht die Funktion, also zuerst die Funktion anlegen.

## Funktion `CircleCastRequests`

Speichern im Portal (Logs → Save → Save as function) scheiterte mit „Error code: Unknown“. Deshalb wird die Funktion mit der Azure CLI angelegt, im Repo-Ordner: am eigenen Rechner (vorher `az login`) oder in der Cloud Shell (Bash), nachdem das Repo dort geklont ist. Die Cloud Shell ohne Speicher vergisst den Klon beim Schließen. `test -s` bricht ab, wenn die Datei fehlt; ohne das speichert `az` eine leere Funktion, und jede Abfrage darauf scheitert mit „Body of the callable expression cannot be empty“.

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

Derselbe Befehl noch einmal überschreibt die Funktion (nach Patch 51 nötig, der `health` ergänzt). Kommt in `backend/src/functions` eine Funktion dazu oder wird umbenannt, in `circlecast-requests.kql` eintragen und den Befehl erneut ausführen. Unbekannte Funktionen erscheinen trotzdem, im Bereich „Sonstiges“ mit ihrem Rohnamen.

## Health-Check

`GET /api/health` (anonym) beantwortet, ob CircleCast läuft: Table Storage und IoT Hub erreichbar, und wann die Timer `dispatch` und `cleanup` zuletzt liefen (Heartbeats in der Tabelle `State`, Zeilen `heartbeat-dispatch` und `heartbeat-cleanup`).

| Prüfung | ok | degraded | fail |
| --- | --- | --- | --- |
| `tables`, `iothub` | erreichbar | – | nicht erreichbar |
| `dispatch` | letzter Lauf höchstens 3 Min. her, oder Nachtruhe (plus 15 Min. danach) | 3–10 Min. | über 10 Min. |
| `cleanup` | letzter Lauf höchstens 26 Std. her | 26–50 Std. oder noch kein Lauf | über 50 Std. |

Statuscode 200 bei ok und degraded, 503 bei fail. Die Antwort enthält keine Geräte-IDs und keine Fehlertexte; Details landen als Warnung im Log (`Health: …`). `backend/scripts/smoke-test.mjs` nutzt ihn nach jedem Deploy (siehe `docs/RELEASE.de.md`). Der Availability Test `avail-circlecast-health` in Application Insights ruft ihn alle 15 Minuten aus West Europe auf (Statuscode 200 = Erfolg, mit Wiederholung) und alarmiert über `ag-circlecast-alerts`.

Die Betreiber-Seite zeigt dieselben Prüfungen: Im Tab *Übersicht* eine Kachel *Systemstatus* („Alle Dienste erreichbar“ / „Eingeschränkt“ / „Störung“, bei Problemen mit amber oder rotem Rahmen), im Tab *System* jeden Dienst untereinander mit Punkt und Details: Datenbank (Table Storage), IoT Hub, Zustellung (`dispatch`, leerer Punkt in der Nachtruhe), Aufräumen (`cleanup`) und Pager. Probleme stehen zusätzlich unter *Zu tun*. Ein einzelner Pager offline färbt nur seinen eigenen Punkt; alle Pager offline zählt als Problem.

## Alerts

Alle Alert-Regeln schicken E-Mails über die Aktionsgruppe `ag-circlecast-alerts` (nur E-Mail, kein Webhook; `ag-circlecast-budget` würde die Function App stoppen).

| Regel | Prüft | Einstellungen |
| --- | --- | --- |
| `alert-circlecast-daily-cap` | Tageslimit des Workspaces erreicht (empfohlene Regel, `_LogOperation`) | stündlich, ca. 0,50 USD/Monat |
| `alert-circlecast-health` | `alert-circlecast-health.kql` | stündlich, Override query time range 2 Tage, automatisch auflösen, ca. 0,50 USD/Monat |
| `alert-circlecast-iothub-quota` | IoT Hub hat mehr als 6.000 seiner 8.000 Messages pro Tag verbraucht (Metrik-Alert, siehe unten) | stündlich, Lookback 1 Stunde |

Health-Regel ändern: Abfrage zuerst in Logs testen (sollte keine Zeilen liefern), dann in die Condition der Regel einfügen. Aus Logs heraus nicht „Continue Editing Alert“ klicken, außer man will die Abfrage der Regel ersetzen. Das Vorschau-Diagramm im Regel-Editor kann falsche Treffer zeigen, weil die Prüfungen `now()` verwenden.

### IoT-Hub-Kontingent

`alert-circlecast-iothub-quota` ist ein Metrik-Alert direkt auf dem IoT Hub: Er meldet sich, wenn **Total number of messages used** (`dailyMessageQuotaUsed`, Maximum) über 6.000 der 8.000 Einheiten pro Tag im Free Tier steigt, bevor der Hub drosselt. Metrik-Alerts brauchen den Log-Analytics-Workspace nicht und sind deutlich günstiger als Log-Alerts. Einmal mit der Azure CLI anlegen (die Aktionsgruppe kann in einer anderen Ressourcengruppe liegen, deshalb über ihre ID):

```bash
HUB_ID=$(az iot hub show --name <iot-hub> --query id -o tsv)
AG_ID=$(az monitor action-group list --query "[?name=='ag-circlecast-alerts'].id" -o tsv)
az monitor metrics alert create --name alert-circlecast-iothub-quota --resource-group rg-pager-dev-gwc-001 \
  --scopes "$HUB_ID" --condition "max dailyMessageQuotaUsed > 6000" \
  --window-size 1h --evaluation-frequency 1h --severity 2 --action "$AG_ID" \
  --description "IoT Hub: mehr als 6.000 von 8.000 Messages heute verbraucht"
```

Oder im Portal: IoT Hub → Monitoring → **Alerts** → **Create** → **Alert rule** → Signal **Total number of messages used**, Aggregation **Maximum**, Operator **Greater than**, Schwelle **6000**, Prüfung alle **1 hour**, Lookback **1 hour** → Aktionsgruppe `ag-circlecast-alerts`.

**Pro Circle:** Das Backend zählt zusätzlich die Einheiten, die seine Zustellungen verursachen, pro Circle und UTC-Tag (Tabelle `Throttle`, Partition `iot`, Zeilen `<Datum>-<Circle>`, `system` für alles ohne Circle, 7 Tage aufbewahrt). Gezählt werden nur Cloud-to-Device-Nachrichten und `lastMessage`-Twin-Updates (eine Einheit je angefangene 0,5 KB); Reconnects, Twin-Lesen und -Abfragen und andere Twin-Updates nicht. Die Metrik oben bleibt der echte Gesamtwert.

### Kosten einer Circle-Nachricht

Jede Circle-Nachricht geht heute zweimal an jeden Pager: als Cloud-to-Device-Nachricht (erscheint sofort) und als desired property `lastMessage` im Twin (für Pager, die länger aus waren, als IoT Hub die Nachricht aufhebt). `backend/scripts/iot-cost-test.mjs` misst, was jeder Weg kostet, mit denselben Funktionen wie `dispatch` und mit Testnachrichten an **einen** Testpager:

```bash
cd backend
export IOTHUB_HOST=<iot-hub>.azure-devices.net    # vorher az login; braucht „IoT Hub Data Contributor“ auf dem Hub
node scripts/iot-cost-test.mjs <deviceId> c2d     # 1. Pager an
node scripts/iot-cost-test.mjs <deviceId> twin    # 2. Pager aus (nur das Update selbst)
node scripts/iot-cost-test.mjs <deviceId> twin    # 3. Pager an (Update + Benachrichtigung an den Pager)
node scripts/iot-cost-test.mjs <deviceId> restore # danach: wieder die echte letzte Nachricht
```

- Den zweiten Testpager ausschalten, damit er keine Reconnects beisteuert. Zwischen den Läufen etwa 10 Minuten Pause, die volle Stunde meiden (Token-Erneuerung).
- Der erste Lauf sichert die echte letzte Nachricht des Pagers (ein Twin-Lesen) und wartet 60 s, damit dieses Lesen außerhalb des Messfensters liegt.
- Jeder Lauf gibt sein Zeitfenster und einen `az monitor metrics list`-Befehl aus. Pro Fenster vergleichen: **Total number of messages used** (`dailyMessageQuotaUsed`, Differenz des Maximums), **C2D messages delivered** (`c2d.commands.egress.complete.success`), **Successful twin updates from back end** (`c2d.twin.update.success`) und **Successful twin reads from devices** (`d2c.twin.read.success`, sollte 0 bleiben). Der Tab „Betrieb“ im Workbook zeigt dieselben Metriken.
- Lauf 1 + Lauf 3 = was eine Nachricht heute pro Pager kostet. Lauf 3 allein = die Kosten bei Zustellung nur über den Twin (App-Einstellung `TWIN_ONLY`, ab Firmware v0.6.0), das spart also etwa Lauf 1. Lauf 3 minus Lauf 2 zeigt, ob die Benachrichtigung an einen verbundenen Pager extra zählt; liegt sie bei etwa 0, kostet eine Nachricht eine Einheit pro Pager statt zwei.
- `restore` schickt die gesicherte Nachricht mit neuer ID noch einmal (der Pager zeigt sie als neueste, ihre Aufbewahrungsfrist beginnt neu).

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
- Der Tab „Betrieb“ beginnt mit dem Abschnitt **IoT Hub**: Tagesverbrauch gegen die 8.000 (Höchststand pro Tag und pro Stunde), wer verbraucht (Twin lesen von Backend und Pagern, Twin-Abfragen, Twin schreiben, C2D-Nachrichten, Direct Methods, pro Stunde) und die durchschnittliche Größe pro Vorgang (512 Bytes = 1 Einheit). Diese Diagramme lesen die Plattform-Metriken des Hubs direkt, ohne Diagnostic setting und ohne Log Analytics. Der Parameter **IoT Hub** nimmt den ersten IoT Hub, den du sehen darfst (Resource Graph), so steht kein Hub-Name in der Datei. Die Diagramme zählen Vorgänge, nicht 0,5-KB-Blöcke.
