/*
 * BfS Strahlung Card - https://github.com/teddybaerd/ha-bfs-strahlung-card
 * Daten: Bundesamt für Strahlenschutz (ODL-Messnetz), dl-de/by-2-0 · Karte: © OpenStreetMap-Mitwirkende
 * MIT-Lizenz
 */
const V = "0.2.0";
const URLS = ["https://www.imis.bfs.de/ogc/opendata/ows", "https://www.imis.bfs.de/geoserver-public/opendata/wfs"];
const QUERY = "?service=WFS&version=1.1.0&request=GetFeature&typeName=opendata:odlinfo_odl_1h_latest&outputFormat=application/json";
const TAKT = 15 * 60000;
const STANDARD = {
  title: "Strahlung", zone: "zone.home", radius_km: 50, map_height: 400, dark_map: true,
  history: "show", history_entity: "auto", explanation: "show",
  tile_url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png", tile_attribution: "",
};
const FELDER = {
  title: "Überschrift", zone: "Mittelpunkt (Zone)", radius_km: "Umkreis in km",
  map_height: "Kartenhöhe in Pixeln", dark_map: "Karte abdunkeln",
  history: "30-Tage-Verlauf", history_entity: "Station im Verlauf", explanation: "Erklärung „Wo wir stehen“",
};
const ANZEIGE = [
  { value: "show", label: "Angezeigt" },
  { value: "collapsed", label: "Eingeklappt" },
  { value: "hidden", label: "Ausgeblendet" },
];
const TAGE = 30;
const INTEGRATION = "https://github.com/Q14siX/bfs_odl";
// Obergrenzen in µSv/h
const STUFEN = [
  { bis: 0.2, name: "Normal", bereich: "bis 0,2 µSv/h", farbe: "#4caf50", text: "Natürliche Strahlung." },
  { bis: 0.6, name: "Erhöht", bereich: "0,2 bis 0,6 µSv/h", farbe: "#e0c93a", text: "Oft nur Regen. Verlauf beobachten." },
  { bis: 60, name: "Deutlich erhöht", bereich: "0,6 bis 60 µSv/h", farbe: "#e69138", text: "Regen erklärt das kaum noch. NINA und Nachrichten verfolgen." },
  { bis: 600, name: "Drinnen bleiben", bereich: "60 bis 600 µSv/h", farbe: "#d34a32", text: "Ins Haus, Fenster zu, Lüftung aus." },
  { bis: 1e6, name: "Evakuierungsbereich", bereich: "600 µSv/h bis 1 Sv/h", farbe: "#8a2f22", text: "Behördlichen Anweisungen folgen." },
  { bis: Infinity, name: "Akute Lebensgefahr", bereich: "ab 1 Sv/h", farbe: "#8e3fd0", text: "Strahlenkrankheit schon nach etwa einer Stunde möglich." },
];
const stufe = (v) => Math.max(0, STUFEN.findIndex((s) => v <= s.bis));
const schrift = (i) => (i === 1 || i === 2 ? "#1b1b1b" : "#fff");
const zahl = (v) => v.toLocaleString("de-DE", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function entfernung(a, b, c, d) {
  const r = Math.PI / 180;
  const h = Math.sin(((c - a) * r) / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(((d - b) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
// Web-Mercator: Position in Pixeln bei Zoom z
const px = (lon, z) => ((lon + 180) / 360) * 256 * 2 ** z;
const py = (lat, z) => {
  const s = Math.sin((lat * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256 * 2 ** z;
};

// Sensoren der Integration BfS ODL, nach Entfernung zum Mittelpunkt sortiert
function sensoren(hass, zone) {
  const mitte = hass.states[zone]?.attributes;
  return Object.values(hass.states)
    .filter((e) => e.entity_id.startsWith("sensor.") && e.attributes.station_code && String(e.attributes.data_layer).startsWith("opendata:odlinfo"))
    .map((e) => {
      const a = e.attributes;
      return {
        id: e.entity_id, name: a.station_name || a.friendly_name || e.entity_id,
        lat: Number(a.latitude), lon: Number(a.longitude), aktiv: Number.isFinite(parseFloat(e.state)),
        km: mitte && a.latitude != null ? entfernung(mitte.latitude, mitte.longitude, Number(a.latitude), Number(a.longitude)) : Infinity,
      };
    })
    .sort((x, y) => x.km - y.km);
}
// Beginn jedes der letzten TAGE Kalendertage (Ortszeit), ältester zuerst
function tage() {
  const h = new Date();
  return Array.from({ length: TAGE }, (_, i) => new Date(h.getFullYear(), h.getMonth(), h.getDate() - (TAGE - 1 - i)));
}
const datum = (d) => d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit" });

// Ein gemeinsamer Abruf für alle Karten
let cache = null;
function laden() {
  if (cache && Date.now() - cache.zeit < TAKT - 5000) return cache.daten;
  const daten = (async () => {
    let fehler;
    for (const u of URLS) {
      try {
        const r = await fetch(u + QUERY, { referrerPolicy: "no-referrer" });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return (await r.json()).features;
      } catch (e) { fehler = e; }
    }
    cache = null;
    throw fehler;
  })();
  cache = { zeit: Date.now(), daten };
  return daten;
}

class BfsStrahlungCard extends HTMLElement {
  static getStubConfig() { return {}; }
  static getConfigElement() { return document.createElement("bfs-strahlung-card-editor"); }

  setConfig(config) {
    this._config = { ...STANDARD, ...config };
    this._z = this._mitte = null;
    this._wahlSensor = null;
    this._offen = {};
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    this._stationen = null;
    this._liste = false;
    if (this._hass) this._holen();
  }

  set hass(hass) {
    const erst = !this._hass;
    this._hass = hass;
    if (erst && this._config) this._holen();
  }

  connectedCallback() {
    this._timer = setInterval(() => this._holen(), TAKT);
    if (this._hass) this._holen();
  }

  disconnectedCallback() {
    clearInterval(this._timer);
    this._ro?.disconnect();
  }

  getCardSize() { return 14; }
  getGridOptions() { return { columns: 12, rows: "auto", min_columns: 6 }; }

  async _holen() {
    const zone = this._hass.states[this._config.zone];
    if (!zone) return this._meldung(`Zone nicht gefunden: ${this._config.zone}`);
    const { latitude: lat, longitude: lon } = zone.attributes;
    this._heim = { lat, lon };
    if (!this._stationen) this._meldung("Lade Messwerte vom BfS …");
    try {
      const alle = await laden();
      this._stationen = alle
        .filter((f) => f.geometry && f.properties.site_status === 1 && f.properties.value != null)
        .map((f) => {
          const [x, y] = f.geometry.coordinates;
          return { name: f.properties.name, wert: Number(f.properties.value), ende: f.properties.end_measure, lat: y, lon: x, km: entfernung(lat, lon, y, x) };
        })
        .filter((s) => s.km <= this._config.radius_km)
        .sort((a, b) => a.km - b.km);
      this._fehler = null;
    } catch (e) {
      this._fehler = String(e.message || e);
    }
    this._render();
  }

  _meldung(t) {
    this.shadowRoot.innerHTML = `<style>${CSS}</style><ha-card><div class="titel">${esc(this._config.title)}</div><div class="hinweis">${esc(t)}</div></ha-card>`;
  }

  _render() {
    const c = this._config;
    const s = this._stationen;
    if (!s) return this._meldung(`BfS-Daten nicht abrufbar (${this._fehler}).`);
    if (!s.length) return this._meldung(`Keine Station mit Messwert im Umkreis von ${c.radius_km} km.`);
    const nah = s[0];
    const hoch = s.reduce((a, b) => (b.wert > a.wert ? b : a));
    const ges = stufe(hoch.wert);
    const anzahl = STUFEN.map((_, i) => s.filter((x) => stufe(x.wert) === i).length);
    const ueber = s.length - anzahl[0];
    const stand = new Date(Math.max(...s.map((x) => Date.parse(x.ende) || 0)));
    const alt = Date.now() - stand > 6 * 3600000;
    const kachel = (titel, wert, unter) => {
      const i = stufe(wert);
      return `<div class="kachel" style="background:${STUFEN[i].farbe};color:${schrift(i)}"><span>${titel}</span><b>${zahl(wert)}</b><span>${esc(unter)}</span></div>`;
    };
    // Position des Höchstwerts auf der Skala: logarithmisch innerhalb der Stufe
    const unten = ges ? STUFEN[ges - 1].bis : 0.05;
    const oben = Number.isFinite(STUFEN[ges].bis) ? STUFEN[ges].bis : 1e8;
    const anteil = Math.min(1, Math.max(0, Math.log(hoch.wert / unten) / Math.log(oben / unten)));
    const pos = ((ges + anteil) / STUFEN.length) * 100;

    const erklaerung = `
      <div class="hoechst">Höchster Wert: ${zahl(hoch.wert)} µSv/h</div>
      <div class="skala">${STUFEN.map((x) => `<i style="background:${x.farbe}"></i>`).join("")}<em style="left:${pos}%"></em></div>
      ${STUFEN.map((x, i) => `<div class="stufe"><i style="background:${x.farbe}"></i><div>
        <b>${x.name}</b> <small>${x.bereich}</small>${anzahl[i] ? ` <b>${anzahl[i]} ${anzahl[i] === 1 ? "Station" : "Stationen"}</b>` : ""}<br>${x.text}</div></div>`).join("")}
    `;

    this.shadowRoot.innerHTML = `<style>${CSS}</style>
    <ha-card>
      <div class="banner" style="--s:${STUFEN[ges].farbe}">
        <div class="symbol"><ha-icon icon="mdi:radioactive"></ha-icon></div>
        <div class="titel-block">
          <div class="reihe"><span class="titel">${esc(c.title)}</span><span class="status">${STUFEN[ges].name}</span></div>
          <div class="unter">${ueber ? `${ueber} von ${s.length} Stationen erhöht` : `${s.length} Stationen normal`} · ${c.radius_km} km</div>
        </div>
        ${SONDE}
        <div class="strom"></div>
      </div>
      <div class="kacheln">
        ${kachel("Nächste Station", nah.wert, nah.name)}
        ${kachel("Höchstwert", hoch.wert, hoch.name)}
        ${kachel("Mittelwert", s.reduce((a, x) => a + x.wert, 0) / s.length, `${s.length} Stationen`)}
      </div>
      <div class="karte ${c.dark_map ? "dunkel" : ""}" style="height:${Number(c.map_height) || 400}px">
        <div class="ebene"></div>
        <div class="knoepfe"><button data-z="0.5" aria-label="Vergrößern">+</button><button data-z="-0.5" aria-label="Verkleinern">−</button><button data-z="0" aria-label="Zentrieren"><ha-icon icon="mdi:image-filter-center-focus"></ha-icon></button></div>
        ${c.tile_url === STANDARD.tile_url
          ? `<a class="osm" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap-Mitwirkende</a>`
          : `<span class="osm">${esc(c.tile_attribution || "© OpenStreetMap-Mitwirkende")}</span>`}
      </div>
      <div class="wahl"></div>
      ${this._teil("history", `Verlauf ${TAGE} Tage`, `<div class="verlauf"></div>`)}
      ${this._teil("explanation", "Wo wir stehen", erklaerung)}
      <details class="liste" ${this._liste ? "open" : ""}><summary>Stationen nach Entfernung</summary>
        ${s.map((x) => `<div class="zeile"><i style="background:${STUFEN[stufe(x.wert)].farbe}"></i><span>${esc(x.name)}</span><small>${Math.round(x.km)} km</small><b>${zahl(x.wert)}</b></div>`).join("")}
      </details>
      <div class="quelle ${alt || this._fehler ? "warn" : ""}">${this._fehler ? "Aktualisierung fehlgeschlagen · " : ""}Stand ${stand.toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} Uhr${alt ? " (veraltet)" : ""} · Quelle: <a href="https://odlinfo.bfs.de" target="_blank" rel="noreferrer">Bundesamt für Strahlenschutz</a>, <a href="https://www.govdata.de/dl-de/by-2-0" target="_blank" rel="noreferrer">dl-de/by-2-0</a></div>
    </ha-card>`;
    this._ereignisse();
    this._verlauf();
  }

  // Abschnitt je nach Einstellung offen, einklappbar oder gar nicht ausgeben
  _teil(name, titel, inhalt) {
    const modus = this._config[name];
    if (modus === "hidden") return "";
    if (modus === "collapsed") return `<details class="falt" data-teil="${name}" ${this._offen[name] ? "open" : ""}><summary>${titel}</summary>${inhalt}</details>`;
    return name === "history" ? inhalt : `<div class="abschnitt">${titel}</div>${inhalt}`;
  }

  _sensor(liste) {
    const fest = this._config.history_entity;
    const finde = (id) => liste.find((x) => x.id === id);
    return finde(this._wahlSensor) || finde(fest) || liste.find((x) => x.aktiv && x.km <= this._config.radius_km) || liste.find((x) => x.aktiv) || liste[0];
  }

  async _verlauf() {
    const el = this.shadowRoot.querySelector(".verlauf");
    if (!el) return;
    const zu = el.closest("details");
    if (zu && !zu.open) return; // eingeklappt: Statistik erst beim Öffnen laden
    const alle = sensoren(this._hass, this._config.zone);
    // Eine fest gewählte Station bleibt auch dann wählbar, wenn ihr Sensor gerade keine Attribute liefert
    const fest = this._config.history_entity;
    if (fest && fest !== "auto" && !alle.some((x) => x.id === fest) && this._hass.states[fest]) {
      alle.push({ id: fest, name: this._hass.states[fest].attributes.friendly_name || fest, km: Infinity, aktiv: false });
    }
    const kopf = zu ? "" : `<div class="abschnitt">Verlauf ${TAGE} Tage</div>`;
    if (!alle.length) {
      el.innerHTML = `${kopf}<div class="leer">Für den Verlauf wird die Integration <a href="${INTEGRATION}" target="_blank" rel="noreferrer">BfS ODL</a> benötigt.</div>`;
      return;
    }
    const w = this._sensor(alle);
    const liste = alle.filter((x) => x === w || (x.aktiv && x.km <= this._config.radius_km));
    const knoepfe = liste.length > 1
      ? `<div class="reiter">${liste.map((x) => `<button data-id="${esc(x.id)}" class="${x === w ? "an" : ""}" aria-pressed="${x === w}">${esc(x.name)}</button>`).join("")}</div>`
      : "";
    const titel = `${kopf}${knoepfe}<div class="wer">${esc(w.name)}${Number.isFinite(w.km) ? ` · ${Math.round(w.km)} km` : ""} · Tagesmaximum</div>`;
    const lauf = (this._lauf = (this._lauf || 0) + 1);
    const zeigen = (inhalt) => {
      el.innerHTML = titel + inhalt;
      el.querySelectorAll(".reiter button").forEach((b) => b.addEventListener("click", () => {
        this._wahlSensor = b.dataset.id;
        this._verlauf();
      }));
    };
    // Während des Ladens das bisherige Diagramm stehen lassen, damit nichts springt
    if (!el.firstChild) zeigen(`<div class="leer">Lade Statistik …</div>`);
    const t = tage();
    let werte;
    try {
      const antwort = await this._hass.callWS({
        type: "recorder/statistics_during_period",
        start_time: t[0].toISOString(),
        statistic_ids: [w.id],
        period: "day",
        types: ["max"],
      });
      werte = new Map((antwort[w.id] || []).filter((x) => x.max != null).map((x) => [new Date(x.start).toDateString(), x.max]));
    } catch (e) {
      if (lauf === this._lauf && el.isConnected) zeigen(`<div class="leer">Statistik nicht abrufbar (${esc(e.message || e.code || e)}).</div>`);
      return;
    }
    if (lauf !== this._lauf || !el.isConnected) return;
    const reihe = t.map((d) => ({ d, v: werte.get(d.toDateString()) }));
    const da = reihe.filter((x) => x.v != null);
    if (!da.length) return zeigen(`<div class="leer">Noch keine Statistik für diese Station.</div>`);
    const spitze = da.reduce((a, b) => (b.v > a.v ? b : a));
    const oben = Math.max(0.25, spitze.v * 1.1);
    const info = `Höchster Tag: ${datum(spitze.d)} · ${zahl(spitze.v)} µSv/h`;
    zeigen(`<div class="diagramm">
        <div class="grenze" style="bottom:${(0.2 / oben) * 100}%"><span>0,2</span></div>
        ${reihe.map((x) => {
          const text = `${datum(x.d)}: ${x.v == null ? "keine Daten" : `max. ${zahl(x.v)} µSv/h · ${STUFEN[stufe(x.v)].name}`}`;
          return `<button class="tag" title="${text}" aria-label="${text}">${x.v == null ? "" : `<i style="height:${Math.max(2, (x.v / oben) * 100)}%;background:${STUFEN[stufe(x.v)].farbe}"></i>`}</button>`;
        }).join("")}
      </div>
      <div class="achse"><span>${datum(t[0])}</span><span>${datum(t[Math.floor(TAGE / 2)])}</span><span>heute</span></div>
      <div class="info">${info}</div>`);
    el.querySelectorAll(".tag").forEach((b) => b.addEventListener("click", () => (el.querySelector(".info").textContent = b.title)));
  }

  _ereignisse() {
    const r = this.shadowRoot;
    const karte = r.querySelector(".karte");
    r.querySelector("details.liste").addEventListener("toggle", (e) => (this._liste = e.target.open));
    r.querySelectorAll("details.falt").forEach((d) => d.addEventListener("toggle", () => {
      this._offen[d.dataset.teil] = d.open;
      if (d.open && d.dataset.teil === "history") this._verlauf();
    }));
    r.querySelectorAll(".knoepfe button").forEach((b) => b.addEventListener("click", () => {
      const d = Number(b.dataset.z);
      if (d) this._z = Math.min(14, Math.max(6, this._z + d));
      else this._z = this._mitte = null;
      this._zeichnen();
    }));
    let start = null;
    karte.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button, a")) return;
      start = { x: e.clientX, y: e.clientY, m: { ...this._mitte } };
    });
    karte.addEventListener("pointermove", (e) => {
      if (!start || (!start.zieht && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 6)) return;
      if (!start.zieht) { start.zieht = true; karte.setPointerCapture(e.pointerId); }
      this._mitte = { x: start.m.x - (e.clientX - start.x) / 2 ** this._z, y: start.m.y - (e.clientY - start.y) / 2 ** this._z };
      this._zeichnen();
    });
    ["pointerup", "pointercancel"].forEach((n) => karte.addEventListener(n, () => (start = null)));
    this._ro?.disconnect();
    this._ro = new ResizeObserver(() => this._zeichnen());
    this._ro.observe(karte);
  }

  _zeichnen() {
    const karte = this.shadowRoot.querySelector(".karte");
    const b = karte?.clientWidth, h = karte?.clientHeight;
    if (!b || !h) return;
    const { lat, lon } = this._heim;
    if (this._z == null) {
      const meterJePixel = (this._config.radius_km * 2100) / Math.min(b, h);
      this._z = Math.log2((156543 * Math.cos((lat * Math.PI) / 180)) / meterJePixel);
    }
    // Mitte wird in Pixeln bei Zoom 0 gespeichert
    this._mitte ??= { x: px(lon, 0), y: py(lat, 0) };
    const z = this._z, kz = Math.floor(z), f = 2 ** (z - kz), g = 256 * f;
    const x0 = this._mitte.x * 2 ** z - b / 2, y0 = this._mitte.y * 2 ** z - h / 2;
    const ebene = karte.querySelector(".ebene");
    const alt = new Map([...ebene.querySelectorAll("img")].map((i) => [i.dataset.k, i]));
    const teile = [];
    for (let tx = Math.floor(x0 / g); tx * g < x0 + b; tx++) {
      for (let ty = Math.floor(y0 / g); ty * g < y0 + h; ty++) {
        const k = `${kz}/${tx}/${ty}`;
        let img = alt.get(k);
        if (!img) {
          img = new Image();
          img.referrerPolicy = "origin"; // OpenStreetMap verlangt einen Referrer
          img.dataset.k = k;
          img.alt = "";
          img.draggable = false;
          img.onerror = () => (img.hidden = true);
          img.src = this._config.tile_url.replace("{z}", kz).replace("{x}", tx).replace("{y}", ty);
        }
        img.style.cssText = `left:${tx * g - x0}px;top:${ty * g - y0}px;width:${g + 0.5}px;height:${g + 0.5}px`;
        teile.push(img);
      }
    }
    // Höhere Werte liegen oben
    [...this._stationen].sort((a, c) => a.wert - c.wert).forEach((s) => {
      const i = stufe(s.wert);
      const m = document.createElement("button");
      m.className = "marke";
      m.textContent = zahl(s.wert);
      m.title = s.name;
      m.style.cssText = `left:${px(s.lon, z) - x0}px;top:${py(s.lat, z) - y0}px;--f:${STUFEN[i].farbe};color:${schrift(i)}`;
      m.addEventListener("click", () => {
        this.shadowRoot.querySelector(".wahl").textContent = `${s.name}: ${zahl(s.wert)} µSv/h · ${Math.round(s.km)} km · ${STUFEN[i].name}`;
        const passend = sensoren(this._hass, this._config.zone).find((x) => entfernung(x.lat, x.lon, s.lat, s.lon) < 0.6);
        if (passend) {
          this._wahlSensor = passend.id;
          this._verlauf();
        }
      });
      teile.push(m);
    });
    const heim = document.createElement("ha-icon");
    heim.setAttribute("icon", "mdi:home");
    heim.className = "heim";
    heim.style.cssText = `left:${px(lon, z) - x0}px;top:${py(lat, z) - y0}px`;
    teile.push(heim);
    ebene.replaceChildren(...teile);
  }
}

// Eigene Zeichnung: Messsonde mit Wellen
const SONDE = `<svg class="sonde" viewBox="0 0 90 76" aria-hidden="true">
  <g fill="none" stroke="var(--s)" stroke-width="2" stroke-linecap="round">
    <path class="w w1" d="M31 14a16 16 0 0 0 0 24M59 14a16 16 0 0 1 0 24"/>
    <path class="w w2" d="M22 7a27 27 0 0 0 0 38M68 7a27 27 0 0 1 0 38"/>
    <path class="w w3" d="M13 1a38 38 0 0 0 0 50M77 1a38 38 0 0 1 0 50"/>
  </g>
  <rect x="43" y="40" width="4" height="30" fill="#8a97a8"/>
  <rect x="38" y="10" width="14" height="34" rx="7" fill="#e8edf3"/>
  <rect x="38" y="30" width="14" height="3" fill="var(--s)"/>
  <rect x="30" y="69" width="30" height="5" rx="2.5" fill="#56657a"/>
</svg>`;

const CSS = `
  ha-card { padding: 14px; }
  button { font: inherit; border: none; cursor: pointer; }
  .titel { font-size: 16px; font-weight: 500; }
  .quelle, small { color: var(--secondary-text-color); font-size: 12px; }
  .quelle a { color: inherit; white-space: nowrap; }
  .hinweis { padding: 16px 0; text-align: center; color: var(--secondary-text-color); }
  .kacheln { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 5px; }
  .kachel { display: flex; flex-direction: column; align-items: center; padding: 6px 4px; border-radius: 8px; font-size: 11px; }
  .kachel b { font-size: 18px; }
  .kachel span { max-width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .karte { position: relative; overflow: hidden; margin-top: 10px; border-radius: 10px; background: #263238; touch-action: pan-y; cursor: grab; isolation: isolate; user-select: none; }
  .ebene img { position: absolute; max-width: none; pointer-events: none; }
  .dunkel .ebene img { filter: invert(1) hue-rotate(180deg) saturate(.5) brightness(.85) contrast(.9); }
  .marke { position: absolute; transform: translate(-50%, calc(-100% - 5px)); padding: 2px 6px; border-radius: 10px; background: var(--f); font-size: 12px; font-weight: 600; box-shadow: 0 1px 3px #0008; }
  .marke::after { content: ""; position: absolute; left: 50%; top: 100%; margin-left: -5px; border: 5px solid transparent; border-top-color: var(--f); border-bottom: 0; }
  .heim { position: absolute; transform: translate(-50%, -50%); background: #fff; color: #222; border-radius: 50%; padding: 5px; box-shadow: 0 1px 4px #000a; pointer-events: none; }
  .knoepfe { position: absolute; top: 8px; left: 8px; display: flex; flex-direction: column; gap: 4px; }
  .knoepfe button { width: 32px; height: 32px; border-radius: 8px; background: #000b; color: #fff; font-size: 18px; padding: 0; }
  .osm { position: absolute; right: 0; bottom: 0; padding: 1px 6px; background: #000a; color: #ddd; font-size: 10px; text-decoration: none; }
  .wahl { font-size: 13px; margin-top: 6px; min-height: 1em; }
  .abschnitt { font-size: 16px; font-weight: 500; margin: 8px 0; }
  .verlauf { margin-bottom: 14px; }
  details.falt { margin-bottom: 10px; }
  details.falt > summary { margin-bottom: 4px; }
  details.falt[open] > summary { margin-bottom: 10px; }
  .reiter { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
  .reiter button { padding: 4px 10px; border-radius: 12px; font-size: 12px; background: var(--secondary-background-color, #8883); color: var(--primary-text-color); }
  .reiter button.an { background: var(--primary-color, #03a9f4); color: var(--text-primary-color, #fff); }
  .wer, .info, .leer { font-size: 12px; color: var(--secondary-text-color); }
  .leer { padding: 8px 0; }
  .leer a { color: var(--primary-color, #03a9f4); }
  .diagramm { position: relative; display: flex; align-items: stretch; gap: 2px; height: 110px; margin-top: 8px; border-bottom: 1px solid var(--divider-color); }
  .tag { flex: 1; min-width: 0; display: flex; align-items: flex-end; padding: 0; background: none; }
  .tag i { display: block; width: 100%; border-radius: 2px 2px 0 0; }
  .tag:hover i, .tag:focus-visible i { filter: brightness(1.25); }
  .grenze { position: absolute; left: 0; right: 0; border-top: 1px dashed var(--secondary-text-color); opacity: .7; pointer-events: none; }
  .grenze span { position: absolute; right: 0; bottom: 1px; font-size: 10px; color: var(--secondary-text-color); }
  .achse { display: flex; justify-content: space-between; font-size: 11px; color: var(--secondary-text-color); margin: 3px 0; }
  .hoechst { font-size: 12px; font-weight: 600; margin-bottom: 4px; }
  .skala { position: relative; display: flex; height: 14px; margin-bottom: 10px; }
  .skala i { flex: 1; }
  .skala i:first-child { border-radius: 7px 0 0 7px; }
  .skala i:last-of-type { border-radius: 0 7px 7px 0; }
  .skala em { position: absolute; top: -4px; bottom: -4px; width: 3px; margin-left: -1px; background: var(--primary-text-color); }
  .stufe { display: flex; gap: 10px; margin-bottom: 8px; font-size: 13px; line-height: 1.5; }
  .stufe > i, .zeile > i { flex: none; width: 14px; height: 14px; border-radius: 50%; margin-top: 3px; }
  details { border-top: 1px solid var(--divider-color); padding-top: 10px; }
  summary { cursor: pointer; font-weight: 500; }
  .zeile { display: flex; gap: 10px; align-items: center; padding: 4px 0; font-size: 13px; }
  .zeile > i { margin: 0; }
  .zeile span { flex: 1; }
  .quelle { margin-top: 10px; text-align: right; }
  .quelle.warn { color: var(--warning-color, #ffa600); }
  ha-card { overflow: hidden; }
  .banner { position: relative; display: flex; align-items: center; gap: 12px; margin: -14px -14px 12px; padding: 14px 14px 18px; min-height: 64px; background: #101828; color: #fff; }
  .symbol { flex: none; width: 52px; height: 52px; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: #1f2a3d; border: 1px solid #34425a; color: var(--s); --mdc-icon-size: 32px; }
  .titel-block { flex: 1; min-width: 0; }
  .reihe { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; }
  .banner .titel { font-size: 18px; font-weight: 600; }
  .status { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; border-radius: 12px; font-size: 12px; font-weight: 600; background: color-mix(in srgb, var(--s) 24%, transparent); }
  .status::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: var(--s); }
  .unter { margin-top: 3px; font-size: 12px; color: #b8c2d1; }
  .sonde { flex: none; width: 82px; height: 70px; }
  .w { animation: welle 2.4s ease-in-out infinite; }
  .w2 { animation-delay: .4s; } .w3 { animation-delay: .8s; }
  @keyframes welle { 0%, 100% { opacity: .2; } 40% { opacity: 1; } }
  .strom { position: absolute; left: 0; right: 0; bottom: 0; height: 3px; background: repeating-linear-gradient(90deg, var(--s) 0 22px, transparent 22px 36px); }
  @media (prefers-reduced-motion: reduce) { .w { animation: none; } }
`;

class BfsStrahlungCardEditor extends HTMLElement {
  setConfig(config) {
    this._config = config;
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    this._render();
  }

  _render() {
    if (!this._config || !this._hass) return;
    if (!this._form) {
      this._form = document.createElement("ha-form");
      this._form.computeLabel = (s) => FELDER[s.name] ?? s.name;
      this._form.addEventListener("value-changed", (e) => {
        this.dispatchEvent(new CustomEvent("config-changed", {
          detail: { config: e.detail.value }, bubbles: true, composed: true,
        }));
      });
      this.appendChild(this._form);
    }
    const { tile_url, tile_attribution, ...sichtbar } = STANDARD;
    const stationen = sensoren(this._hass, this._config.zone ?? STANDARD.zone);
    const optionen = [
      { value: "auto", label: "Automatisch (nächstgelegene)" },
      ...stationen.map((x) => ({ value: x.id, label: Number.isFinite(x.km) ? `${x.name} (${Math.round(x.km)} km)` : x.name })),
    ];
    // Schema nur bei geänderter Stationsliste neu setzen, sonst schließt sich die Auswahlliste
    const merkmal = JSON.stringify(optionen);
    this._form.hass = this._hass;
    this._form.data = { ...sichtbar, ...this._config };
    if (merkmal === this._merkmal) return;
    this._merkmal = merkmal;
    this._form.schema = [
      { name: "title", selector: { text: {} } },
      { name: "zone", selector: { entity: { domain: "zone" } } },
      { name: "radius_km", selector: { number: { min: 10, max: 200, step: 5, mode: "slider" } } },
      { name: "map_height", selector: { number: { min: 250, max: 700, step: 10, mode: "slider" } } },
      { name: "dark_map", selector: { boolean: {} } },
      { name: "history", selector: { select: { mode: "dropdown", options: ANZEIGE } } },
      { name: "history_entity", selector: { select: { mode: "dropdown", options: optionen } } },
      { name: "explanation", selector: { select: { mode: "dropdown", options: ANZEIGE } } },
    ];
  }
}

if (!customElements.get("bfs-strahlung-card")) {
  customElements.define("bfs-strahlung-card", BfsStrahlungCard);
  customElements.define("bfs-strahlung-card-editor", BfsStrahlungCardEditor);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "bfs-strahlung-card",
    name: "BfS Strahlung Card",
    description: "ODL-Messwerte des Bundesamts für Strahlenschutz mit Karte",
    documentationURL: "https://github.com/teddybaerd/ha-bfs-strahlung-card",
  });
}
console.info(`BFS-STRAHLUNG-CARD ${V}`);
