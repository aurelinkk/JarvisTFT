import type { Bridge, Check, Command, History, LiveRow, Shot, View } from "../core/bridge";
import type { Comp, Meta } from "../core/types";
import { keyItems } from "../core/score";
import { search } from "../core/names";
import { starOf } from "../core/rules";
import { zoneList, type Zone, type Zones } from "../core/scan";

const jarvis = (window as unknown as { jarvis: Bridge }).jarvis, isOverlay = new URLSearchParams(location.search).has("overlay");
let meta: Meta, v: View, tab = "partie", sel: string | null = null, filter = "", styleF = "", hist: History | null = null, shots: Shot[] = [], shotI = 0, calI = 0, zones: Zones | null = null, calMsg = "", adding = false, checks: Check | null = null, manual = false;
const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s);
const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const num = (x: number) => x.toFixed(2).replace(".", ","), pct = (x: number) => `${Math.round(x * 100)} %`;
const send = (c: Command) => jarvis.send(c);
const comp = (id: string) => meta.comps.find((c) => c.id === id);
const PARTS: [string, string][] = [["BFSword", "BF"], ["RecurveBow", "Arc"], ["NeedlesslyLargeRod", "Baguette"], ["TearOfTheGoddess", "Larme"], ["ChainVest", "Cotte"], ["NegatronCloak", "Négatron"], ["GiantsBelt", "Ceinture"], ["SparringGloves", "Gants"], ["Spatula", "Spatule"], ["FryingPan", "Poêle"]];

const PORTRAIT: Record<string, string> = { RenataGlasc: "Renata", Wukong: "MonkeyKing" }, NO_PIC = new Set(["BaronNashor", "Kobuko", "Smeech", "Alune", "Locke"]);
/** Clé du portrait chez Riot, tirée de l'identifiant : ne dépend pas de la langue affichée. */
const portrait = (id: string) => { const k = id.replace(/^(DA|TFT\d*)_/, "").replace(/^19_/, "").replace(/(KDA)?19.*$|_.*$/, ""); return PORTRAIT[k] ?? k; };
function pic(id: string, cls = "") {
  const u = meta.units[id]; if (!u) return "";
  const have = v.state.owned[id] ? " have" : "";
  return `<span class="pic ${cls}${have}" style="--c:var(--c${u.cost})" title="${esc(u.name)}">${esc(u.name.slice(0, 2))}${NO_PIC.has(portrait(u.id)) ? "" : `<img alt="" src="https://ddragon.leagueoflegends.com/cdn/16.24.1/img/champion/${portrait(u.id)}.png">`}</span>`;
}
document.addEventListener("error", (e) => { if (e.target instanceof HTMLImageElement && e.target.closest(".pic")) e.target.remove(); }, true);

const row = (r: LiveRow, i: number, small = false) => {
  const c = comp(r.id); if (!c) return "";
  const units = c.units.slice(0, small ? 8 : 10).map((u) => pic(u.id, u.carry >= 0.4 ? "key" : "")).join("");
  return `<button class="comp ${v.state.pinned === c.id ? "pin" : ""}" data-pin="${c.id}"><span class="n">${i + 1}</span><b>${esc(c.name)}</b><span class="avg">${num(c.avg)}</span>
  <span class="pics">${units}</span>${small ? "" : `<span class="bar"><i style="width:${r.bar}%"></i></span>`}<span class="pics dim">${small ? "" : `${esc(c.style)}, `}${r.have}/${r.units} champions${r.inShop ? `, ${r.inShop} en boutique` : ""}${r.itemsTotal ? `, ${r.items}/${r.itemsTotal} objets clés` : ""}</span></button>`;
};
const signals = (max = 6) => v.live.signals.length ? `<ul class="sig">${v.live.signals.slice(0, max).map((s) => `<li class="${s.level}">${esc(s.text)}</li>`).join("")}</ul>` : `<p class="dim">Rien de particulier pour l'instant.</p>`;
function plan() {
  const p = v.live.plan; if (!p) return "";
  return `<div class="plan"><b>${esc(p.name)}</b> <span class="dim">${esc(p.style)}${v.state.pinned ? ", épinglée" : ""}</span><dl>
  <dt>Niveau</dt><dd>${p.usualLevel ? `${p.usualLevel} d'habitude au ${v.state.round}` : isOverlay ? "" : "pas encore de repère"}${p.nextLevel ? `${p.usualLevel || !isOverlay ? ", " : ""}niveau ${p.nextLevel.level} vers le ${p.nextLevel.round}` : ""}</dd>
  <dt>Rolls</dt><dd>${p.mainRoll.map((r) => `${pct(r.share)} au niveau ${r.level}`).join(", ") || "–"}</dd>
  <dt>Or</dt><dd>${v.live.econ.interest} d'intérêt${v.live.econ.toNext ? `, palier suivant dans ${v.live.econ.toNext} or` : ", maximum"}. ${v.live.econ.rolls} roll${v.live.econ.rolls > 1 ? "s possibles" : " possible"}</dd>
  <dt>Objectifs</dt><dd>${p.targets.map((t) => `${esc(t.name)} ${t.owned}/${t.goal}${t.chance !== null && v.live.econ.rolls ? ` <span class="dim">(${pct(t.chance)}${isOverlay ? "" : " d'en voir un en rollant tout"})</span>` : ""}`).join(isOverlay ? ", " : "<br>")}</dd>
  ${p.board.length ? `<dt>Board niv. ${p.boardLevel}</dt><dd class="row" style="gap:4px">${p.board.map((u) => pic(u)).join("")}</dd>` : ""}</dl></div>`;
}
/** Tant que le board est inconnu, le classement ne vaut pas grand-chose : on le dit. */
const unknown = () => v.live.known || v.state.round < "2" ? "" : isOverlay ? `<p class="hot">Board pas encore lu : classement peu fiable.</p>` : `<p class="hot" style="margin-bottom:10px">Ton board n'est pas encore lu : le classement ne se base que sur la boutique et la méta. Lance la lecture, ou ajoute tes champions à gauche.</p>`;
const finder = (kind: string, ph: string) => `<div class="find"><input id="f-${kind}" data-find="${kind}" placeholder="${ph}" autocomplete="off"><ul id="r-${kind}"></ul></div>`;

/** Champions posés, déduits des traits, et choix à faire quand deux équipes donnent les mêmes traits. */
function onBoard() {
  const s = v.state; if (!s.board.length && !s.maybe.length) return "";
  const list = s.board.map((b) => `<span class="nowrap">${esc(meta.units[b.id]?.name)} ${b.star ? `<span class="stars">${"★".repeat(b.star)}</span>` : `<span class="dim">★ ?</span>`}</span>`).join(", ");
  return `<p>Sur ton board : ${list || "à préciser"}</p>${s.maybe.length ? `<p class="row" style="margin-top:6px"><span>Tu as lequel ?</span>${s.maybe.map((id) => `<button data-here="${id}">${esc(meta.units[id]?.name)}</button>`).join("")}</p>` : ""}<p class="dim" style="margin:4px 0 10px">Trouvés grâce à tes traits et à tes barres de vie. Un faux ? Clique sur son − plus bas.</p>`;
}
/** Un objet présent à l'écran mais absent des icônes connues : le joueur le nomme une fois pour toutes. */
function learn() {
  const u = v.unknownItems[0]; if (!u) return "";
  return `<div class="learn"><img src="${u.image}" alt="Objet inconnu"><div><p>Je ne connais pas cet objet. C'est quoi ?</p><div class="row">${finder("learn", "Ex. emblem, artifact…")}<button data-act="ignoreItem">Pas un objet à équiper</button></div></div></div>`;
}
function partie() {
  const s = v.state;
  return `<div class="live"><div>
  <section><div class="row"><label>Round <input id="round" value="${s.round}" style="width:62px"></label><label>Niveau <input id="level" type="number" min="1" max="10" value="${s.level}"></label><label>Or <input id="gold" type="number" min="0" value="${s.gold}"></label></div>
  <p class="gap row" style="margin-top:12px"><button class="${v.scan.on ? "" : "main"}" data-act="scan">${v.scan.on ? "Arrêter la lecture" : "Lire l'écran"}</button><button data-act="overlay">${v.overlay.visible ? "Masquer l'overlay" : "Afficher l'overlay"}</button><span class="dim">${esc(v.scan.status)}</span></p>
  ${v.scan.on && !v.scan.ok ? (v.scan.status.startsWith("En pause") ? `<p class="hot">Ce qui suit date de la dernière lecture. Clique sur TFT pour reprendre : l'overlay reste visible par-dessus le jeu.</p>` : `<p class="hot">Si ça dure, ouvre Réglages puis « Vérifier la lecture ».</p>`) : ""}${Object.keys(s.traits).length ? `<p style="margin-top:8px"><span class="dim">Traits lus :</span> ${Object.entries(s.traits).map(([t, n]) => `${n} ${esc(meta.traits[t]?.name)}`).join(", ")}${s.hidden ? `<span class="dim">, et ${s.hidden} non affiché${s.hidden > 1 ? "s" : ""}</span>` : ""}</p>` : ""}</section>
  <section><h2>Boutique</h2><div class="shop">${s.shop.map((id, i) => { const c = v.live.shop.find((x) => x.slot === i), u = id ? meta.units[id] : null; return u && c ? `<button class="slot ${c.makesStar ? "star" : ""}" style="--c:var(--c${u.cost})" data-buy="${i}" title="Cliquer : acheté"><b>${esc(u.name)}</b><small>${c.makesStar ? `${c.makesStar}★ possible` : c.topComps.length ? `${c.topComps.length} de ton top 5` : `${c.comps} compos`}${c.owned ? `, ${c.owned} déjà` : ""}</small></button>` : `<div class="slot"><small>vide</small></div>`; }).join("")}</div><div class="gap" style="margin-top:8px">${finder("shop", "Ajouter à la boutique à la main")}</div></section>
  <section><h2>Mes champions</h2>${onBoard()}${finder("own", "Drop, box ou achat : tape un nom (ex. malz) puis Entrée")}<div class="chips" style="margin-top:8px">${Object.entries(s.owned).sort((a, b) => (meta.units[b[0]]?.cost ?? 0) - (meta.units[a[0]]?.cost ?? 0)).map(([id, n]) => `<span class="chip" style="--c:var(--c${meta.units[id]?.cost})">${pic(id)}${esc(meta.units[id]?.name)} <span class="stars">${"★".repeat(starOf(n))}</span><span class="dim">×${n}</span><button data-own="${id}" data-d="-1" aria-label="Retirer">−</button><button data-own="${id}" data-d="1" aria-label="Ajouter">+</button></span>`).join("")}</div></section>
  <section><h2>Objets</h2>${v.scan.on ? `<p class="dim" style="margin-bottom:8px">Lus tout seuls entre les combats, sur tes champions et dans ton banc d'objets.</p>` : ""}${learn()}<div class="parts">${PARTS.map(([id, n]) => { const k = s.components.filter((c) => c === `DA_Component_${id}`).length; return `<button data-part="DA_Component_${id}" class="${k ? "on" : ""}" title="Clic : ajouter. Clic droit : retirer">${n}${k ? ` ×${k}` : ""}</button>`; }).join("")}</div>
  <div class="gap" style="margin-top:8px">${finder("item", "Ajouter un objet assemblé à la main")}</div><div class="chips" style="margin-top:8px">${s.items.map((i) => `<span class="chip txt">${esc(meta.items[i]?.name)}<button data-item="${i}" aria-label="Retirer">−</button></span>`).join("")}</div></section>
  <section><h2>Augments</h2>${finder("augment", "Nom de l'augment choisi")}<div class="chips" style="margin-top:8px">${s.augments.map((a) => `<span class="chip txt">${esc(meta.augments[a]?.name)}<button data-aug="${a}" aria-label="Retirer">−</button></span>`).join("")}</div></section>
  <section class="row"><label>Partie finie, place <select id="place"><option value="">?</option>${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<option>${n}</option>`).join("")}</select></label><button data-act="end">Enregistrer et analyser</button></section>
  </div><div><section><h2>À voir maintenant</h2>${unknown()}${signals()}</section><section>${plan()}</section>
  <section><h2>Les ${meta.comps.length} compos, de la plus proche de ta partie à la plus éloignée</h2><p class="dim">Clique pour épingler. Le chiffre est le placement moyen.</p><div>${v.live.ranked.map((r, i) => row(r, i)).join("")}</div></section></div></div>`;
}
function detail(c: Comp) {
  const at = new Map<number, string>(); for (const u of c.units) { const cell = c.cells[u.id]; if (cell && !at.has(cell)) at.set(cell, u.id); }
  const rows = [22, 15, 8, 1].map((s) => `<div>${Array.from({ length: 7 }, (_, i) => { const u = at.get(s + i); return u ? pic(u, c.units.find((x) => x.id === u)!.carry >= 0.4 ? "key" : "") : `<span class="pic"></span>`; }).join("")}</div>`).join("");
  const by = new Map<string, string[]>(); for (const k of keyItems(c)) by.set(k.unit, [...(by.get(k.unit) ?? []), meta.items[k.item]?.name ?? k.item]);
  return `<h2 style="font-size:22px">${esc(c.name)}</h2><p>${esc(c.style)}, moyenne <b>${num(c.avg)}</b> sur ${c.count.toLocaleString("fr-FR")} parties</p><p style="margin:12px 0"><button class="main" data-pin="${c.id}">${v.state.pinned === c.id ? "Ne plus suivre" : "Suivre en partie"}</button></p>
  <h2 class="gap">Placement le plus joué</h2><div class="hex">${rows}</div><p class="dim" style="margin-top:6px">Ligne arrière en bas.</p>
  <h2 class="gap">Objets clés</h2><ul>${[...by].map(([u, it]) => `<li class="row" style="margin-bottom:6px">${pic(u)}<span class="grow">${esc(meta.units[u]?.name)} : ${esc(it.join(", "))}</span></li>`).join("")}</ul>
  <h2 class="gap">Rythme</h2><p>${c.levels.map((l) => `niv. ${l.level} au ${l.round}`).join(", ")}</p><p class="dim">Rolls : ${Object.entries(c.rolls).filter(([, s]) => s >= 0.05).map(([l, s]) => `${pct(s)} au niveau ${l}`).join(", ")}</p>
  <h2 class="gap">Boards selon le niveau</h2><ul>${Object.entries({ ...c.boards, ...c.early }).sort((a, b) => Number(a[0]) - Number(b[0])).map(([l, b]) => `<li class="row" style="gap:4px;margin-bottom:6px"><span class="dim" style="width:48px">niv. ${l}</span>${b[0]!.units.map((u) => pic(u)).join("")}</li>`).join("")}</ul>`;
}
function compos() {
  const styles = [...new Set(meta.comps.map((c) => c.style))].sort(), f = filter ? new Set(search(filter, Object.values(meta.units), 200).map((u) => u.id)) : null;
  const list = meta.comps.filter((c) => (!styleF || c.style === styleF) && (!f || c.units.some((u) => f.has(u.id)) || search(filter, [c]).length));
  const cur = comp(sel ?? "") ?? list[0];
  return `<div class="detail"><div><div class="row"><input id="filter" class="grow" style="width:auto" placeholder="Champion ou nom de compo" value="${esc(filter)}"><select id="style"><option value="">Tous les styles</option>${styles.map((s) => `<option ${s === styleF ? "selected" : ""}>${esc(s)}</option>`).join("")}</select><span class="dim">${list.length} compos</span></div>
  <div class="gap" style="margin-top:8px">${list.map((c, i) => `<button class="comp ${cur?.id === c.id ? "pin" : ""}" data-sel="${c.id}"><span class="n">${i + 1}</span><b>${esc(c.name)}</b><span class="avg">${num(c.avg)}</span><span class="pics">${c.units.slice(0, 10).map((u) => pic(u.id, u.carry >= 0.4 ? "key" : "")).join("")}</span><span class="pics dim">${esc(c.style)}, ${c.count.toLocaleString("fr-FR")} parties${Math.abs(c.trend) >= 0.05 ? `, ${c.trend < 0 ? "en progrès" : "en baisse"} (${c.trend > 0 ? "+" : ""}${num(c.trend)})` : ""}</span></button>`).join("")}</div></div><div>${cur ? detail(cur) : ""}</div></div>`;
}
function analyse() {
  if (!hist) return `<p class="dim">Chargement…</p>`;
  const { games, trend: t } = hist;
  if (!games.length) return `<h2>Aucune partie enregistrée</h2><p class="dim">Lance la lecture pendant une partie, puis indique ta place dans l'onglet En partie. Le détail s'affichera ici.</p>`;
  return `<div class="live"><div><h2>${t.games > 1 ? `Tes ${t.games} parties` : "Ta première partie"}</h2><p>${t.avg === null ? "Indique tes places pour voir ta moyenne." : `Moyenne <b>${num(t.avg)}</b>, top 4 dans ${pct(t.top4!)} des cas.`}</p>
  ${t.byComp.length ? `<table class="gap"><tr><th>Compo</th><th>Parties</th><th>Toi</th><th>Méta</th></tr>${t.byComp.map((b) => `<tr><td>${esc(b.name)}</td><td>${b.games}</td><td>${num(b.avg)}</td><td>${num(b.meta)}</td></tr>`).join("")}</table>` : ""}
  ${t.habits.length ? `<h2 class="gap">Ce qui revient le plus</h2><ul class="find-list">${t.habits.slice(0, 5).map((h) => `<li class="mal">${esc(h.title)} <span class="dim">(${h.games} partie${h.games > 1 ? "s" : ""})</span></li>`).join("")}</ul>` : ""}</div>
  <div>${games.slice(0, 30).map((g) => `<section><h2>${new Date(g.log.startedAt).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" })}, ${esc(g.compName ?? "compo non reconnue")}</h2><p class="row"><label>Place <select data-place="${g.log.id}"><option value="">?</option>${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<option ${g.log.placement === n ? "selected" : ""}>${n}</option>`).join("")}</select></label><button data-del="${g.log.id}">Supprimer</button></p><ul class="find-list" style="margin-top:10px">${g.findings.map((f) => `<li class="${f.kind}"><b>${esc(f.title)}</b><br><span class="dim">${esc(f.detail)}</span></li>`).join("")}</ul></section>`).join("")}</div></div>`;
}
function appBadge() {
  const a = v.app;
  if (a.state === "prete") return `<button class="main" data-act="appInstall">Installer la version ${esc(a.next)}</button>`;
  return a.state === "telechargement" ? `<span class="dim">Version ${esc(a.next)} : ${a.percent} %</span>` : "";
}
function appStatus() {
  const a = v.app;
  return { aucune: a.message, recherche: "Recherche…", attente: `Version ${a.next} trouvée. Elle se téléchargera quand tu arrêteras la lecture.`, telechargement: `Téléchargement de la version ${a.next} : ${a.percent} %`, prete: `Version ${a.next} prête. L'appli redémarre toute seule, tes réglages et tes parties sont gardés.`, erreur: a.message, manuelle: "Cette copie ne peut pas se mettre à jour. Installe JarvisTFT avec le fichier « Setup » pour en profiter." }[a.state];
}
function reglages() {
  const s = shots[shotI], zl = zones ? zoneList(zones) : [];
  return `<section><h2>Version ${esc(v.app.version)}</h2><p class="row">${v.app.state === "prete" ? `<button class="main" data-act="appInstall">Installer la version ${esc(v.app.next)}</button>` : v.app.state === "aucune" || v.app.state === "erreur" ? `<button data-act="appCheck">Chercher une mise à jour</button>` : ""}<span class="${v.app.state === "erreur" ? "hot" : "dim"}">${esc(appStatus())}</span></p></section>
  <section><h2>Données</h2><p>${esc(v.data.set)}, ${v.data.comps} compos, téléchargées le ${new Date(v.data.fetchedAt).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" })}. Mise à jour automatique une fois par jour.</p><p class="row" style="margin-top:8px"><button data-act="refresh">Mettre à jour les compos</button><label>Noms affichés <select id="lang"><option value="en" ${v.lang === "en" ? "selected" : ""}>comme dans le jeu en anglais</option><option value="fr" ${v.lang === "fr" ? "selected" : ""}>comme dans le jeu en français</option></select></label><span class="dim">${esc(v.data.status)}</span></p></section>
  <section><h2>Lecture de l'écran</h2><p class="dim">${v.scan.manual ? "Zones réglées à la main." : "Les zones sont trouvées toutes seules, sur n'importe lequel de tes écrans. Rien à régler."} Pour contrôler : clique, puis affiche TFT avec la boutique ouverte.</p><p class="row" style="margin-top:8px"><button class="main" data-act="shot">Vérifier la lecture</button>${shots.length > 1 ? shots.map((_, i) => `<button data-shot="${i}" ${i === shotI ? 'class="on"' : ""}>Écran ${i + 1}</button>`).join("") : ""}${v.scan.manual ? `<button data-act="autoz">Revenir au réglage automatique</button>` : ""}<span>${esc(calMsg)}</span></p>
  ${checks ? `<table class="gap" id="check" style="max-width:820px"><tr><th>Zone</th><th>Extrait</th><th>Texte brut</th><th>Compris</th></tr>${checks.rows.map((r) => `<tr><td>${esc(r.label)}</td><td><img src="${r.image}" alt="" style="height:26px;display:block"></td><td class="dim">${esc(r.raw || "–")}</td><td class="${r.value === "?" ? "hot" : "ok"}">${esc(r.value)}</td></tr>`).join("")}</table>` : ""}
  ${s ? `<p class="gap"><button data-act="manual">${manual ? "Fermer le réglage à la main" : "Les extraits sont décalés ? Régler à la main"}</button> <button data-act="saveShot">Enregistrer la capture</button> <span class="dim">dans Images/JarvisTFT, sans la colonne des joueurs, pour signaler une erreur</span></p>${manual ? `<p style="margin:10px 0"><b>${calI < zl.length ? `Trace : ${esc(zl[calI]!.label)}` : "Toutes les zones sont tracées"}</b>. Pour un nom, prends toute la bande jusqu'à la pièce, pas seulement le nom affiché.<span class="row" style="margin-top:6px">${zl.map((z, i) => `<button data-zone="${i}" ${i === calI ? 'class="main"' : ""}>${esc(z.label)}</button>`).join("")}<button data-act="test">Tester</button><button data-act="savez">Enregistrer</button></span></p><div class="cal"><img src="${s.image}" alt="Capture" draggable="false">${zl.map((z, i) => `<div class="${i === calI ? "cur" : ""}" style="left:${z.zone.x * 100}%;top:${z.zone.y * 100}%;width:${z.zone.w * 100}%;height:${z.zone.h * 100}%"></div>`).join("")}</div>` : ""}` : ""}</section>
  ${v.learnedItems ? `<section><h2>Objets que tu as nommés</h2><p class="row"><span>${v.learnedItems} icône${v.learnedItems > 1 ? "s" : ""}.</span><button data-act="forgetItems">Tout oublier</button><span class="dim">si tu t'es trompé de nom</span></p></section>` : ""}
  <section><h2>Raccourcis en partie</h2><table style="max-width:560px"><tr><td>Ctrl + Maj + J</td><td>Afficher ou masquer l'overlay</td></tr><tr><td>Ctrl + Maj + K</td><td>Laisser passer les clics à travers l'overlay</td></tr><tr><td>Ctrl + Maj + L</td><td>Épingler la compo suivante du top 5</td></tr><tr><td>Ctrl + Maj + S</td><td>Démarrer ou arrêter la lecture</td></tr></table></section>
  <section><h2>À savoir</h2><p class="dim" style="max-width:70ch">JarvisTFT lit l'image de ton écran. Il ne lit pas la mémoire du jeu et ne clique jamais à ta place. Les règles de Riot pour TFT refusent les applis qui adaptent leurs suggestions à la partie en cours : utiliser la lecture en direct en classé se fait à tes risques. JarvisTFT n'est ni approuvé ni soutenu par Riot Games.</p></section>`;
}
function overlayView() {
  const s = v.state;
  return `<div class="ovl"><div class="top"><b>${s.round}</b><span>niv. ${s.level}</span><span>${s.gold} or</span><span class="grow ${v.scan.ok ? "ok" : "hot"}">${v.scan.on ? (v.scan.ok ? "" : "TFT non lu") : "lecture arrêtée"}</span>${v.overlay.locked ? `<span class="dim">clics ignorés</span>` : `<button data-act="add">+ drop</button>`}</div><div class="body">${adding ? finder("own", "Nom du champion, puis Entrée") : ""}${unknown()}${signals(3)}${plan()}<div style="margin-top:4px">${v.live.ranked.slice(0, 5).map((r, i) => row(r, i, true)).join("")}</div></div></div>`;
}

/** Redessine en gardant le champ actif, son texte et la position de défilement. */
function draw() {
  const a = document.activeElement as HTMLInputElement | null, keep = a?.id && a.tagName === "INPUT" ? { id: a.id, val: a.value, s: a.selectionStart } : null, sc = [...document.querySelectorAll("main,.detail>*,.body")].map((e) => e.scrollTop);
  const views: Record<string, () => string> = { partie, compos, analyse, reglages };
  $("#app")!.innerHTML = isOverlay ? overlayView() : `<div class="app"><header><h1>JarvisTFT</h1><nav>${[["partie", "En partie"], ["compos", "Compos"], ["analyse", "Analyse"], ["reglages", "Réglages"]].map(([k, n]) => `<button data-tab="${k}" ${k === tab ? 'aria-current="page"' : ""}>${n}</button>`).join("")}</nav><span class="grow"></span>${appBadge()}</header><main>${views[tab]!()}</main></div>`;
  [...document.querySelectorAll("main,.detail>*,.body")].forEach((e, i) => { e.scrollTop = sc[i] ?? 0; });
  if (keep) { const n = document.getElementById(keep.id) as HTMLInputElement | null; if (n) { n.value = keep.val; n.focus(); try { n.setSelectionRange(keep.s, keep.s); } catch { /* champ numérique */ } if (n.dataset.find) results(n); } }
}
const pool = (k: string) => (k === "item" || k === "learn" ? Object.values(meta.items).filter((i) => !i.id.startsWith("DA_Component_")) : k === "augment" ? Object.values(meta.augments) : Object.values(meta.units)) as { id: string; name: string }[];
function results(i: HTMLInputElement) { const k = i.dataset.find!; $(`#r-${k}`)!.innerHTML = search(i.value, pool(k), 6).map((x) => `<li><button data-pick="${k}" data-id="${esc(x.id)}">${k === "own" || k === "shop" ? pic(x.id) : ""}${esc(x.name)}</button></li>`).join(""); }
function pick(k: string, id: string) {
  const input = $<HTMLInputElement>(`#f-${k}`); if (input) input.value = "";
  if (k === "own") send({ type: "own", id, delta: 1 });
  else if (k === "item") send({ type: "item", id, delta: 1 });
  else if (k === "learn") { const u = v.unknownItems[0]; if (u) send({ type: "learnItem", rgb: u.rgb, id }); }
  else if (k === "augment") send({ type: "augment", id, on: true });
  else { const f = v.state.shop.indexOf(null); send({ type: "shop", slot: f < 0 ? 0 : f, id }); }
  if (isOverlay) { adding = false; send({ type: "overlayFocus", on: false }); }
}
async function go(t: string) { tab = t; if (t === "analyse") hist = await jarvis.history(); draw(); }
async function act(a: string) {
  if (a === "scan") send({ type: "scan", on: !v.scan.on });
  else if (a === "overlay") send({ type: "overlay", visible: !v.overlay.visible });
  else if (a === "ignoreItem") { const u = v.unknownItems[0]; if (u) send({ type: "learnItem", rgb: u.rgb, id: null }); }
  else if (a === "forgetItems") send({ type: a });
  else if (a === "refresh") send({ type: "refresh" });
  else if (a === "appCheck" || a === "appInstall") send({ type: a });
  else if (a === "add") { adding = !adding; send({ type: "overlayFocus", on: adding }); draw(); $("#f-own")?.focus(); }
  else if (a === "end") { const p = Number($<HTMLSelectElement>("#place")!.value); send({ type: "endGame", placement: p || null }); await go("analyse"); }
  else if (a === "shot") {
    checks = null;
    for (let i = 4; i > 0; i--) { calMsg = `Affiche TFT… ${i}`; draw(); await new Promise((r) => setTimeout(r, 1000)); }
    try {
      shots = await jarvis.capture(); calMsg = "Lecture…"; draw();
      let best = -1;
      for (const [i, s] of shots.entries()) { const c = await jarvis.check(s.displayId, s.zones); if (c.score > best) { best = c.score; checks = c; shotI = i; } }
      zones = structuredClone(shots[shotI]!.zones); calI = 0; calMsg = best >= 3 ? `TFT reconnu : ${checks!.place}` : "TFT non reconnu sur cette capture";
    } catch (e) { calMsg = `Vérification impossible : ${(e as Error).message}`; }
    draw();
  } else if (a === "test" && zones) { try { checks = await jarvis.check(shots[shotI]!.displayId, zones); calMsg = "Capture relue"; } catch (e) { calMsg = (e as Error).message; } draw(); }
  else if (a === "saveShot" && shots[shotI]) send({ type: "saveShot", displayId: shots[shotI]!.displayId });
  else if (a === "manual") { manual = !manual; draw(); }
  else if (a === "savez" && zones) { send({ type: "zones", zones, displayId: shots[shotI]!.displayId }); calMsg = "Zones enregistrées"; draw(); }
  else if (a === "autoz") { send({ type: "zones", zones: null, displayId: "" }); calMsg = ""; draw(); }
}
document.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("[data-tab],[data-act],[data-pin],[data-sel],[data-buy],[data-here],[data-own],[data-part],[data-item],[data-aug],[data-pick],[data-del],[data-shot],[data-zone]"); if (!b) return;
  const d = b.dataset;
  if (d.tab) void go(d.tab); else if (d.act) void act(d.act);
  else if (d.pin) send({ type: "pin", id: v.state.pinned === d.pin ? null : d.pin });
  else if (d.sel) { sel = d.sel; draw(); } else if (d.buy) send({ type: "buy", slot: Number(d.buy) });
  else if (d.here) send({ type: "onBoard", id: d.here });
  else if (d.own) send({ type: "own", id: d.own, delta: Number(d.d) }); else if (d.part) send({ type: "component", id: d.part, delta: 1 });
  else if (d.item) send({ type: "item", id: d.item, delta: -1 }); else if (d.aug) send({ type: "augment", id: d.aug, on: false });
  else if (d.pick) pick(d.pick, d.id!); else if (d.del) { send({ type: "deleteGame", id: d.del }); void go("analyse"); }
  else if (d.shot) { shotI = Number(d.shot); zones = structuredClone(shots[shotI]!.zones); void act("test"); } else if (d.zone) { calI = Number(d.zone); draw(); }
});
document.addEventListener("contextmenu", (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>("[data-part]"); if (b) { e.preventDefault(); send({ type: "component", id: b.dataset.part!, delta: -1 }); } });
document.addEventListener("input", (e) => { const i = e.target as HTMLInputElement; if (i.dataset.find) results(i); else if (i.id === "filter") { filter = i.value; draw(); } });
document.addEventListener("keydown", (e) => { const i = e.target as HTMLInputElement; if (e.key === "Enter" && i.dataset?.find) { const f = search(i.value, pool(i.dataset.find), 1)[0]; if (f) pick(i.dataset.find, f.id); } else if (e.key === "Escape" && adding) { adding = false; send({ type: "overlayFocus", on: false }); draw(); } });
document.addEventListener("change", (e) => {
  const i = e.target as HTMLInputElement;
  if (i.id === "lang") send({ type: "lang", lang: i.value as "fr" | "en" }); else if (i.id === "style") { styleF = i.value; draw(); } else if (i.id === "round") send({ type: "set", round: i.value }); else if (i.id === "level") send({ type: "set", level: Number(i.value) }); else if (i.id === "gold") send({ type: "set", gold: Number(i.value) });
  else if (i.dataset.place) { if (i.value) { send({ type: "placement", id: i.dataset.place, placement: Number(i.value) }); void go("analyse"); } }
});
let from: { x: number; y: number } | null = null;
const at = (e: MouseEvent) => { const r = $(".cal")!.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) }; };
document.addEventListener("mousedown", (e) => { if ((e.target as HTMLElement).closest(".cal")) from = at(e); });
document.addEventListener("mousemove", (e) => { const box = $(".cal .cur"); if (!from || !box) return; const p = at(e); Object.assign(box.style, { left: `${Math.min(p.x, from.x) * 100}%`, top: `${Math.min(p.y, from.y) * 100}%`, width: `${Math.abs(p.x - from.x) * 100}%`, height: `${Math.abs(p.y - from.y) * 100}%` }); });
document.addEventListener("mouseup", (e) => {
  if (!from || !zones || !$(".cal")) { from = null; return; }
  const p = at(e), z: Zone = { x: Math.min(p.x, from.x), y: Math.min(p.y, from.y), w: Math.abs(p.x - from.x), h: Math.abs(p.y - from.y) }; from = null;
  if (z.w < 0.004 || z.h < 0.004) return;
  const k = zoneList(zones)[calI]?.key; if (!k) return;
  if (k.startsWith("shop")) zones.shop[Number(k.slice(4))] = z; else zones[k as "round" | "level" | "gold"] = z;
  calI++; draw();
});
if (isOverlay) document.body.classList.add("ov");
void (async () => { meta = await jarvis.meta(); v = await jarvis.view(); draw(); jarvis.onView((n) => { v = n; if (from) return; if (tab === "analyse" && !isOverlay) { void jarvis.history().then((h) => { hist = h; draw(); }); } else if (isOverlay || tab === "partie" || tab === "reglages") draw(); }); jarvis.onMeta(async () => { meta = await jarvis.meta(); draw(); }); })();
