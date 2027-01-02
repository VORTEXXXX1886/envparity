import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const CONFIG_FILE = 'envparity.json';

const TYPES = {
  example: (v) => typeof v === 'string' && v !== '',
  paths: isStringList,
  ignore: isStringList,
  exclude: isStringList,
  readers: isStringList,
  strict: (v) => typeof v === 'boolean',
};

function isStringList(value) {
  return Array.isArray(value) && value.every((v) => typeof v === 'string' && v !== '');
}

export function loadConfig(cwd) {
  const path = resolve(cwd, CONFIG_FILE);
  if (!existsSync(path)) return {};
  let config;
  try {
    config = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`${CONFIG_FILE} is not valid JSON: ${error.message}`);
  }
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error(`${CONFIG_FILE} must contain an object`);
  }
  // A typo such as "ignores" must not silently change what CI enforces.
  for (const [key, value] of Object.entries(config)) {
    if (key === '$schema') continue;
    if (!Object.hasOwn(TYPES, key)) throw new Error(`${CONFIG_FILE}: unknown key "${key}"`);
    if (!TYPES[key](value)) throw new Error(`${CONFIG_FILE}: invalid value for "${key}"`);
  }
  return config;
}

export function addIgnores(cwd, names) {
  const config = loadConfig(cwd);
  config.ignore = [...new Set([...(config.ignore ?? []), ...names])];
  writeFileSync(resolve(cwd, CONFIG_FILE), `${JSON.stringify(config, null, 2)}\n`);
}
