// L'INSTANCE ADN FAMILY DU PLAYER DE DOCUMENTS — tout le code de ce dépôt.
//
// Le player est une dépendance npm, jamais une copie : `discovery-media-player`, dépôt
// public, AGPL-3.0. Une correction du cœur profite à toutes ses instances au déploiement
// suivant. Ce fichier ne fait que deux choses — construire le contexte, et déléguer.
//
// ⚠️ AUCUN SECRET ICI. Ce dépôt est public : c'est une obligation de l'AGPL, et c'est sain.
// Tout ce qui est confidentiel vit dans les variables d'environnement Vercel. Un câblage
// qu'on ne pourrait pas publier contiendrait quelque chose qui n'a rien à y faire.
//
// ⚠️ RIEN À REMPLACER DANS LE CONTEXTE. On avait prévu d'y réécrire `identity.canManageShares`
// et `branding.forKey` ; le contexte autonome les délègue déjà à deux routes de l'hôte,
// désignées par `PLAYER_HOST_AUTHZ_URL` et `PLAYER_HOST_BRAND_URL`. Nos routes existent et
// répondent au bon format. Configurer suffit — le code qu'on n'écrit pas ne diverge pas.
//
// ⚠️ VERSION ÉPINGLÉE À L'EXACT (voir package.json), jamais en `^`. Un accent circonflexe
// ferait arriver en production une version que personne n'a décidé de déployer — or la règle
// du contrat veut que le player parte AVANT ses hôtes, ce qui suppose quelqu'un pour décider.
// Monter de version est donc un commit ici, délibéré et relu.
//
// Ce fichier a un temps rempli lui-même `req.query` et `req.body` : le gestionnaire les lit
// (convention serverless) et un serveur HTTP nu ne les fournit pas — l'absence produisait une
// page « lien révoqué » au lieu d'une erreur de branchement. Corrigé dans le cœur depuis
// 0.1.4, qui retrouve les deux depuis la requête. On a donc retiré notre repli plutôt que de
// recopier un comportement qui vit désormais en amont.

const player = require("discovery-media-player");
const { createStandaloneContext } = require("discovery-media-player/context/standalone");

// Une seule construction par démarrage à froid. Le contexte lit l'environnement : rien de
// ce qui suit ne connaît ADV autrement que par des URL et un secret partagé.
player.init(createStandaloneContext(process.env));

// ⚠️ RUSTINE TEMPORAIRE — LES IMAGES JPEG 2000 ET JBIG2 (20/12/2026). À RETIRER À LA MONTÉE EN 0.1.193.
//
// En 0.1.192, aucun `getDocument` du player ne passe `wasmUrl` : pdf.js ne trouve pas `openjpeg.wasm`
// ni `jbig2.wasm`, et dessine la page SANS ses images JPEG 2000 / JBIG2, sans erreur visible. Vu sur
// un diagnostic amiante envoyé dans un pli : la vignette d'ADV montrait logo et photo, la
// visionneuse les effaçait en prenant sa place. Corrigé dans le cœur (discovery-media-player#673),
// mais sa publication passe par GitHub Actions, bloquées ce jour-là (verrou de facturation du compte).
//
// Ce câblage-ci ne passe pas par Actions : Vercel le déploie seul. D'où, en attendant, deux gestes
// qui reproduisent EXACTEMENT ceux de #673 — même route, même préfixe — pour que la montée de version
// prenne le relais sans rien changer pour un navigateur :
//   1. servir les quatre décodeurs sous `?asset=pdfwasm&f=/<fichier>` ;
//   2. ajouter `wasmUrl` aux trois appels `getDocument` de la page servie.
//
// ⚠️ ELLE S'ÉTEINT SEULE hors de la 0.1.192 : une autre version passe tout droit au player, qui sert
// alors lui-même la route. Une réécriture de texte sur une version qu'on n'a pas lue serait un pari.
// ⚠️ ET ELLE NE PEUT RIEN CASSER DE PLUS : si le texte attendu n'est pas dans la page, la page part
// telle quelle — c'est-à-dire comme avant la rustine.
const RUSTINE_ACTIVE = require("discovery-media-player/package.json").version === "0.1.192";
const PREFIXE_DECODEURS = "/api/doc?asset=pdfwasm&f=/";
const APPEL_SANS = "isEvalSupported:false})";
const APPEL_AVEC = `isEvalSupported:false,wasmUrl:${JSON.stringify(PREFIXE_DECODEURS)}})`;

// Liste FERMÉE, chemins en toutes lettres : `f` vient de l'URL (le lire comme un chemin ouvrirait le
// disque), et le traceur de Vercel n'embarque qu'un fichier qu'il voit nommé.
function cheminDecodeur(nom) {
  if (nom === "openjpeg.wasm") return require.resolve("pdfjs-dist/wasm/openjpeg.wasm");
  if (nom === "openjpeg_nowasm_fallback.js") return require.resolve("pdfjs-dist/wasm/openjpeg_nowasm_fallback.js");
  if (nom === "jbig2.wasm") return require.resolve("pdfjs-dist/wasm/jbig2.wasm");
  if (nom === "jbig2_nowasm_fallback.js") return require.resolve("pdfjs-dist/wasm/jbig2_nowasm_fallback.js");
  return null;
}

function servirDecodeur(res, nom) {
  let octets = null;
  try { const chemin = cheminDecodeur(nom); if (chemin) octets = require("node:fs").readFileSync(chemin); } catch { /* absent */ }
  if (!octets) {
    res.statusCode = 404;
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.end("actif indisponible");
    return;
  }
  res.statusCode = 200;
  // Le repli est chargé par `import()` : sous un autre type, le navigateur refuse le module.
  res.setHeader("Content-Type", nom.endsWith(".js") ? "text/javascript; charset=utf-8" : "application/wasm");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  res.setHeader("Content-Length", String(octets.length));
  res.end(octets);
}

// Les pages partent par un seul `res.end(html)`, sans `Content-Length` : on réécrit ce corps-là, et
// seulement s'il est du HTML qui contient l'appel attendu et pas encore `wasmUrl`.
function avecDecodeurs(res) {
  const fin = res.end;
  res.end = function (corps, ...reste) {
    try {
      const type = String(res.getHeader("Content-Type") || "");
      if (typeof corps === "string" && type.startsWith("text/html") && corps.includes(APPEL_SANS) && !corps.includes("wasmUrl:")) {
        corps = corps.split(APPEL_SANS).join(APPEL_AVEC);
        if (!res.headersSent && res.getHeader("Content-Length") != null) res.setHeader("Content-Length", String(Buffer.byteLength(corps)));
      }
    } catch { /* la page part telle quelle */ }
    return fin.call(this, corps, ...reste);
  };
}

module.exports = (req, res) => {
  if (RUSTINE_ACTIVE) {
    let q = null;
    try { q = new URL(req.url || "", "http://interne").searchParams; } catch { /* le player jugera */ }
    if (q && req.method === "GET" && q.get("asset") === "pdfwasm") return servirDecodeur(res, String(q.get("f") || "").replace(/^\//, ""));
    avecDecodeurs(res);
  }
  return player.handler(req, res);
};
