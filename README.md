# JarvisTFT

Assistant pour Teamfight Tactics sur Windows. Il lit ta boutique à l'écran, compare ta partie aux compos de
[MetaTFT](https://www.metatft.com/comps) et affiche dans un overlay les compos les plus proches, ce que ta boutique
rend possible et le rythme habituel de chaque compo. Après la partie, il analyse tes choix.

## À lire avant de l'utiliser en classé

- **Règles de Riot.** La [politique TFT](https://developer.riotgames.com/docs/tft) refuse les applis dont les
  suggestions s'adaptent à la partie en cours. La lecture en direct entre dans ce cas : tu l'utilises à tes risques.
  Les onglets Compos et Analyse, eux, ne lisent rien pendant la partie.
- **Vanguard.** JarvisTFT ne lit pas la mémoire du jeu, n'y injecte rien, ne clique pas et ne se cache pas. Riot n'a
  rien publié de précis sur la lecture d'écran, donc rien ne garantit qu'elle soit acceptée.
- JarvisTFT n'est ni approuvé ni soutenu par Riot Games ou MetaTFT.

## Installation et mises à jour

Installe le fichier `JarvisTFT-Setup` de la [dernière version](https://github.com/aurelinkk/JarvisTFT/releases/latest).
Ensuite, l'appli cherche les nouvelles versions au lancement puis toutes les 3 heures, les télécharge hors partie et
affiche un bouton « Installer la version … » en haut. Sans clic, l'installation se fait à la fermeture de l'appli.

Le dépôt doit rester public : sans ça, l'appli ne peut pas télécharger les nouvelles versions.

## Première utilisation

1. Affiche TFT en fenêtré sans bordure, ou en fenêtre agrandie. L'appli trouve toute seule l'écran et les zones à lire.
2. Dans **En partie**, clique sur « Lire l'écran » puis « Afficher l'overlay ». Tu peux le faire en pleine partie.
3. Un doute ? **Réglages > Vérifier la lecture** prend une capture et montre, zone par zone, l'extrait, le texte lu et ce
   que l'appli a compris. Si les extraits sont décalés, un réglage à la main est proposé juste en dessous, avec un bouton
   pour enregistrer la capture (sans la colonne des joueurs) et signaler l'erreur.

La lecture se met en pause quand la fenêtre de JarvisTFT ou l'overlay cache une zone lue : garde l'overlay loin de la
boutique, de l'or, du round et de tes traits.

Les noms s'affichent comme dans le jeu en anglais ou en français, au choix. La lecture reconnaît les deux.

| Raccourci | Effet |
|---|---|
| Ctrl + Maj + J | Afficher ou masquer l'overlay |
| Ctrl + Maj + K | Laisser passer les clics à travers l'overlay |
| Ctrl + Maj + L | Épingler la compo suivante du top 5 |
| Ctrl + Maj + S | Démarrer ou arrêter la lecture |

## Ce qui est lu, ce qui est à saisir

| Lu à l'écran | À saisir en un clic |
|---|---|
| Boutique, or, niveau, round, traits | Champions gardés au banc : drops, box, orbes |
| Champions posés, avec leurs étoiles quand c'est sûr | Le bon champion quand deux équipes donnent les mêmes traits |
| Achats (la case se vide et l'or baisse du bon montant) | Ventes, augments |
| Composants et objets, portés ou au banc, entre les combats | Emblèmes et objets propres au set : à nommer une fois |

Pendant un gros roll, un achat suivi d'un roll immédiat peut être manqué : corrige avec + et −.

## Fiabilité

`npm run fiabilite` mesure si le moteur retrouve la compo finale à partir d'un board de début qu'il n'a jamais vu.
Ces chiffres sont optimistes : MetaTFT ne publie que les débuts de partie les plus joués de chaque compo.
La lecture d'écran a été réglée sur deux vraies captures du Set 19 (1920 x 1080, client anglais), puis mesurée sur des
imitations de l'interface. Les autres résolutions supposent que l'interface suit la hauteur de la fenêtre.

Les champions posés ne sont pas reconnus à leur apparence : ils sont déduits. Le panneau donne le nombre exact de chaque
trait, et très peu d'équipes donnent ces nombres. Les cas proches sont départagés par les achats vus, les étoiles, les
objets et ce qui se joue. Quelques champions ont les mêmes traits (Taric et Zac, Kayn et Yone, Elise et Shyvana) ou un seul
d'écart (Lillia et Leona) : si le doute reste, l'appli pose la question. `npm run fiabilite-board` mesure tout ça.

Le panneau de traits est transparent : sur une arène claire, le texte gris se confond avec le décor. L'appli isole donc les
lettres de ce qui les entoure, compare les chiffres à ceux du jeu et retient l'icône d'un trait une fois son nom lu. Au-delà
de neuf traits, le jeu affiche « 1+ » : ces lignes cachées sont comptées. Collab change de champions à chaque partie, il n'est
donc jamais utilisé pour deviner l'équipe. Quand trop de lignes manquent, l'appli préfère ne rien afficher.

Les objets sont reconnus en comparant chaque case aux icônes publiées par CommunityDragon, réduites dans
`data/icones.json` (`npm run maj-icones` pour les régénérer). Sur la vraie capture du 6-2, les 14 objets portés sont justes.
Une icône absente de ces fichiers est montrée au joueur, qui la nomme : elle est ensuite reconnue sur son ordinateur.
Un gain est retenu après deux lectures, une perte seulement si elle dure, et rien n'est déduit pendant un combat.

Le panneau de traits affiche ceux du joueur que tu regardes : reste sur ton board pour qu'ils soient justes.

Les probabilités de roll ne tiennent compte que de tes propres exemplaires, pas de ceux des adversaires.

## Données

Téléchargées une fois par jour depuis l'API non officielle de MetaTFT, puis gardées en local. Un téléchargement
incomplet est refusé et les données précédentes restent en place. Aucune statistique d'augment n'est affichée.

## Développement

```bash
npm install
npm start          # lance l'appli
npm test           # tests
npm run dist       # installateur Windows dans release/
```

Pour publier une version, change le numéro dans `package.json` et envoie sur `main`. GitHub teste, fabrique
l'installateur, vérifie sous Windows qu'une appli installée sait se mettre à jour, puis publie.

`src/core` contient toute la logique, sans dépendance à Electron. `src/main` gère les fenêtres et la lecture d'écran,
`src/ui` l'affichage.
