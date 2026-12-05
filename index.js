import fs from 'node:fs';
import { isUtf8 } from 'node:buffer';
import path from 'node:path';
import stripJsonComments from 'strip-json-comments';

/**
 * Finds and reads the commitizen configuration for a project.
 *
 * This is the loader that `require('commitizen').configLoader.load()` has
 * always used, published on its own so adapters can read their config without
 * depending on all of commitizen.
 */

// Configuration files, in priority order within each directory.
export const CONFIG_FILES = ['.czrc', '.cz.json', 'package.json'];

/**
 * Returns the commitizen config, or undefined when there is none.
 *
 * - With `configPath`, reads that file (relative to `cwd`) and nothing else.
 * - Otherwise walks up from `cwd` (default: the current directory) and uses
 *   the first directory that has any of CONFIG_FILES. The search stops there,
 *   even if that file is a package.json with no commitizen config.
 * - If that finds nothing, tries CONFIG_FILES in the home directory
 *   (USERPROFILE, HOMEPATH, then HOME).
 *
 * Invalid JSON, or a file that isn't UTF-8, throws.
 */
export function load(configPath, cwd) {
  let directory = cwd || process.cwd();

  if (configPath) {
    return readConfig(configPath, directory);
  }

  let content = readConfig(findUp(CONFIG_FILES, directory), directory);
  if (content) {
    return content;
  }

  let homeDirectories = [
    process.env.USERPROFILE,
    process.env.HOMEPATH,
    process.env.HOME,
  ];
  for (let home of homeDirectories) {
    if (!home) {
      continue;
    }
    for (let file of CONFIG_FILES) {
      content = readConfig(file, home);
      if (content) {
        return content;
      }
    }
  }
}

// Returns the path of the first of `files` found in `start` or the nearest
// parent directory that has any of them.
function findUp(files, start) {
  let directory = path.resolve(start);
  for (;;) {
    for (let file of files) {
      let candidate = path.join(directory, file);
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
    let parent = path.dirname(directory);
    if (parent === directory) {
      return undefined;
    }
    directory = parent;
  }
}

// Reads a config file and returns the commitizen settings in it, or undefined
// when the file doesn't exist or holds no commitizen settings.
function readConfig(configPath, baseDirectory) {
  if (!configPath) {
    return undefined;
  }

  let resolvedPath = path.resolve(baseDirectory, configPath);
  if (!fs.existsSync(resolvedPath)) {
    return undefined;
  }

  let content = parseConfigFile(resolvedPath);
  if (path.basename(resolvedPath) !== 'package.json') {
    // .czrc, .cz.json or a file named explicitly: the whole file is the config.
    return content;
  }

  if (content.config && content.config.commitizen) {
    return content.config.commitizen;
  }
  if (content.czConfig) {
    console.error(
      `Warning: ${resolvedPath} uses "czConfig", which is deprecated. ` +
        'Move it to "config": { "commitizen": { ... } } instead.',
    );
    return content.czConfig;
  }
  return undefined;
}

// Parses a config file. JSON with comments is allowed except in .js and
// .json files.
function parseConfigFile(configPath) {
  let buffer = fs.readFileSync(configPath);
  if (!isUtf8(buffer)) {
    throw new Error(
      `The config file at "${configPath}" isn't UTF-8. Save it as UTF-8 and try again.`,
    );
  }

  let text = buffer.toString('utf8');
  // Strip a UTF-8 byte order mark, if present.
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }

  let extension = path.extname(configPath);
  let allowsComments = extension !== '.js' && extension !== '.json';

  let parsed;
  try {
    parsed = JSON.parse(allowsComments ? stripJsonComments(text) : text);
  } catch (error) {
    error.message = `Parsing JSON at ${configPath} for commitizen config failed:\n${error.message}`;
    throw error;
  }

  if (parsed === null || typeof parsed !== 'object') {
    throw new Error(
      `The config file at "${configPath}" must contain a JSON object`,
    );
  }

  Object.defineProperty(parsed, 'configPath', { value: configPath });
  return parsed;
}
