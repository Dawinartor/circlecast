// Display names of the pagers (shown as sender on the other pagers)
// New pagers get a random name from the pool unless the admin picks one.
// The pool can be changed without a deploy: app setting NAME_POOL, comma-separated,
// e.g. "Nebelfuchs, Funkfalke, Sternenotter". Without the setting DEFAULT_POOL applies.
const crypto = require('node:crypto');
const { table } = require('./clients');

const MAX_NAME_LENGTH = 14;
const RESERVED = ['circlecast', 'admin'];   // used by announcements, never a pager name

const DEFAULT_POOL = [
  // Wetter und Polarlicht (11)
  'Nebelfuchs', 'Wolkenwal', 'Blitzbiber', 'Frostfink', 'Sturmmöwe',
  'Nordlichtelch', 'Polarluchs', 'Tundratukan', 'Dämmerdohle', 'Glutigel',
  'Lavalurch',
  // Funk, Signale und Elektronik (10)
  'Funkfalke', 'Funkenfuchs', 'Radarrabe', 'Sonarsittich', 'Signalspecht',
  'Echoeule', 'Pixelpanda', 'Neonnashorn', 'Glitchgecko', 'Laserlama',
  // Tempo und Übertreibung (7)
  'Turbotapir', 'Turbotaube', 'Hyperhamster', 'Megamaulwurf', 'Raketenrobbe',
  'Zebrazeppelin', 'Pinguinpilot',
  // Mond, Sterne und Kometen (14)
  'Sternenotter', 'Kometenkatze', 'Mondmarder', 'Lunadachs', 'Orbitotter',
  'Kosmoskauz', 'Plasmapinguin', 'Driftdelfin', 'Gummigalaxie', 'Kiwikomet',
  'Kuschelkomet', 'Meteormops', 'Ufo-Uhu', 'Nebelnarwal',
  // Steine und Kristalle (3)
  'Quarzkrähe', 'Zirkonzebra', 'Bernsteinbär',
  // Essen und Naschkram (15)
  'Tofutiger', 'Knusperkoala', 'Puddingpuma', 'Waffelwaran', 'Zuckerzyklop',
  'Döner-Dino', 'Lakritzlöwe', 'Bananenbaron', 'Gurkengorilla', 'Muffinmammut',
  'Kometenkeks', 'Brokkolibaron', 'Nudelnebel', 'Schnitzelsonde', 'Toasterotter',
  // Party und Musik (6)
  'Konfettikrake', 'Glitzergnu', 'Discodachs', 'Bassbussard', 'Trommeltukan',
  'Blinkbison',
  // Zappelig und albern (7)
  'Wackelwombat', 'Zappelzander', 'Kicherkondor', 'Hupfhummel', 'Quietscheente',
  'Zottelzentaur', 'Kaktuskobra',
  // Gemütlich (3)
  'Sofasaurier', 'Schlummerschaf', 'Funkenfaultier',
  // Teilchenphysik (16)
  'Photonpudel', 'Quarkqualle', 'Quantenqualle', 'Neutronnerz', 'Gluonglucke',
  'Myonmeise', 'Higgshase', 'Bosonbüffel', 'Fermionfalter', 'Teilchentiger',
  'Spinspatz', 'Tachyontaube', 'Gravitongans', 'Protonpony', 'Elektronelch',
  'Positronpute',
  // Raumzeit, Wärme und Licht (8)
  'Wurmlochwurm', 'Raumzeitreh', 'Entropieente', 'Vakuumvielfraß', 'Kernfusionfink',
  'Isotopigel', 'Spektralspecht', 'Frequenzfrosch',
  // Physikalische Einheiten (8)
  'Amperamsel', 'Voltvogel', 'Ohmotter', 'Wattwurm', 'Joulejaguar',
  'Kelvinkiwi', 'Hertzhase', 'Teslatiger',
  // Chemische Elemente (13)
  'Carbonkoi', 'Heliumhuhn', 'Argonaffe', 'Kryptonkrabbe', 'Xenonzebu',
  'Titantapir', 'Kobaltkranich', 'Natriumnashorn', 'Kaliumkamel', 'Lithiumlemur',
  'Wolframwombat', 'Schwefelschwan', 'Ozonorca',
  // Moleküle und Reaktionen (8)
  'Molekülmaus', 'Atomameise', 'Ionenigel', 'Benzolbiber', 'Polymerpuma',
  'Phenolpfau', 'Reagenzrabe', 'Bunsenbär',
  // Zellen und Gene (6)
  'Zellzebra', 'DNA-Dackel', 'Genomgecko', 'Ribosomrobbe', 'Plasmidpinguin',
  'Enzymesel',
  // Nerven und Körper (4)
  'Synapsenspatz', 'Neuronnarwal', 'Hormonhai', 'Proteinpelikan',
  // Mikroben und Urzeit (6)
  'Bakterienbär', 'Mikrobenmolch', 'Amöbenaal', 'Pantoffelpony', 'Hefeheld',
  'Fossilfasan',
  // Planeten (6)
  'Marsmurmel', 'Venusvielfraß', 'Merkurmarder', 'Jupiterjaguar', 'Saturnsittich',
  'Plutoplankton',
  // Tiefer Weltraum (9)
  'Pulsarpanther', 'Quasarquokka', 'Nebulanatter', 'Galaxiegeier', 'Asteroidadler',
  'Supernovaspatz', 'Lichtjahrlama', 'Parsecpapagei', 'Zenitzebra',
  // Mathematik (13)
  'Matrixmaus', 'Vektorwiesel', 'Integraligel', 'Fraktalfuchs', 'Primzahlpanda',
  'Pi-Pinguin', 'Sinusschnecke', 'Kosinuskatze', 'Tangenstapir', 'Logarithmolch',
  'Wurzelwiesel', 'Kurvenkranich', 'Möbiusmolch',
  // Forschung im Labor (7)
  'Petripony', 'Mikroskopmeise', 'Laborluchs', 'Hypothesenhuhn', 'Formelfalke',
  'Theorietapir', 'Datendackel',
];

const clean = (name) => String(name ?? '').replace(/\s+/g, ' ').trim();
const key = (name) => clean(name).toLocaleLowerCase('de');

function pool() {
  const fromSetting = String(process.env.NAME_POOL ?? '').split(',').map(clean)
    .filter((n) => n && [...n].length <= MAX_NAME_LENGTH && !RESERVED.includes(key(n)));
  return fromSetting.length ? fromSetting : DEFAULT_POOL;
}

// Names held by a pager or reserved by a PIN that is still valid.
// exceptDeviceId: ignore this pager (it may keep its own name when renamed)
async function takenNames(exceptDeviceId) {
  const taken = new Set(RESERVED);
  const devices = await table('Devices');
  for await (const d of devices.listEntities({ queryOptions: { filter: "PartitionKey eq 'device'" } })) {
    if (d.name && d.rowKey !== exceptDeviceId) taken.add(key(d.name));
  }
  const now = new Date();
  const pairings = await table('Pairings');
  for await (const p of pairings.listEntities({ queryOptions: { filter: "PartitionKey eq 'pin' and used eq false" } })) {
    if (p.name && new Date(p.expiresAt) > now) taken.add(key(p.name));
  }
  return taken;
}

// Random free name from the pool. When all are taken, a name gets a number.
async function randomName(exceptDeviceId) {
  const names = pool();
  const taken = await takenNames(exceptDeviceId);
  const free = names.filter((n) => !taken.has(key(n)));
  if (free.length) return free[crypto.randomInt(free.length)];

  for (let i = 2; i < 100; i++) {
    const base = names[crypto.randomInt(names.length)];
    const candidate = `${[...base].slice(0, MAX_NAME_LENGTH - String(i).length - 1).join('')} ${i}`;
    if (!taken.has(key(candidate))) return candidate;
  }
  throw new Error('No free name found');
}

// Checks a name picked by the admin. Returns an error message, or null if it is fine.
async function checkName(name, exceptDeviceId) {
  const n = clean(name);
  if (!n) return 'Bitte einen Namen angeben.';
  if ([...n].length > MAX_NAME_LENGTH) return `Höchstens ${MAX_NAME_LENGTH} Zeichen.`;
  const taken = await takenNames(exceptDeviceId);
  if (taken.has(key(n))) return `Den Namen „${n}“ gibt es schon in der Runde.`;
  return null;
}

module.exports = { MAX_NAME_LENGTH, clean, randomName, checkName };
