import { describe, it, expect } from 'vitest';
import { programPath, withProgramPath, type ProgramLookup } from '../../src/replay/runtime/program-path.js';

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
