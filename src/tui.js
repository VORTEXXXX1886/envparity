import { emitKeypressEvents } from 'node:readline';

// File names come from the scanned repository and must not inject terminal codes.
export const clean = (text) => text.replace(/[\x00-\x1f\x7f-\x9f]/g, '?');

export function createState(result, example) {
  const items = [
    ...result.missing.map((m) => ({ kind: 'missing', name: m.name, locations: m.locations })),
    ...result.unused.map((name) => ({ kind: 'unused', name, locations: [] })),
  ];
  return {
    items, example, files: result.files, skipped: result.skipped.length,
    cursor: 0, selected: new Set(), open: false, message: '',
  };
}

/** Pure key handling; `action` tells the caller which side effect to perform. */
export function reduce(state, key) {
  const next = { ...state, selected: new Set(state.selected), message: '' };
  const last = state.items.length - 1;
  const item = state.items[state.cursor];
  const chosen = (kind) => {
    const names = state.items.filter((i) => state.selected.has(i.name)).map((i) => i.name);
    const list = names.length ? names : item ? [item.name] : [];
    return list.filter((n) => !kind || state.items.find((i) => i.name === n).kind === kind);
  };
  const move = (to) => {
    next.cursor = Math.max(0, Math.min(last, to));
    next.open = false;
    return { state: next };
  };

  switch (key) {
    case 'up': case 'k': return move(state.cursor - 1);
    case 'down': case 'j': return move(state.cursor + 1);
    case 'pageup': return move(state.cursor - 10);
    case 'pagedown': return move(state.cursor + 10);
    case 'home': return move(0);
    case 'end': return move(last);
    case 'space':
      if (item && !next.selected.delete(item.name)) next.selected.add(item.name);
      return { state: next };
    case 'return':
      next.open = !state.open;
      return { state: next };
    case 'a': {
      const names = chosen('missing');
      if (names.length) return { state: next, action: { type: 'add', names } };
      next.message = 'Nothing missing to add';
      return { state: next };
    }
    case 'i': {
      const names = chosen();
      return names.length ? { state: next, action: { type: 'ignore', names } } : { state: next };
    }
    case 'r': return { state: next, action: { type: 'rescan' } };
    case 'q': case 'escape': return { state: next, action: { type: 'quit' } };
    default: return { state };
  }
}

export function render(state, { columns = 80, rows = 24, color = true } = {}) {
  const paint = (code, text) => (color ? `\x1b[${code}m${text}\x1b[0m` : text);
  const fit = (text) => {
    const safe = clean(text);
    return safe.length > columns - 1 ? `${safe.slice(0, Math.max(0, columns - 2))}…` : safe;
  };
  const missing = state.items.filter((i) => i.kind === 'missing').length;

  const head = [
    paint('1;36', fit('envparity')),
    paint('2', fit(`${state.files} file(s) · ${state.example}${state.skipped ? ` · ${state.skipped} skipped` : ''}`)),
    paint(missing ? '1;31' : '1;32', fit(`${missing} missing · ${state.items.length - missing} unused`)),
    '',
  ];
  const foot = [
    '',
    paint('33', fit(state.message)),
    paint('2', fit('↑↓ move  space select  enter locations  a add  i ignore  r rescan  q quit')),
  ];

  const item = state.items[state.cursor];
  const details = [];
  if (state.open && item) {
    const shown = item.locations.slice(0, 5);
    details.push('', paint('1', fit(item.name)));
    for (const location of shown) details.push(fit(`  ${location}`));
    if (item.locations.length > shown.length) details.push(fit(`  +${item.locations.length - shown.length} more`));
    if (!item.locations.length) details.push(fit('  Documented, but no code reads it'));
  }

  details.splice(Math.max(0, rows - head.length - foot.length - 1));
  const room = Math.max(1, rows - head.length - foot.length - details.length);
  const start = Math.max(0, Math.min(state.cursor - Math.floor(room / 2), state.items.length - room));
  const body = state.items.slice(start, start + room).map((entry, offset) => {
    const index = start + offset;
    const mark = state.selected.has(entry.name) ? '●' : '○';
    const text = fit(`${index === state.cursor ? '›' : ' '} ${mark} ${entry.kind.padEnd(8)}${entry.name}`);
    if (index === state.cursor) return paint('7', text);
    return paint(entry.kind === 'missing' ? '31' : '33', text);
  });
  if (!body.length) body.push(paint('32', fit('  Everything is documented.')));

  return [...head, ...body, ...details, ...foot].slice(0, Math.max(1, rows)).join('\n');
}

export function runTui({ load, add, ignore, example, input = process.stdin, output = process.stdout }) {
  if (!input.isTTY || !output.isTTY) throw new Error('--tui needs an interactive terminal');
  const color = !process.env.NO_COLOR;
  let state = createState(load(), example);

  return new Promise((done, fail) => {
    const draw = () => {
      output.write(`\x1b[H\x1b[2J${render(state, { columns: output.columns, rows: output.rows, color })}`);
    };
    const onKey = (text, key = {}) => {
      try {
        if ((key.ctrl || key.meta) && !(key.ctrl && key.name === 'c') && key.name !== 'escape') return;
        const name = key.ctrl && key.name === 'c' ? 'q' : key.name ?? text;
        const step = reduce(state, name);
        state = step.state;
        const { action } = step;
        if (action?.type === 'quit') return stop();
        if (action) {
          let message = 'Rescanned';
          if (action.type === 'add') {
            add(action.names);
            message = `Added ${action.names.length} name(s) to ${example}`;
          } else if (action.type === 'ignore') {
            ignore(action.names);
            message = `Ignored ${action.names.length} name(s) in envparity.json`;
          }
          const cursor = state.cursor;
          state = createState(load(), example);
          state.cursor = Math.max(0, Math.min(cursor, state.items.length - 1));
          state.message = message;
        }
        draw();
      } catch (error) {
        state = { ...state, message: error.message };
        draw();
      }
    };
    const restore = () => {
      input.off('keypress', onKey);
      for (const signal of ['SIGTERM', 'SIGHUP']) process.off(signal, onSignal);
      output.off('resize', draw);
      input.setRawMode(false);
      input.pause();
      output.write('\x1b[?25h\x1b[?1049l');
    };
    function onSignal(signal) {
      restore();
      process.kill(process.pid, signal);
    }
    function stop() {
      restore();
      done(state);
    }
    try {
      emitKeypressEvents(input);
      input.setRawMode(true);
      input.resume();
      input.on('keypress', onKey);
      output.on('resize', draw);
      for (const signal of ['SIGTERM', 'SIGHUP']) process.once(signal, onSignal);
      output.write('\x1b[?1049h\x1b[?25l');
      draw();
    } catch (error) {
      restore();
      fail(error);
    }
  });
}
