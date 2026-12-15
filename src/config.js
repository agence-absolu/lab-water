// Réglages de la scène, en unités monde (1 ≈ la hauteur du logo).

// Zone simulée de la surface : les vagues s'y propagent, le logo y est centré.
// Au-delà, la piscine continue, eau calme.
export const POOL = { width: 7, depth: 3.5 };

// Largeur du logo.
export const LOGO_WIDTH = 4.6;

// Profondeur de la piscine (surface en y = 0, carrelage en y = -depth).
export const POOL_DEPTH = 0.5;

// Bloc de glace posé au fond : épaisseur et arrondi des arêtes (intact puis fondu).
export const ICE = { height: 0.22, edge: 0.012, meltedEdge: 0.07 };

// Résolutions : simulation de vagues et champ de distance du logo.
export const SIM_SIZE = { x: 512, y: 256 };
export const SDF_SIZE = { x: 2048, y: 1024 };

// Pas de simulation par seconde (indépendant du taux d'images) : règle la vitesse des vagues.
export const SIM_RATE = 180;

// Chronologie de l'animation, en secondes.
export const TIMELINE = {
  // Le glaçon est là dès la première image.
  dropShow: 1.2, // la goutte apparaît en suspension
  dropFall: 1.55, // et commence sa chute
  dropImpact: 2.2, // la glace commence à fondre dès l'impact
  warpDuration: 0.6, // montée de la déformation par les vagues
  rebound: 2.65, // une gouttelette de rebond retombe
  meltDuration: 2.6,
  loop: 9.8,
};

// Hauteur de départ de la goutte au-dessus de l'eau.
export const DROP_HEIGHT = 1.3;
