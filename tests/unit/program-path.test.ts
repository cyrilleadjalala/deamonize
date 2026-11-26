import { describe, it, expect } from 'vitest';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { programPath, recordedFolders, withProgramPath, withProjectFiles, type ProgramLookup } from '../../src/replay/runtime/program-path.js';
import { removeDir } from '../helpers/cleanup.js';

const FILES = new Set([
  'C:\\tools\\node.exe',
  'C:\\tools\\npm',
  'C:\\tools\\npm.cmd',
  'C:\\other\\node.exe',
  'C:\\other\\sqlite3.exe',
  'C:\\work\\bin\\report.bat',
  'C:\\work\\node.exe',
]);
const windows: ProgramLookup = {
  platform: 'win32',
  env: { PATH: '"C:\\tools";;C:\\other' },
  cwd: 'C:\\work',
  isFile: (path) => FILES.has(path),
};

describe('programPath', () => {
  it('finds a bare name in PATH, in the order of its folders', () => {
    expect(programPath('node', windows)).toBe('C:\\tools\\node.exe');
    expect(programPath('sqlite3', windows)).toBe('C:\\other\\sqlite3.exe');
  });

  it('takes a file Windows can start, not a shell script of the same name', () => {
    expect(programPath('npm', windows)).toBe('C:\\tools\\npm.cmd');
  });

  it('reads a relative path from the folder of the program, not from PATH', () => {
    expect(programPath('bin\\report', windows)).toBe('C:\\work\\bin\\report.bat');
    expect(programPath('./bin/report', windows)).toBe('C:\\work\\bin\\report.bat');
  });

  it('never runs a file of the current folder for a bare name', () => {
    expect(programPath('node', { ...windows, env: { Path: 'C:\\other' } })).toBe('C:\\other\\node.exe');
    expect(programPath('node', { ...windows, env: {} })).toBe('node');
  });

  it('leaves a name with an extension, an unknown name, and every name outside Windows as they are', () => {
    expect(programPath('node.EXE', windows)).toBe('node.EXE');
    expect(programPath('missing', windows)).toBe('missing');
    expect(programPath('node', { ...windows, platform: 'linux' })).toBe('node');
  });

  it('keeps the arguments of a command line', () => {
    expect(withProgramPath(['node', 'greeter.mjs', '-v'], windows)).toEqual(['C:\\tools\\node.exe', 'greeter.mjs', '-v']);
    expect(withProgramPath([], windows)).toEqual([]);
  });
});

describe('withProjectFiles', () => {
  const here = resolve('/out');
  const project = resolve('/project');
  const other = resolve('/other');
  const present = new Set([
    join(project, 'tests', 'greeter.mjs'),
    join(project, 'notes.db'),
    join(project, 'here.txt'),
    join(project, 'node'),
    join(project, '-v'),
    join(project, 'bin', 'tool'),
    join(here, 'here.txt'),
    join(other, 'notes.db'),
    join(other, 'only-other.txt'),
  ]);
  const lookup: ProgramLookup = { cwd: here, isFile: (path) => present.has(path) };
  const found = (command: string[], folders = [project, other]): string[] => withProjectFiles(command, folders, lookup);

  it('writes in full a file that is not here and is in a folder of the project, the first folder first', () => {
    expect(found(['node', 'tests/greeter.mjs', 'only-other.txt'])).toEqual(['node', join(project, 'tests', 'greeter.mjs'), join(other, 'only-other.txt')]);
    expect(found(['sqlite3', 'notes.db'])).toEqual(['sqlite3', join(project, 'notes.db')]);
    expect(found(['./bin/tool'])).toEqual([join(project, 'bin', 'tool')]);
  });

  it('changes nothing that already works, nor a bare program name, an option, a full path or an unknown word', () => {
    const command = ['node', 'here.txt', '-v', join(project, 'notes.db'), 'missing.txt', ''];
    expect(found(command)).toEqual(command);
    expect(found(['tests/greeter.mjs'], [])).toEqual(['tests/greeter.mjs']);
  });
});

describe('recordedFolders', () => {
  it('reads the full paths of the file, and nothing from a missing or broken one', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'daemonize-folders-'));
    try {
      const file = pathToFileURL(join(dir, 'project-folders.json'));
      expect(recordedFolders(file)).toEqual([]);
      await writeFile(file, JSON.stringify([dir, 'relative', 5]));
      expect(recordedFolders(file)).toEqual([dir]);
      await writeFile(file, '{"not": "a list"}');
      expect(recordedFolders(file)).toEqual([]);
      await writeFile(file, 'broken');
      expect(recordedFolders(file)).toEqual([]);
    } finally {
      await removeDir(dir);
    }
  });
});
