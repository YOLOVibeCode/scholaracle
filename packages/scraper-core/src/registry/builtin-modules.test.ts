/**
 * Builtin module registry — host coverage tests (TDD).
 */

import { getBuiltinModules } from './builtin-modules';
import { matchHost } from './manifest';

describe('getBuiltinModules', () => {
  it('includes canvas, skyward, aeries, and parent-square modules', () => {
    const ids = getBuiltinModules().map((m) => m.metadata.id);
    expect(ids).toContain('canvas');
    expect(ids).toContain('skyward');
    expect(ids).toContain('aeries');
    expect(ids).toContain('parent-square');
  });

  describe('skyward module', () => {
    function skywardHosts() {
      const mod = getBuiltinModules().find((m) => m.metadata.id === 'skyward');
      if (!mod) throw new Error('skyward builtin not found');
      return mod.metadata.hosts;
    }

    it('matches *.skyward.com portals', () => {
      expect(matchHost(skywardHosts(), 'https://school.skyward.com/home')).toBe(true);
    });

    it('matches skyward.iscorp.com portals (Avery Sample portal)', () => {
      expect(
        matchHost(
          skywardHosts(),
          'https://skyward.iscorp.com/scripts/wsisa.dll/WService=wsFin/seplog01.w'
        )
      ).toBe(true);
    });
  });

  describe('parent-square module', () => {
    it('matches www.parentsquare.com', () => {
      const mod = getBuiltinModules().find((m) => m.metadata.id === 'parent-square');
      if (!mod) throw new Error('parent-square builtin not found');
      expect(matchHost(mod.metadata.hosts, 'https://www.parentsquare.com/')).toBe(true);
    });
  });
});
