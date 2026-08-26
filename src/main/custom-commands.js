'use strict';

// User-defined slash commands stored as markdown files. Each *.md file
// directly inside a commands directory defines one command: optional ---
// frontmatter at the very top with `name:` and `description:` keys, then a
// body template where {{args}} marks where the user's arguments go.
// Directories are scanned in order and the first definition of a name wins.
// No external deps.

const fs = require('node:fs');
const path = require('node:path');

const COMMAND_NAME_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const ARGS_PLACEHOLDER = '{{args}}';

function loadCustomCommands(dirs) {
  const commands = [];
  const diagnostics = [];
  const seen = new Set();

  for (const dir of Array.isArray(dirs) ? dirs : []) {
    for (const filePath of listCommandFiles(dir)) {
      const parsed = readCommand(filePath, dir);
      if (parsed.diagnostic) {
        diagnostics.push(parsed.diagnostic);
        continue;
      }
      if (seen.has(parsed.command.name)) continue; // first directory wins
      seen.add(parsed.command.name);
      commands.push(parsed.command);
    }
  }

  commands.sort((a, b) => a.name.localeCompare(b.name));
  return { commands, diagnostics };
}

// Non-recursive listing of *.md files. Missing or unreadable directories
// are skipped silently.
function listCommandFiles(dir) {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.md'))
      .map((entry) => path.join(dir, entry.name));
  } catch {
    return [];
  }
}

function readCommand(filePath, sourceDir) {
  let content;
  try {
    content = fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    return { diagnostic: { path: filePath, message: `Could not read command file: ${describeError(error)}` } };
  }

  const { frontmatter, body } = parseCommandFile(content);
  const explicitName = String(frontmatter.name || '').trim();
  const name = explicitName || deriveNameFromFilename(path.basename(filePath));

  if (!COMMAND_NAME_PATTERN.test(name)) {
    return {
      diagnostic: {
        path: filePath,
        message: `Invalid command name "${name}": must match ${COMMAND_NAME_PATTERN} (lowercase letters, digits, dashes).`
      }
    };
  }

  return {
    command: {
      name,
      description: String(frontmatter.description || '').trim(),
      template: body.trim(),
      path: filePath,
      sourceDir
    }
  };
}

// Splits optional --- frontmatter (delimited by `---` lines at the very top)
// from the body template. Simple `key: value` parsing only, no YAML lib.
function parseCommandFile(content) {
  const normalized = String(content || '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');

  if (lines[0] === undefined || lines[0].trim() !== '---') {
    return { frontmatter: {}, body: normalized };
  }

  let end = -1;
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index].trim() === '---') {
      end = index;
      break;
    }
  }
  if (end === -1) return { frontmatter: {}, body: normalized }; // unterminated frontmatter

  const frontmatter = {};
  for (let index = 1; index < end; index += 1) {
    const match = lines[index].match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!match) continue;
    const key = match[1].toLowerCase();
    if (!(key in frontmatter)) frontmatter[key] = match[2].trim();
  }

  return { frontmatter, body: lines.slice(end + 1).join('\n') };
}

function deriveNameFromFilename(fileName) {
  return String(fileName || '')
    .replace(/\.md$/i, '')
    .toLowerCase()
    .replaceAll(' ', '-');
}

// Fills a command template with the user's argument string:
// - every {{args}} occurrence is replaced by the trimmed arguments;
// - a template without a placeholder gets the arguments appended inside a
//   <user_input> block so the model still sees them;
// - an empty template passes the arguments through untouched.
function expandCommand(template, argsString) {
  const args = String(argsString ?? '').trim();
  const text = String(template ?? '');

  if (!text.trim()) return args;
  if (text.includes(ARGS_PLACEHOLDER)) return text.replaceAll(ARGS_PLACEHOLDER, args);
  if (!args) return text;
  return `${text}\n\n<user_input>\n${args}\n</user_input>`;
}

function describeError(error) {
  return error?.message || String(error);
}

module.exports = {
  loadCustomCommands,
  expandCommand
};
