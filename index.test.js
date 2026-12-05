import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'chai';

import { CONFIG_FILES, load } from './index.js';

const fixtures = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'test',
  'fixtures',
);
const HOME_VARIABLES = ['USERPROFILE', 'HOMEPATH', 'HOME'];

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    typeof content === 'string' ? content : JSON.stringify(content),
  );
}

describe('@commitizen/config', function () {
  let base;
  let savedHome;
  let savedCwd;

  beforeEach(function () {
    base = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'commitizen-config-')),
    );
    // Point every home variable at an empty directory, so a developer's own
    // ~/.czrc never leaks into the tests.
    savedHome = {};
    for (let name of HOME_VARIABLES) {
      savedHome[name] = process.env[name];
      delete process.env[name];
    }
    process.env.HOME = path.join(base, 'home');
    fs.mkdirSync(process.env.HOME);
    savedCwd = process.cwd();
  });

  afterEach(function () {
    process.chdir(savedCwd);
    for (let name of HOME_VARIABLES) {
      if (savedHome[name] === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = savedHome[name];
      }
    }
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('looks for .czrc, .cz.json and package.json, in that order', function () {
    expect(CONFIG_FILES).to.deep.equal(['.czrc', '.cz.json', 'package.json']);
  });

  describe('with an explicit config path', function () {
    it('reads that file relative to cwd', function () {
      expect(load('valid-json-rc', fixtures)).to.deep.equal({ some: 'json' });
    });

    it('returns undefined when the file does not exist', function () {
      expect(load('missing.json', fixtures)).to.equal(undefined);
    });

    it('does not fall back to the home directory', function () {
      write(path.join(process.env.HOME, '.czrc'), { path: 'home' });
      expect(load('missing.json', fixtures)).to.equal(undefined);
    });
  });

  describe('parsing', function () {
    it('allows comments in rc files', function () {
      expect(load('valid-json-rc', fixtures)).to.deep.equal({ some: 'json' });
    });

    it('strips a UTF-8 byte order mark', function () {
      expect(load('valid-json-rc-bom', fixtures)).to.deep.equal({
        some: 'json',
      });
    });

    it('throws for invalid JSON, keeping the parser message', function () {
      expect(() => load('invalid-json.json', fixtures)).to.throw(
        /Parsing JSON at .*invalid-json\.json for commitizen config failed:\n\S/,
      );
      expect(() => load('invalid-json-rc', fixtures)).to.throw(
        /Parsing JSON at .*invalid-json-rc/,
      );
    });

    it('throws for a file that is not UTF-8', function () {
      expect(() => load('invalid-charset.json', fixtures)).to.throw(
        /isn't UTF-8\. Save it as UTF-8/,
      );
    });

    it('throws for a file that is not a JSON object', function () {
      write(path.join(base, '.czrc'), '"just a string"');
      expect(() => load('.czrc', base)).to.throw(/must contain a JSON object/);
    });

    it('records where the config came from without making it enumerable', function () {
      write(path.join(base, '.czrc'), { path: 'rc' });
      let config = load(undefined, base);
      expect(config.configPath).to.equal(path.join(base, '.czrc'));
      expect(Object.keys(config)).to.deep.equal(['path']);
    });
  });

  describe('package.json', function () {
    it('uses config.commitizen', function () {
      write(path.join(base, 'package.json'), {
        config: { commitizen: { path: 'npm-style' } },
      });
      expect(load(undefined, base)).to.deep.equal({ path: 'npm-style' });
    });

    it('still reads the deprecated czConfig, with a warning', function () {
      write(path.join(base, 'package.json'), { czConfig: { path: 'old' } });
      let warnings = [];
      let originalError = console.error;
      console.error = (message) => warnings.push(message);
      try {
        expect(load(undefined, base)).to.deep.equal({ path: 'old' });
      } finally {
        console.error = originalError;
      }
      expect(warnings).to.have.length(1);
      expect(warnings[0]).to.match(/uses "czConfig", which is deprecated/);
    });

    it('returns undefined when it has no commitizen config', function () {
      write(path.join(base, 'package.json'), { name: 'demo' });
      expect(load(undefined, base)).to.equal(undefined);
    });
  });

  describe('searching', function () {
    it('prefers .czrc, then .cz.json, then package.json', function () {
      let project = path.join(base, 'project');
      write(path.join(project, 'package.json'), {
        config: { commitizen: { path: 'package' } },
      });
      expect(load(undefined, project)).to.deep.equal({ path: 'package' });
      write(path.join(project, '.cz.json'), { path: 'cz-json' });
      expect(load(undefined, project)).to.deep.equal({ path: 'cz-json' });
      write(path.join(project, '.czrc'), { path: 'czrc' });
      expect(load(undefined, project)).to.deep.equal({ path: 'czrc' });
    });

    it('walks up to the nearest directory with a config file', function () {
      write(path.join(base, 'a', '.czrc'), { path: 'a' });
      let nested = path.join(base, 'a', 'b', 'c');
      fs.mkdirSync(nested, { recursive: true });
      expect(load(undefined, nested)).to.deep.equal({ path: 'a' });
    });

    it('stops at the nearest package.json even if it has no commitizen config', function () {
      // A nested package without config hides the parent's config and falls
      // through to the home directory, as commitizen always has.
      write(path.join(base, 'a', '.czrc'), { path: 'parent' });
      write(path.join(base, 'a', 'b', 'package.json'), { name: 'nested' });
      write(path.join(process.env.HOME, '.czrc'), { path: 'home' });
      expect(load(undefined, path.join(base, 'a', 'b'))).to.deep.equal({
        path: 'home',
      });
    });

    it('defaults to the current directory', function () {
      write(path.join(base, 'project', '.czrc'), { path: 'cwd' });
      process.chdir(path.join(base, 'project'));
      expect(load()).to.deep.equal({ path: 'cwd' });
    });
  });

  describe('home directory fallback', function () {
    let project;

    beforeEach(function () {
      project = path.join(base, 'project');
      fs.mkdirSync(project);
    });

    it('uses a config in the home directory when the project has none', function () {
      write(path.join(process.env.HOME, '.cz.json'), { path: 'home' });
      expect(load(undefined, project)).to.deep.equal({ path: 'home' });
    });

    it('tries USERPROFILE, then HOMEPATH, then HOME', function () {
      let userProfile = path.join(base, 'userprofile');
      let homePath = path.join(base, 'homepath');
      write(path.join(process.env.HOME, '.czrc'), { path: 'HOME' });
      write(path.join(homePath, '.czrc'), { path: 'HOMEPATH' });
      write(path.join(userProfile, '.czrc'), { path: 'USERPROFILE' });

      process.env.HOMEPATH = homePath;
      expect(load(undefined, project)).to.deep.equal({ path: 'HOMEPATH' });
      process.env.USERPROFILE = userProfile;
      expect(load(undefined, project)).to.deep.equal({ path: 'USERPROFILE' });
    });

    it('returns undefined when there is no config anywhere', function () {
      expect(load(undefined, project)).to.equal(undefined);
    });

    it('returns undefined when no home directory is set', function () {
      delete process.env.HOME;
      expect(load(undefined, project)).to.equal(undefined);
    });
  });
});
