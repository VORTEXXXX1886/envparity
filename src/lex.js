// A `/` after these is division, although `!`, `++` and `--` look like operators.
const POSTFIX = /(?:\+\+|--|[\w$)\]]!)\s*$/;
const REGEX_PREFIX = /(?:^|[(,=:[!&|?{};+\-*%<>~^]|\b(?:return|typeof|case|yield|await))\s*$/;

/**
 * For JSX, templates and Ruby, where quotes and `/*` often are not what they
 * look like. Only comments that start a line are blanked, so a mistake here
 * produces an extra warning instead of a hidden read.
 */
export function blankLineComments(source, lang) {
  const pattern = lang === 'rb'
    ? /^=begin\b[\s\S]*?^=end\b|^[ \t]*#.*$/gm
    : /^[ \t]*(?:\/\/.*$|\{?\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->)/gm;
  const code = source.replace(pattern, (comment) => comment.replace(/[^\r\n]/g, ' '));
  return { code, strings: [] };
}

/**
 * Blank out comments and record where string contents are, keeping every offset
 * unchanged so match positions still map to the original lines.
 */
export function lex(source, lang) {
  const out = source.split('');
  const strings = [];
  const n = source.length;
  const hash = lang === 'py';
  // Failed starts are remembered: rescanning them recursively is exponential.
  const unclosed = new Set();

  const blank = (from, to) => {
    for (let k = from; k < to; k += 1) if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' ';
  };
  const endOfLine = (i) => {
    const at = source.indexOf('\n', i);
    return at === -1 ? n : at;
  };

  // Returns the index after the closing quote, or -1 when the quote never closes.
  function string(i, quote, interpolation) {
    if (unclosed.has(i)) return -1;
    const recorded = strings.length;
    const fail = () => {
      unclosed.add(i);
      strings.length = recorded;
      return -1;
    };
    const multiline = quote.length === 3 || quote === '`';
    let from = i + quote.length;
    let j = from;
    while (j < n) {
      if (source[j] === '\\' && !(lang === 'go' && quote === '`')) {
        j += 2;
      } else if (source.startsWith(quote, j)) {
        strings.push([from, j]);
        return j + quote.length;
      } else if (interpolation === '{' && (source.startsWith('{{', j) || source.startsWith('}}', j))) {
        j += 2;
      } else if (interpolation && source.startsWith(interpolation, j)) {
        strings.push([from, j]);
        j = code(j + interpolation.length, true);
        from = j;
      } else if (!multiline && source[j] === '\n') {
        return fail();
      } else {
        j += 1;
      }
    }
    return fail();
  }

  // Scans code; inside an interpolation it returns after the matching brace.
  function code(i, nested) {
    let depth = 0;
    let j = i;
    while (j < n) {
      const c = source[j];
      const two = c + source[j + 1];
      if (hash && !nested && c === '#') {
        const end = endOfLine(j);
        blank(j, end);
        j = end;
      } else if (!hash && two === '//') {
        const end = endOfLine(j);
        blank(j, end);
        j = end;
      } else if (!hash && (two === '/*' || source.startsWith('<!--', j))) {
        const close = two === '/*' ? '*/' : '-->';
        const at = source.indexOf(close, j + 2);
        const end = at === -1 ? n : at + close.length;
        blank(j, end);
        j = end;
      } else if (lang === 'js' && c === '/' && REGEX_PREFIX.test(source.slice(Math.max(0, j - 12), j))
        && !POSTFIX.test(source.slice(Math.max(0, j - 12), j))) {
        const literal = /\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+\//y;
        literal.lastIndex = j;
        if (literal.test(source)) {
          strings.push([j + 1, literal.lastIndex - 1]);
          j = literal.lastIndex;
        } else j += 1;
      } else if (c === '"' || c === "'" || c === '`') {
        const quote = lang === 'py' && source.startsWith(c.repeat(3), j) ? c.repeat(3) : c;
        let interpolation = null;
        if (lang === 'js' && c === '`') interpolation = '${';
        if (lang === 'py' && /(?:^|[^\w])(?:f|rf|fr)$/i.test(source.slice(Math.max(0, j - 3), j))) {
          interpolation = '{';
        }
        const end = string(j, quote, interpolation);
        j = end === -1 ? j + 1 : end;
      } else {
        if (c === '{') depth += 1;
        if (c === '}') {
          if (nested && depth === 0) return j + 1;
          depth -= 1;
        }
        j += 1;
      }
    }
    return n;
  }

  code(0, false);
  return { code: out.join(''), strings: strings.sort((a, b) => a[0] - b[0]) };
}
