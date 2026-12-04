# <img src="https://raw.githubusercontent.com/teddybaerd/ha-bfs-strahlung-card/main/images/icon.svg" alt="" width="40" align="top"> BfS Strahlung Card

Dashboard-Karte für Home Assistant: aktuelle **Gamma-Ortsdosisleistung (ODL)** aller Messstationen des Bundesamts für Strahlenschutz in deinem Umkreis, mit Karte, Einordnung und Stationsliste. Keine Integration, keine Sensoren nötig.

> Entwickelt von [teddybaerd](https://github.com/teddybaerd) mit Unterstützung von **Claude** (KI-Assistent von Anthropic).

[English version below](#english)

![Vorschau mit Beispielwerten](https://raw.githubusercontent.com/teddybaerd/ha-bfs-strahlung-card/main/images/vorschau.png)

*Vorschau mit erfundenen Beispielwerten, ohne Kartenhintergrund.*

## Funktionen

- Kopfbereich mit der Stufe des höchsten Werts im Umkreis
- Nächste Station, Höchstwert und Mittelwert
- Verschieb- und zoombare Karte mit allen Messwerten
- „Wo wir stehen“: Skala mit Erklärung der Stufen
- Stationsliste nach Entfernung
- Grafischer Editor, kein Build-Schritt, Abruf alle 15 Minuten

## Installation

[![Repository im Marketplace öffnen](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=teddybaerd&repository=ha-bfs-strahlung-card&category=plugin)

1. Button anklicken (oder Marketplace → *Add from link* bzw. HACS → *Benutzerdefinierte Repositories*, Typ *Dashboard*, `https://github.com/teddybaerd/ha-bfs-strahlung-card`)
2. **Installieren** wählen und Browser bzw. App neu laden

**Manuell:** `ha-bfs-strahlung-card.js` nach `/config/www/` kopieren und unter Einstellungen → Dashboards → Ressourcen `/local/ha-bfs-strahlung-card.js` als *JavaScript-Modul* hinzufügen.

## Konfiguration

```yaml
type: custom:bfs-strahlung-card
title: Strahlung        # optional
zone: zone.home         # Mittelpunkt von Umkreis und Karte
radius_km: 50           # Umkreis in km
map_height: 400         # Kartenhöhe in Pixeln
dark_map: true          # Karte abdunkeln
# Nur bei eigenem Kachelserver (nur per YAML):
# tile_url: https://tiles.example.org/{z}/{x}/{y}.png
# tile_attribution: "© OpenStreetMap-Mitwirkende, Anbietername"
```

## Stufen

| Stufe | ODL |
|---|---|
| Normal | bis 0,2 µSv/h |
| Erhöht | 0,2 bis 0,6 µSv/h |
| Deutlich erhöht | 0,6 bis 60 µSv/h |
| Drinnen bleiben | 60 bis 600 µSv/h |
| Evakuierungsbereich | 600 µSv/h bis 1 Sv/h |
| Akute Lebensgefahr | ab 1 Sv/h |

**Diese Stufen sind keine amtlichen Warnschwellen.** Die Grenzen 60 und 600 µSv/h sind eine eigene Umrechnung von 10 bzw. 100 mSv in 7 Tagen (Richtwerte der Notfall-Dosiswerte-Verordnung) in eine gleichbleibende Stundenleistung. Die natürliche ODL liegt laut BfS etwa zwischen 0,05 und 0,2 µSv/h, Regen kann sie kurzzeitig deutlich anheben. Maßgeblich sind immer die Anweisungen der Behörden (NINA, Rundfunk).

## Hinweise

- Nur für Standorte in und nahe Deutschland sinnvoll.
- Dein Browser bzw. deine App ruft `www.imis.bfs.de` und `tile.openstreetmap.org` direkt auf. Beide sehen deine IP-Adresse. An das BfS werden keine Koordinaten gesendet (gefiltert wird lokal). Die angeforderten Kartenkacheln lassen bei OpenStreetMap auf die Gegend schließen.
- Zeigt die Karte „Referer is required“, unterdrückt dein Browser oder ein Datenschutz-Add-on den Referer (Firefox: `network.http.sendRefererHeader` muss `2` sein).
- Für die OpenStreetMap-Kacheln gilt die [Tile Usage Policy](https://operations.osmfoundation.org/policies/tiles/), ohne Verfügbarkeitsgarantie. [Kartenfehler melden](https://www.openstreetmap.org/fixthemap)
- Inoffizielles Projekt, kein Angebot des BfS und kein Warnsystem.

## Quellen und Lizenz

- Messdaten: **Bundesamt für Strahlenschutz (BfS)**, [ODL-Info](https://odlinfo.bfs.de), [Datenlizenz Deutschland – Namensnennung 2.0](https://www.govdata.de/dl-de/by-2-0), [Nutzungsbedingungen](https://www.imis.bfs.de/geoportal/resources/sitepolicy.html). Die Karte filtert die Daten nach Umkreis und berechnet Entfernungen, Mittelwert und Stufen.
- Kartendaten: © [OpenStreetMap-Mitwirkende](https://www.openstreetmap.org/copyright)
- Code: [MIT-Lizenz](LICENSE)

---

## English

Home Assistant dashboard card showing the current **ambient gamma dose rate** of all stations of the German Federal Office for Radiation Protection (BfS) around a zone, with map, levels and station list. No integration needed. The card UI is in German.

> Developed by [teddybaerd](https://github.com/teddybaerd) with the help of **Claude** (AI assistant by Anthropic).

**Installation:** use the button above or add the repository as a custom repository (type *Dashboard*) in the Marketplace/HACS. Options are listed above.

**Note:** the levels are not official warning thresholds. Unofficial project, not a warning system. Your browser contacts `www.imis.bfs.de` and `tile.openstreetmap.org` directly.

**Data:** Bundesamt für Strahlenschutz, dl-de/by-2-0. Map © OpenStreetMap contributors. Code: MIT.
