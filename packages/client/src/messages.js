// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Foodenjoyer25
/*
 * NVC's diagnostics in plain words, each with a hint on how to fix it, in English (the default) or French; the most
 * common ones are also translated into French. Keyed on the message text, since NVC gives no message ids; the ids here
 * are WHDL's own.
 *
 *   import { explain, explainStatus } from '@whdl/client/messages';
 *   explain(d)                    // { id: 'undeclared', message: 'no visible declaration for EN', hint: 'Check the spelling…', severity: 'error' }
 *   explain(d, { lang: 'fr' })    // the French translation, with a French hint
 *   explainStatus(result)         // { message: 'Simulation finished at 30 ns.', hint: null }
 *
 * An unknown message gives { id: null, message: <NVC's text>, hint: null }. Identifiers are shown in lower case
 * (NVC prints them in upper case; VHDL is case-insensitive). The catalogue was built from what NVC prints for
 * typical mistakes; tests/node/messages.test.mjs runs those mistakes through the engine to keep it in step with NVC.
 */

const lc = s => String(s).toLowerCase();
const q = s => `« ${s} »`;
const SEVERITY = {
  fr: { note: 'note', warning: 'avertissement', error: 'erreur', failure: 'échec', fatal: 'erreur fatale' },
  en: { note: 'note', warning: 'warning', error: 'error', failure: 'failure', fatal: 'fatal error' }
};

// Packages a name usually comes from, for the "not declared" hint.
const FROM = {
  'ieee.std_logic_1164': ['std_logic', 'std_logic_vector', 'std_ulogic', 'std_ulogic_vector', 'rising_edge',
    'falling_edge', 'to_x01', 'is_x', 'to_bitvector', 'to_stdlogicvector', 'resolved'],
  'ieee.numeric_std': ['unsigned', 'signed', 'to_unsigned', 'to_signed', 'to_integer', 'resize', 'shift_left',
    'shift_right', 'rotate_left', 'rotate_right', 'std_match'],
  'ieee.std_logic_unsigned / ieee.std_logic_arith': ['conv_integer', 'conv_std_logic_vector', 'conv_unsigned',
    'conv_signed', 'ext', 'sxt'],
  'ieee.math_real': ['real_vector', 'math_pi', 'sqrt', 'sin', 'cos', 'exp', 'log2', 'ceil', 'floor', 'round',
    'uniform', 'trunc'],
  'std.textio': ['line', 'text', 'readline', 'writeline', 'output', 'input', 'write', 'read', 'hwrite', 'hread']
};
const packageOf = name => Object.keys(FROM).find(p => FROM[p].includes(lc(name)));

const CONSTRUCT_FR = {
  'signal declaration': 'une déclaration de signal', 'variable declaration': 'une déclaration de variable',
  'constant declaration': 'une déclaration de constante', 'if statement': 'une instruction if',
  'case statement': 'une instruction case', 'loop statement': 'une boucle', 'process statement': 'un process',
  'process declarative item': 'la partie déclarative d\'un process', 'primary': 'une expression',
  'expression': 'une expression', 'name': 'un nom', 'component instantiation statement': 'une instanciation',
  'subtype indication': 'un type', 'architecture body': 'une architecture', 'entity declaration': 'une entité',
  'interface list': 'une liste de ports ou de génériques', 'port clause': 'une liste de ports',
  'sequential statement': 'une instruction séquentielle', 'concurrent statement': 'une instruction concurrente',
  'waveform': 'une forme d\'onde', 'association element': 'une association', 'type declaration': 'une déclaration de type',
  'package declaration': 'un package', 'subprogram body': 'un sous-programme', 'range': 'un intervalle',
  'wait statement': 'une instruction wait', 'signal assignment statement': 'une affectation de signal',
  'variable assignment statement': 'une affectation de variable', 'aggregate': 'un agrégat'
};
const TOKEN_FR = { identifier: 'identifiant', string: 'chaîne', 'bit string': 'chaîne de bits', integer: 'entier',
  real: 'réel', character: 'caractère' };
const token = t => TOKEN_FR[t] || t;
const elements = n => `${n} élément${n === '1' ? '' : 's'}`;
const FEATURE_FR = {
  'conditional signal assignment statements': 'l\'affectation conditionnelle (when … else) dans un process',
  'selected signal assignment statements': 'l\'affectation sélective (with … select) dans un process',
  'conditional variable assignment statements': 'l\'affectation conditionnelle de variable (when … else)'
};
const RESERVED = new Set(('abs access after alias all and architecture array assert attribute begin block body buffer bus case ' +
  'component configuration constant disconnect downto else elsif end entity exit file for function generate generic group ' +
  'guarded if impure in inertial inout is label library linkage literal loop map mod nand new next nor not null of on open ' +
  'or others out package port postponed procedure process pure range record register reject rem report return rol ror ' +
  'select severity signal shared sla sll sra srl subtype then to transport type unaffected units until use variable wait ' +
  'when while with xnor xor context force parameter release default sequence property').split(' '));

const typeHint = {
  fr: (from, to) => {
    const f = lc(from), t = lc(to);
    if (f === 'integer' && /std_(u)?logic_vector/.test(t)) return 'Convertissez avec numeric_std : std_logic_vector(to_unsigned(n, cible\'length)) (ou to_signed pour un nombre négatif).';
    if (/^(un)?signed$/.test(f) && /std_(u)?logic_vector/.test(t)) return `Un ${f} se convertit explicitement : std_logic_vector(valeur).`;
    if (/std_(u)?logic_vector/.test(f) && /^(un)?signed$/.test(t)) return `Convertissez explicitement : ${t}(valeur).`;
    if (/std_(u)?logic_vector|^(un)?signed$/.test(f) && t === 'integer') return 'Convertissez avec numeric_std : to_integer(unsigned(v)) (ou signed).';
    if (f === 'integer' && /^(un)?signed$/.test(t)) return `Convertissez avec numeric_std : to_${t}(n, cible'length).`;
    if (f === 'bit' && t === 'std_logic') return 'bit et std_logic sont deux types différents : déclarez les deux signaux en std_logic, ou convertissez avec to_stdulogic(b).';
    if (f === 'character' && /std_(u)?logic/.test(t)) return 'Cette valeur n\'est pas un std_logic : les valeurs possibles sont \'U\', \'X\', \'0\', \'1\', \'Z\', \'W\', \'L\', \'H\' et \'-\'.';
    if (f === 'boolean' && /std_(u)?logic/.test(t)) return 'Une condition (boolean) n\'est pas un std_logic : écrivez y <= \'1\' when condition else \'0\';';
    return 'VHDL ne convertit jamais un type en un autre implicitement : il faut une fonction de conversion.';
  },
  en: (from, to) => {
    const f = lc(from), t = lc(to);
    if (f === 'integer' && /std_(u)?logic_vector/.test(t)) return 'Convert with numeric_std: std_logic_vector(to_unsigned(n, target\'length)) (or to_signed for negative numbers).';
    if (/^(un)?signed$/.test(f) && /std_(u)?logic_vector/.test(t)) return `Convert explicitly: std_logic_vector(value).`;
    if (/std_(u)?logic_vector/.test(f) && /^(un)?signed$/.test(t)) return `Convert explicitly: ${t}(value).`;
    if (/std_(u)?logic_vector|^(un)?signed$/.test(f) && t === 'integer') return 'Convert with numeric_std: to_integer(unsigned(v)) (or signed).';
    if (f === 'integer' && /^(un)?signed$/.test(t)) return `Convert with numeric_std: to_${t}(n, target'length).`;
    if (f === 'bit' && t === 'std_logic') return 'bit and std_logic are different types: declare both as std_logic, or convert with to_stdulogic(b).';
    if (f === 'character' && /std_(u)?logic/.test(t)) return 'That value is not a std_logic: the values are \'U\', \'X\', \'0\', \'1\', \'Z\', \'W\', \'L\', \'H\' and \'-\'.';
    if (f === 'boolean' && /std_(u)?logic/.test(t)) return 'A condition (boolean) is not a std_logic: write y <= \'1\' when condition else \'0\';';
    return 'VHDL never converts between types implicitly: use a conversion function.';
  }
};

function unexpectedHint(tok, ctx, expecting, lang) {
  const fr = lang === 'fr';
  const exp = expecting.split(/,\s*|\s+or\s+/).map(s => s.trim());
  if (tok === "'") return fr ? 'Un vecteur s\'écrit entre guillemets doubles : "0101" ; les apostrophes sont pour un seul bit : \'1\'.'
    : 'A vector is written in double quotes: "0101"; single quotes are for one bit: \'1\'.';
  if (tok === '=') return fr ? 'Une affectation de signal s\'écrit <= (et := pour une variable) ; = est la comparaison.'
    : 'A signal assignment is written <= (and := for a variable); = is the comparison.';
  if (ctx === 'process declarative item' && tok === 'signal') return fr
    ? 'Les signaux se déclarent dans l\'architecture, avant begin ; dans un process, déclarez une variable.'
    : 'Signals are declared in the architecture, before begin; inside a process, declare a variable.';
  if (tok === 'all' && ctx === 'name') return fr ? 'process (all) n\'existe qu\'en VHDL-2008 : listez les signaux lus, ou passez en VHDL-2008.'
    : 'process (all) is VHDL-2008 only: list the signals read, or use VHDL-2008.';
  if (ctx === 'if statement' && exp.includes('if')) return fr
    ? 'Il manque un « end if; ». Attention : « else if » ouvre un nouveau if, qui doit lui aussi être fermé ; écrivez plutôt « elsif ».'
    : 'An "end if;" is missing. Note that "else if" opens a new if, which must be closed too; write "elsif" instead.';
  if (ctx === 'process statement' && exp.includes('process')) return fr ? 'Un process se termine par « end process; ».'
    : 'A process ends with "end process;".';
  if (exp.includes('then')) return fr ? 'Il manque « then » après la condition du if.' : '"then" is missing after the if condition.';
  if (exp.includes('identifier') && RESERVED.has(tok)) return fr ? `${q(tok)} est un mot réservé de VHDL : choisissez un autre nom.`
    : `"${tok}" is a VHDL reserved word: choose another name.`;
  if (exp.includes(';')) return fr ? 'Il manque probablement un « ; » à la fin de la ligne précédente.'
    : 'A ";" is probably missing at the end of the previous line.';
  if (exp.includes('identifier') && ctx === 'subtype indication') return fr ? 'Il manque le type (par exemple std_logic).' : 'The type is missing (std_logic, say).';
  return null;
}

/*
 * The catalogue: [id, pattern, French message, hint]. message and hint are functions of the match and the language;
 * `when` restricts an entry to some severities (runtime errors are fatal; user reports are not translated).
 */
const CATALOGUE = [
  { id: 'undeclared', re: /^no visible declaration for (\S+)$/,
    fr: m => `${q(lc(m[1]))} n'est pas déclaré`,
    hint: (m, l) => {
      const p = packageOf(m[1]);
      if (p) return l === 'fr' ? `${lc(m[1])} vient de ${p} : ajoutez la clause library/use correspondante avant l'entité (chaque entité a besoin des siennes).`
        : `${lc(m[1])} comes from ${p}: add the matching library/use clause before the entity (each entity needs its own).`;
      return l === 'fr' ? 'Vérifiez l\'orthographe, et que le nom est déclaré (signal dans l\'architecture, variable dans le process, port dans l\'entité).'
        : 'Check the spelling, and that the name is declared (signal in the architecture, variable in the process, port in the entity).';
    } },
  { id: 'no-operator', re: /^no applicable subprogram declaration for "(.+)"$/,
    fr: m => `aucun opérateur "${m[1]}" ne s'applique à ces types`,
    hint: (m, l) => /^[-+*/]$|^mod$|^rem$/.test(m[1])
      ? (l === 'fr' ? 'Pas d\'arithmétique sur std_logic_vector : utilisez numeric_std, par exemple std_logic_vector(unsigned(v) + 1), ou déclarez le signal en unsigned.'
        : 'No arithmetic on std_logic_vector: use numeric_std, e.g. std_logic_vector(unsigned(v) + 1), or declare the signal unsigned.')
      : (l === 'fr' ? 'Les deux opérandes doivent être de types compatibles ; convertissez l\'un des deux.' : 'Both operands must have compatible types; convert one of them.') },
  { id: 'no-matching-subprogram', re: /^no matching (?:subprogram|operator) "?([^\s"]+)"? \[(.*)\]$/,
    fr: m => `aucune version de ${lc(m[1])} n'accepte des arguments de type ${lc(m[2].split(' return ')[0]) || '(aucun)'}`,
    hint: (m, l) => /^(rising|falling)_edge$/i.test(m[1])
      ? (l === 'fr' ? `${lc(m[1])} s'applique à un signal std_logic (ou bit).` : `${lc(m[1])} takes a std_logic (or bit) signal.`)
      : (l === 'fr' ? 'Vérifiez le nombre et le type des arguments, et les conversions.' : 'Check the number and types of the arguments, and the conversions.') },
  { id: 'type-mismatch', re: /^type of value (\S+) does not match type of target (\S+)$/,
    fr: m => `la valeur est de type ${lc(m[1])}, la cible de type ${lc(m[2])}`,
    hint: (m, l) => typeHint[l](m[1], m[2]) },
  { id: 'condition-type', re: /^type of condition must be BOOLEAN but have (\S+)$/,
    fr: m => `une condition doit être un boolean, pas un ${lc(m[1])}`,
    hint: (m, l) => l === 'fr' ? 'Comparez explicitement : if s = \'1\' then, wait until clk = \'1\'; (en VHDL-2008, « if s then » marche aussi).' : 'Compare explicitly: if s = \'1\' then, wait until clk = \'1\'; (VHDL-2008 also accepts "if s then").' },
  { id: 'literal-context', re: /^type of (string literal|aggregate|bit string literal) cannot be determined from the surrounding context$/,
    fr: m => `impossible de déterminer le type ${m[1] === 'aggregate' ? 'de l\'agrégat' : 'de la chaîne'} d'après le contexte`,
    hint: (m, l) => l === 'fr' ? 'Un seul bit s\'écrit entre apostrophes (\'1\'), un vecteur entre guillemets ("0101").' : 'One bit is written in single quotes (\'1\'), a vector in double quotes ("0101").' },
  { id: 'literal-length', re: /^expected (\d+) elements in (?:string|bit string) literal but have (\d+)$/,
    fr: m => `la chaîne a ${elements(m[2])}, il en faut ${m[1]}`,
    hint: (m, l) => l === 'fr' ? 'La valeur doit avoir exactement la largeur de la cible ; (others => \'0\') s\'adapte à toutes les largeurs.' : 'The value must be exactly as wide as the target; (others => \'0\') fits any width.' },
  { id: 'length-mismatch', re: /^length of value (\d+) does not match length of target (\d+)(?: for (signal|variable|port) (\S+))?$/,
    fr: m => `la valeur a ${elements(m[1])}, la cible${m[4] ? ` (${m[3] === 'variable' ? 'variable' : m[3] === 'port' ? 'port' : 'signal'} ${lc(m[4])})` : ''} en a ${m[2]}`,
    hint: (m, l) => l === 'fr' ? 'Les largeurs doivent être égales : prenez une tranche (v(3 downto 0)), utilisez resize() de numeric_std, ou (others => …) dans un agrégat.'
      : 'The widths must match: take a slice (v(3 downto 0)), use numeric_std\'s resize(), or (others => …) in an aggregate.' },
  { id: 'slice-direction', re: /^range direction of slice (TO|DOWNTO) does not match prefix (TO|DOWNTO)$/,
    fr: m => `la tranche est en ${lc(m[1])} mais le vecteur est déclaré en ${lc(m[2])}`,
    hint: (m, l) => l === 'fr' ? 'Une tranche suit le sens de la déclaration : pour un vecteur (7 downto 0), écrivez v(3 downto 0).' : 'A slice follows the declared direction: for a (7 downto 0) vector, write v(3 downto 0).' },
  { id: 'unexpected', re: /^unexpected (.+?) while parsing (.+?), expecting (?:one of )?(.+)$/,
    fr: m => `${TOKEN_FR[m[1]] ? TOKEN_FR[m[1]] : q(m[1])} inattendu dans ${CONSTRUCT_FR[m[2]] || q(m[2])} ; attendu : ${m[3].split(/, | or /).map(token).join(', ').replace(/, ([^,]+)$/, ' ou $1')}`,
    hint: (m, l) => unexpectedHint(m[1], m[2], m[3], l) },
  { id: 'mixed-logical', re: /^logical operators "(\w+)" and "(\w+)" cannot be mixed without parentheses$/,
    fr: m => `les opérateurs ${m[1]} et ${m[2]} ne peuvent pas être mélangés sans parenthèses`,
    hint: (m, l) => l === 'fr' ? `VHDL ne donne pas de priorité entre ${m[1]} et ${m[2]} : ajoutez des parenthèses, par exemple a ${m[1]} (b ${m[2]} c).`
      : `VHDL gives ${m[1]} and ${m[2]} no precedence over each other: add parentheses, for example a ${m[1]} (b ${m[2]} c).` },
  { id: 'not-component', re: /^object (\S+) is not a component declaration$/,
    fr: m => `${q(lc(m[1]))} n'est pas un composant`,
    hint: (m, l) => l === 'fr' ? 'Pour affecter un signal, écrivez <= (et non =).' : 'To assign a signal, write <= (not =).' },
  { id: 'variable-target', re: /^target of variable assignment must be a variable name or aggregate$/,
    fr: () => 'la cible de := doit être une variable',
    hint: (m, l) => l === 'fr' ? 'Un signal s\'affecte avec <= ; := est réservé aux variables. L\'indice d\'une boucle for ne peut pas être modifié.'
      : 'A signal is assigned with <=; := is for variables. A for loop index cannot be assigned.' },
  { id: 'signal-target', re: /^(\S+) (\S+) is not a valid target of signal assignment$/,
    fr: m => `${m[1] === 'variable' ? 'la variable' : lc(m[1])} ${q(lc(m[2]))} ne peut pas recevoir <=`,
    hint: (m, l) => l === 'fr' ? 'Une variable s\'affecte avec := ; <= est réservé aux signaux.' : 'A variable is assigned with :=; <= is for signals.' },
  { id: 'assign-input', re: /^cannot assign to input port (\S+)$/,
    fr: m => `impossible d'affecter le port d'entrée ${q(lc(m[1]))}`,
    hint: (m, l) => l === 'fr' ? 'Un port in se lit seulement. Pour le piloter, déclarez-le out (ou inout), ou utilisez un signal interne.' : 'An in port can only be read. To drive it, make it out (or inout), or use an internal signal.' },
  { id: 'read-output', re: /^cannot read output port (\S+)$/,
    fr: m => `impossible de lire le port de sortie ${q(lc(m[1]))}`,
    hint: (m, l) => l === 'fr' ? 'Avant VHDL-2008, un port out ne se lit pas : calculez la valeur dans un signal interne, lisez celui-ci et copiez-le dans le port. Ou passez en VHDL-2008.'
      : 'Before VHDL-2008 an out port cannot be read: compute the value in an internal signal, read that, and copy it to the port. Or use VHDL-2008.' },
  { id: 'multiple-sources', re: /^unresolved signal (\S+) has multiple sources$/,
    fr: m => `le signal ${q(lc(m[1]))} a plusieurs sources`,
    hint: (m, l) => l === 'fr' ? 'Un signal de type non résolu (bit, integer, …) ne peut être piloté que par un seul process ou une seule affectation concurrente : regroupez les affectations. Pour un bus à trois états, utilisez std_logic.'
      : 'A signal of an unresolved type (bit, integer, …) can be driven by one process or one concurrent assignment only: merge the assignments. For a tri-state bus, use std_logic.' },
  { id: 'wait-in-sensitivity', re: /^wait statement not allowed in process with sensiti?vi?ty list$/,
    fr: () => 'pas de wait dans un process qui a une liste de sensibilité',
    hint: (m, l) => l === 'fr' ? 'Un process a soit une liste de sensibilité, soit des instructions wait, pas les deux.' : 'A process has either a sensitivity list or wait statements, not both.' },
  { id: 'case-choices', re: /^choices cover only (\d+) of (\S+) possible values$/,
    fr: m => `les choix du case ne couvrent que ${m[1]} des ${m[2]} valeurs possibles`,
    hint: (m, l) => l === 'fr' ? 'Ajoutez « when others => … » : un std_logic a 9 valeurs (U, X, Z, …), pas seulement 0 et 1.' : 'Add "when others => …": a std_logic has 9 values (U, X, Z, …), not just 0 and 1.' },
  { id: 'end-label', re: /^expected trailing (.+?) label to match (\S+)$/,
    fr: m => `le nom après end doit être ${q(lc(m[2]))}`,
    hint: (m, l) => l === 'fr' ? 'Le nom répété après end doit être celui de l\'unité (ou omettez-le).' : 'The name after end must be the unit\'s own name (or leave it out).' },
  { id: 'unit-not-found', re: /^design unit (\S+) not found in library (\S+)$/,
    fr: m => `l'unité ${q(lc(m[1]))} est introuvable dans la bibliothèque ${lc(m[2])}`,
    hint: (m, l) => l === 'fr' ? 'Vérifiez le nom, et que le fichier qui la déclare est analysé avant celui qui l\'utilise.' : 'Check the name, and that the file declaring it is analysed before the file using it.' },
  { id: 'top-not-found', re: /^cannot find unit (\S+) in library (\S+)$/,
    fr: m => `l'unité ${q(lc(m[1]).replace(/^work\./, ''))} à simuler est introuvable`,
    hint: (m, l) => l === 'fr' ? 'Le nom à simuler doit être celui de l\'entité du banc de test.' : 'The unit to simulate must be the testbench entity\'s name.' },
  { id: 'library-not-found', re: /^(?:required )?library (\S+) not found$/,
    fr: m => `la bibliothèque ${q(lc(m[1]))} est introuvable`,
    hint: (m, l) => l === 'fr' ? 'Les bibliothèques disponibles sont work, ieee et std, plus celles de vos fichiers.' : 'The libraries available are work, ieee and std, plus those of your files.' },
  { id: 'depends-on-error', re: /^design unit depends on (\S+) which was analysed with errors$/,
    fr: m => `cette unité dépend de ${q(lc(m[1]))}, qui contient des erreurs`,
    hint: (m, l) => l === 'fr' ? 'Corrigez d\'abord la première erreur.' : 'Fix the first error first.' },
  { id: 'too-many-actuals', re: /^found at least (\d+) positional actuals but (\S+) has only (\d+) ports?$/,
    fr: m => `${m[1]} signaux connectés, mais ${lc(m[2])} n'a que ${m[3]} ports`,
    hint: (m, l) => l === 'fr' ? 'Utilisez l\'association nommée (port => signal) pour éviter les erreurs d\'ordre.' : 'Use named association (port => signal) to avoid ordering mistakes.' },
  { id: 'missing-actual', re: /^missing actual for port (\S+) of mode (\S+) without a default expression$/,
    fr: m => `le port d'entrée ${q(lc(m[1]))} n'est pas connecté`,
    hint: (m, l) => l === 'fr' ? 'Chaque port in doit être connecté (seules les sorties peuvent être laissées open).' : 'Every in port must be connected (only outputs may be left open).' },
  { id: 'no-such-port', re: /^(\S+) has no port named (\S+)$/,
    fr: m => `${lc(m[1])} n'a pas de port ${q(lc(m[2]))}`,
    hint: (m, l) => l === 'fr' ? 'Vérifiez les noms des ports dans l\'entité.' : 'Check the port names in the entity.' },
  { id: 'already-declared', re: /^(\S+) already declared in this region$/,
    fr: m => `${q(lc(m[1]))} est déjà déclaré ici`,
    hint: (m, l) => l === 'fr' ? 'Chaque nom ne se déclare qu\'une fois par région ; VHDL ne distingue pas majuscules et minuscules.' : 'Each name is declared once per region; VHDL is case-insensitive.' },
  { id: 'deferred-constant', re: /^deferred constant declarations are only permitted in packages$/,
    fr: () => 'une constante doit recevoir sa valeur',
    hint: (m, l) => l === 'fr' ? 'Écrivez constant c : integer := 5;' : 'Write constant c : integer := 5;' },
  { id: 'not-supported-in-std', re: /^(.+) (?:is|are) not supported in VHDL-(\d+)$/,
    fr: m => `${FEATURE_FR[m[1]] || m[1]} : non disponible en VHDL-${m[2]}`,
    hint: (m, l) => l === 'fr' ? 'Choisissez VHDL-2008, ou réécrivez avec un if dans le process.' : 'Choose VHDL-2008, or rewrite with an if in the process.' },
  { id: 'hides-declaration', re: /^declaration of (\S+) hides an earlier declaration with the same type$/,
    fr: m => `la déclaration de ${q(lc(m[1]))} masque une déclaration précédente`,
    hint: (m, l) => l === 'fr' ? 'L\'indice d\'une boucle for est une nouvelle variable : dans la boucle, il masque le signal de même nom.' : 'A for loop index is a new object: inside the loop it hides the signal of the same name.' },
  { id: 'always-false', re: /^call to predefined operator "=" always returns FALSE$/,
    fr: () => 'cette comparaison est toujours fausse',
    hint: (m, l) => l === 'fr' ? 'Les deux vecteurs n\'ont pas la même longueur : = compare aussi les longueurs.' : 'The two vectors have different lengths: = compares lengths too.' },
  { id: 'infinite-loop', re: /^potential infinite loop in process with no sensitivity list and no wait statements/,
    fr: () => 'boucle infinie probable : un process sans liste de sensibilité ni wait',
    hint: (m, l) => l === 'fr' ? 'Un process recommence dès qu\'il se termine : ajoutez un wait (wait; pour s\'arrêter, wait for 10 ns; …) ou une liste de sensibilité.'
      : 'A process restarts as soon as it ends: add a wait (wait; to stop, wait for 10 ns; …) or a sensitivity list.' },
  { id: 'generic-top', re: /^generic (\S+) of top-level entity must have default value/,
    fr: m => `le générique ${q(lc(m[1]))} de l'entité simulée n'a pas de valeur`,
    hint: (m, l) => l === 'fr' ? 'Donnez-lui une valeur par défaut (N : integer := 8) ou passez-la avec l\'option generics.' : 'Give it a default (N : integer := 8) or pass it with the generics option.' },
  { id: 'unbound-component', re: /^cannot find entity for component (\S+) without binding indication$/,
    fr: m => `aucune entité ${q(lc(m[1]))} pour ce composant : ses sorties resteront à 'U'`,
    hint: (m, l) => l === 'fr' ? 'Le composant est déclaré mais aucune entité de ce nom n\'est analysée : ajoutez son fichier, ou instanciez directement entity work.nom.'
      : 'The component is declared but no entity of that name is analysed: add its file, or instantiate entity work.name directly.' },
  { id: 'arrays-not-dumped', re: /^arrays of composite types such as (\S+) are not dumped by default/,
    fr: m => `les tableaux de type ${lc(m[1])} n'apparaissent pas dans les chronogrammes`,
    hint: (m, l) => l === 'fr' ? 'Passez l\'option dumpArrays: true pour les inclure.' : 'Pass the dumpArrays: true option to include them.' },
  // runtime errors
  { id: 'index-range', when: ['fatal'], re: /^index (\S+) outside of (\S+) range (.+)$/,
    fr: m => `indice ${m[1]} hors des bornes (${lc(m[3])})`,
    hint: (m, l) => l === 'fr' ? 'Vérifiez les bornes des boucles et la largeur des adresses.' : 'Check loop bounds and address widths.' },
  { id: 'value-range', when: ['fatal'], re: /^value (\S+) outside of (\S+) range (.+?)(?: for (signal|variable|port|parameter) (\S+))?$/,
    fr: m => `valeur ${m[1]} hors de l'intervalle de ${lc(m[2])} (${lc(m[3])})${m[5] ? ` pour ${q(lc(m[5]))}` : ''}`,
    hint: (m, l) => /natural|positive/i.test(m[2])
      ? (l === 'fr' ? `Un ${lc(m[2])} ne peut pas être négatif${/positive/i.test(m[2]) ? ' ni nul' : ''} : un compteur qui descend sous 0 doit être un integer, ou s'arrêter avant.`
        : `A ${lc(m[2])} cannot be negative${/positive/i.test(m[2]) ? ' or zero' : ''}: a counter that goes below 0 must be an integer, or stop before.`)
      : (l === 'fr' ? 'La valeur dépasse l\'intervalle déclaré du type.' : 'The value is outside the type\'s declared range.') },
  { id: 'division-by-zero', when: ['fatal'], re: /^division by zero$/,
    fr: () => 'division par zéro', hint: () => null },
  { id: 'overflow', when: ['fatal'], re: /^result of (.+) cannot be represented as (\S+)$/,
    fr: m => `dépassement : ${m[1]} ne tient pas dans un ${lc(m[2])}`,
    hint: (m, l) => l === 'fr' ? 'Un integer fait 32 bits. Pour un compteur qui reboucle, utilisez unsigned (numeric_std).' : 'An integer is 32 bits. For a wrapping counter, use unsigned (numeric_std).' },
  { id: 'stack-overflow', when: ['fatal'], re: /^stack overflow: subprogram calls nested too deeply/,
    fr: () => 'débordement de pile : trop d\'appels de sous-programmes imbriqués',
    hint: (m, l) => l === 'fr' ? 'Une fonction récursive descend trop profond (environ 2 000 niveaux dans un navigateur) : vérifiez sa condition d\'arrêt, ou écrivez-la avec une boucle.'
      : 'A recursive function goes too deep (about 2,000 levels in a browser): check its stopping condition, or write it with a loop.' },
  { id: 'metavalue', re: /^NUMERIC_STD\.(\S+): metavalue detected, returning (\S+)$/,
    fr: m => `${lc(m[1])} : valeur non définie (U, X, Z…), renvoie ${lc(m[2])}`,
    hint: (m, l) => l === 'fr' ? 'Le signal n\'est pas encore initialisé (souvent au temps 0) : donnez-lui une valeur initiale ou une remise à zéro.' : 'The signal is not initialised yet (often at time 0): give it an initial value or a reset.' },
  { id: 'assertion', re: /^Assertion violation\.$/,
    fr: () => 'assertion violée', hint: (m, l) => l === 'fr' ? 'Ajoutez « report "…" » à l\'assertion pour un message plus clair.' : 'Add report "…" to the assertion for a clearer message.' },
  { id: 'stop-called', re: /^(STOP|FINISH) called$/,
    fr: m => `arrêt demandé par std.env.${lc(m[1])}`, hint: () => null }
];

/** The ids in the catalogue. */
export const MESSAGE_IDS = CATALOGUE.map(e => e.id);

/** The label of a severity: severityLabel('error', 'fr') -> 'erreur'. English by default. */
export function severityLabel(severity, lang = 'en') {
  return (SEVERITY[lang] || SEVERITY.en)[severity] || severity;
}

/**
 * explain(diagnostic or report, { lang: 'en' | 'fr' }) -> { id, message, hint, severity }
 * English by default.
 * id is null when the message is not in the catalogue: message is then NVC's text.
 */
export function explain(d, { lang = 'en' } = {}) {
  if (lang !== 'en' && lang !== 'fr') throw new Error(`unknown language ${lang} (en or fr)`);
  const text = String(d.message).replace(/^\(init\):\s*/, '');
  for (const e of CATALOGUE) {
    if (e.when && !e.when.includes(d.severity)) continue;
    const m = e.re.exec(text);
    if (!m) continue;
    return { id: e.id, message: lang === 'fr' ? e.fr(m) : text, hint: e.hint(m, lang) || null, severity: severityLabel(d.severity, lang) };
  }
  return { id: null, message: text, hint: null, severity: severityLabel(d.severity, lang) };
}

/** How a run ended, in words: explainStatus(result, { lang }) -> { message, hint }. English by default. */
export function explainStatus(r, { lang = 'en' } = {}) {
  const fr = lang === 'fr';
  const at = r.endTime || '0 fs';
  switch (r.status) {
    case 'finished': return { message: fr ? `Simulation terminée à ${at}.` : `Simulation finished at ${at}.`, hint: null };
    case 'stopped': return { message: fr ? `Simulation arrêtée à la limite de temps (${at}).` : `Simulation stopped at the time limit (${at}).`,
      hint: fr ? 'Des événements restaient à traiter, une horloge par exemple : c\'est normal pour un banc de test qui ne s\'arrête pas de lui-même.'
        : 'Events were still pending, a clock say: normal for a testbench that does not stop by itself.' };
    case 'failure': return { message: fr ? `Simulation arrêtée par une erreur à ${at}.` : `Simulation stopped by an error at ${at}.`,
      hint: fr ? 'Voir le dernier message : une assertion de sévérité error ou failure, ou une erreur d\'exécution.'
        : 'See the last message: an assertion of severity error or failure, or a runtime error.' };
    case 'error': return { message: fr ? 'Le design n\'a pas pu être compilé.' : 'The design could not be compiled.',
      hint: fr ? 'Corrigez les erreurs dans l\'ordre : la première provoque souvent les suivantes.' : 'Fix the errors in order: the first often causes the others.' };
    case 'timeout': return { message: fr ? 'La simulation a dépassé le temps alloué et a été arrêtée.' : 'The simulation ran out of time and was stopped.',
      hint: fr ? 'Un process sans wait ni liste de sensibilité boucle sans fin ; une horloge sans limite de temps aussi : ajoutez un wait, ou une limite de temps (stopTime).'
        : 'A process with neither wait nor sensitivity list loops forever, and so does a clock without a stop time: add a wait, or a stop time (stopTime).' };
    case 'aborted': return { message: fr ? 'Simulation interrompue.' : 'Simulation aborted.', hint: null };
    default: return { message: String(r.status), hint: null };
  }
}
