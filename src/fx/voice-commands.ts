import type { FxEffect } from '../../modules/ar-camera';

// Voice commands for Live FX. Two ways to give one:
// - "Anima, …": anything after the wake word ("Anima, fireball", "Anima, action", "Anima, cut").
//   Speech recognition often hears "Anima" as "animal", "anime" or "an ima", so those count too.
// - Without the wake word, a phrase that starts with put / add / give / wear / show / remove /
//   take off …: "put the fireball on me", "put fire on my face", "take off my art". Recognition
//   often drops "Anima", and these phrases are clear enough on their own.
export type VoiceCommand =
  // `source`: for the shirt, which picture: the fire artwork or the user's art.
  // `camera`: who it is for, when the phrase says: "their face" (back camera), "my face" (front).
  // `onFace`: a prop worn on the face ("put the prop on my face") instead of held.
  // `name`: which of the user's props, by its name ("hold my red fireball").
  | { kind: 'on'; effect: FxEffect; source?: 'fire' | 'art'; camera?: 'front' | 'back'; onFace?: boolean; name?: string }
  | { kind: 'off'; effect: FxEffect }
  | { kind: 'camera'; to: 'front' | 'back' | 'flip' }
  | { kind: 'action' }
  | { kind: 'cut' };

const WAKE = /\b(anima|animal|anime|animo|an ima|in ima|enema)\b[,.!]?\s*/gi;
const VERB = /\b(put|add|give|wear|show|make|take|hold|grab|switch|flip|use|turn on|switch on|remove|take off|turn off|switch off|hide|get rid of|turn|change|dress|paint|cover)\b/gi;
const OFF_VERB = /\b(remove|take off|turn off|switch off|hide|get rid of)\b|\btake\b.*\boff\b/;

export function effectIn(phrase: string): FxEffect | null {
  const p = phrase.toLowerCase();
  // "Make his body art", "put an art suit on him", "turn my clothes into fire".
  if (new RegExp(`\\b${SUIT}\\b`).test(p)) return 'suit';
  if (/\b(t-?shirts?|t shirts?|tshirts?|shirts?|chest|tee)\b/.test(p)) return 'shirt';
  if (/\bprops?\b/.test(p)) return 'prop';
  // "fireball on my face" means fire on the face.
  const face = /\b(face|head|forehead)\b/.test(p);
  if (!face && /\bfire ?balls?\b|\bball\b|\bin (my|their|his|her) hands?\b/.test(p)) return 'fireball';
  if (/\b(fire|fire ?balls?|flame|flames|flaming|burning)\b/.test(p)) return 'mask';
  if (/\b(art|arts|artwork|heart|character|drawing)\b/.test(p) || /\bmy mask\b/.test(p)) return 'art';
  if (/\bmask\b/.test(p)) return 'mask';
  return null;
}

// The whole body / outfit (the art suit).
const SUIT = '(body|bodies|suits?|outfits?|clothes|clothing|costumes?|onesie|jumpsuit|uniform)';

function sourceIn(phrase: string): 'fire' | 'art' | undefined {
  const p = phrase.toLowerCase();
  if (/\b(fire|flame|flames|flaming|burning|hot)\b/.test(p)) return 'fire';
  if (/\b(art|arts|artwork|heart|character|drawing|mask)\b/.test(p)) return 'art';
  return undefined;
}

// Whose face / shirt / hand: someone else's is filmed with the back camera, your own with the front.
export function whoIn(phrase: string): 'front' | 'back' | undefined {
  const p = phrase.toLowerCase();
  const place = `(face|head|forehead|t-?shirts?|t shirts?|shirts?|chest|tee|hands?|${SUIT.slice(1, -1)})`;
  if (
    new RegExp(`\\b(their|his|her|that (guy|girl|person|man|woman)'?s?|this (guy|girl|person|man|woman)'?s?)\\s+${place}\\b`).test(p) ||
    /\b(on|to|for) (them|him|her|someone|somebody|that (guy|girl|person|man|woman)|this (guy|girl|person|man|woman)|the other person)\b/.test(p)
  )
    return 'back';
  if (new RegExp(`\\bmy\\s+${place}\\b`).test(p) || /\b(on|to|for) me\b/.test(p)) return 'front';
  return undefined;
}

// The user's prop named in the phrase (the longest name that fits). A one-word name that is also an
// effect's word ("fireball") counts only after "my", so "fireball" alone still means the fireball.
// Loose matching for a command ("give me the red fireball" for a prop called "flaming man head"):
// the prop sharing the most words with what was said. Fire words ("flaming", "fireball", "flames")
// count as one, and only when something else describes it ("the red fireball", "the other
// fireball"): plain "the fireball" is still the fireball effect. Ties go to the newest prop.
const FILL = new Set(('a an the my me i you can could please give hold put take get grab show want use wear ' +
  'on in at to of it its this that his her their them him with and now hey anima honey okay ok so just ' +
  'hand hands face head forehead one some make made turn create start stop let lets want need would like ' +
  'is be do does are was am for up out there here yes yeah no not').split(' '));
const BUILT_IN = new Set('fire mask ball art arts artwork suit body clothes shirt prop props camera action cut off remove'.split(' '));
const word = (w: string) => (/^(flam(e|es|ing)|fier[yi]|fire|fire ?balls?|burning|blaz(e|ing))$/.test(w) ? 'fire' : w);
const wordsOf = (t: string) =>
  t.toLowerCase().replace(/fire ball/g, 'fireball').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean).map(word);
// The words that can describe a prop: places like "on my face" are dropped, but "head" stays (it can
// be part of a prop's name).
const saidWords = (phrase: string) =>
  wordsOf(phrase.replace(/\b(on|onto|in|to)\s+(my|his|her|their|the|your)\s+(face|head|forehead|hands?)\b/gi, ' '))
    .filter((w) => !FILL.has(w) || w === 'head');

function closestProp(phrase: string, names: string[]) {
  const said = saidWords(phrase);
  const described = said.some((w) => !BUILT_IN.has(w));
  let best: string | undefined, bestScore = 0;
  names.forEach((name) => {
    const own = new Set(wordsOf(name).filter((w) => !FILL.has(w) || w === 'head'));
    // "handbag" fits "bag", "swords" fits "sword": one word inside the other counts.
    const fits = (w: string) => own.has(w) || [...own].some((o) => o.length >= 3 && w.length >= 3 && (w.includes(o) || o.includes(w)));
    const score = said.filter((w) => fits(w) && (!BUILT_IN.has(w) || described)).length;
    if (score > 0 && score >= bestScore) { best = name; bestScore = score; }
  });
  return best;
}

// Said on its own: "the other red fireball" (a fire word, something describing it, and a prop that fits).
function describedFireProp(phrase: string, names: string[]) {
  const said = saidWords(phrase);
  return said.includes('fire') && said.some((w) => !BUILT_IN.has(w)) && said.length <= 5 && closestProp(phrase, names) !== undefined;
}

// `loose`: also accept a near match (for commands; a bare name must be said in full).
export function propNameIn(phrase: string, names: string[], loose = true): string | undefined {
  const exact = exactPropName(phrase, names);
  return exact ?? (loose ? closestProp(phrase, names) : undefined);
}

function exactPropName(phrase: string, names: string[]): string | undefined {
  const p = phrase.toLowerCase();
  const escape = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return names
    .filter((name) => name.trim())
    .sort((a, b) => b.length - a.length)
    .find((name) => {
      const n = escape(name.toLowerCase().trim()).replace(/\s+/g, '\\s+');
      const effectWord = !name.trim().includes(' ') && effectIn(name) !== null;
      return new RegExp(effectWord ? `\\bmy\\s+${n}\\b` : `\\b${n}\\b`).test(p);
    });
}

function named(name: string, phrase: string): VoiceCommand {
  if (OFF_VERB.test(phrase.toLowerCase())) return { kind: 'off', effect: 'prop' };
  const command: VoiceCommand = { kind: 'on', effect: 'prop', camera: whoIn(phrase), name };
  // "…on my face" (not a name that has "head" in it).
  if (/\b(on|onto|over|to)\s+(my|his|her|their|the|your)\s+(face|head|forehead)\b/i.test(phrase)) command.onFace = true;
  return command;
}

function on(effect: FxEffect, phrase: string): VoiceCommand {
  const command: VoiceCommand = { kind: 'on', effect, camera: whoIn(phrase) };
  if (effect === 'shirt' || effect === 'suit') command.source = sourceIn(phrase);
  if (effect === 'prop' && /\b(face|head|forehead)\b/i.test(phrase)) command.onFace = true;
  return command;
}

// The phrase says where the effect goes ("…on my face", "…on their T-shirt", "…in my hand"), so it
// is finished: act on it straight away instead of waiting for a pause.
const COMPLETE = /\b(face|head|forehead|t-?shirts?|t shirts?|shirts?|chest|tee|hands?|camera|body|suits?|outfits?|clothes|costumes?)\s*[.!?]?\s*$/i;

// "switch camera", "flip the camera", "back camera", "front camera".
function cameraIn(phrase: string): VoiceCommand | null {
  const p = phrase.toLowerCase();
  if (!/\bcamera\b/.test(p)) return null;
  if (/\b(back|rear)\b/.test(p)) return { kind: 'camera', to: 'back' };
  if (/\b(front|selfie)\b/.test(p)) return { kind: 'camera', to: 'front' };
  if (/\b(switch|flip|turn|change)\b/.test(p)) return { kind: 'camera', to: 'flip' };
  return null;
}

// After "Anima": effects on/off, camera, action, cut.
function parseWake(phrase: string, names: string[]): VoiceCommand | null {
  const p = phrase.toLowerCase();
  const camera = cameraIn(p);
  if (camera) return camera;
  const name = propNameIn(p, names);
  if (name) return named(name, p);
  const effect = effectIn(p);
  if (effect) return OFF_VERB.test(p) || /\b(off|stop|no more)\b/.test(p) ? { kind: 'off', effect } : on(effect, p);
  if (/\b(action|roll|record|start)\b/.test(p)) return { kind: 'action' };
  if (/\b(cut|stop|end|done)\b/.test(p)) return { kind: 'cut' };
  return null;
}

// Starting with a verb, no wake word: effects and the camera.
function parseVerb(phrase: string, names: string[]): VoiceCommand | null {
  const p = phrase.toLowerCase();
  const camera = cameraIn(p);
  if (camera) return camera;
  const name = propNameIn(p, names);
  if (name) return named(name, p);
  const effect = effectIn(p);
  if (!effect) return null;
  return OFF_VERB.test(p) ? { kind: 'off', effect } : on(effect, p);
}

// Finds the commands in the new part of a running transcript. Returns them and how much of the
// transcript has been used, so the same words never fire twice.
// Speech arrives word by word, so the last phrase may be unfinished ("…art on my T" before
// "T-shirt"): it is only read once `settled` (the speaker paused). Earlier phrases, already
// followed by another command, are read straight away.
// `names`: the user's prop names, so "hold my red fireball" picks that prop.
export function findCommands(transcript: string, from: number, settled = false, names: string[] = []) {
  const commands: VoiceCommand[] = [];
  let used = from;
  const text = transcript.slice(from);
  const starts = [
    // Words before any verb or wake word still count when they say what and where on their own
    // ("Art on my face", "fire mask on my face"): recognition often drops "put" or "Anima".
    { at: 0, body: 0, wake: false, bare: true },
    ...[...text.matchAll(WAKE)].map((m) => ({ at: m.index, body: m.index + m[0].length, wake: true })),
    ...[...text.matchAll(VERB)].map((m) => ({ at: m.index, body: m.index, wake: false, bare: false })),
  ]
    .map((s) => ({ bare: false, ...s }))
    .sort((a, b) => a.at - b.at || Number(a.bare) - Number(b.bare))
    .filter((s, i, all) => !(s.bare && all.some((o, j) => j !== i && o.at === 0)));
  starts.forEach((start, i) => {
    const end = i + 1 < starts.length ? starts[i + 1].at : text.length;
    // "Anima, put the fireball on me": the verb phrase right after the wake word carries the command.
    const words = text.slice(start.body, end).trim();
    // Still being spoken and could change meaning ("put the fire…" may become "fireball"): wait,
    // unless it already ends with where the effect goes.
    const early = end === text.length && !settled;
    // A prop's name on its own ("my flame man") is a whole command once the speaker pauses.
    const sayingName = !early && (propNameIn(words, names, false) !== undefined || describedFireProp(words, names));
    if ((early || start.bare) && !COMPLETE.test(words) && !sayingName) return;
    const command = start.wake ? parseWake(words, names) : parseVerb(words, names);
    // "make my T-shirt…" / "make his body…" may go on to say what with ("…hot", "…an art").
    if (early && command?.kind === 'on' && (command.effect === 'shirt' || command.effect === 'suit') && !command.source) return;
    if (command) {
      commands.push(command);
      used = from + end;
    }
  });
  return { commands, used };
}

// The recognizer sometimes rewrites or restarts its transcript without starting a new segment
// ("Anima put the art on my face" becomes "Put the fire on my face"). Returns how much of the new
// text is already used: the same point if the used words are still there, otherwise 0.
export function carryUsed(oldText: string, used: number, newText: string): number {
  if (used <= 0) return 0;
  const norm = (w: string) => w.toLowerCase().replace(/[^a-z0-9]/g, '');
  const usedWords = oldText.slice(0, used).split(/\s+/).filter(Boolean).map(norm);
  const words = [...newText.matchAll(/\S+/g)];
  const n = Math.min(usedWords.length, words.length);
  let same = 0;
  for (let i = 0; i < n; i++) if (norm(words[i][0]) === usedWords[i]) same++;
  if (n === 0 || same / usedWords.length < 0.6) return 0;
  const last = words[n - 1];
  return last.index + last[0].length;
}
