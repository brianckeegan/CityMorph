// @vitest-environment jsdom
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SETTINGS_PAGE, buildSettingsDoc } from '../scripts/settingsDoc';
import { CONTROL_LEVELS } from '../src/ui/levels';

const page = resolve(process.cwd(), SETTINGS_PAGE);

// `npm run docs:settings` sets this and rewrites the page instead of checking it.
if (process.env.WRITE_SETTINGS_DOC === '1') {
  it('writes the settings reference', () => {
    writeFileSync(page, buildSettingsDoc());
  });
} else {
  describe('settings reference (docs/reference/settings.md)', () => {
    const fresh = buildSettingsDoc();

    it('is up to date with the code', () => {
      const committed = readFileSync(page, 'utf8');
      expect(
        committed === fresh,
        'docs/reference/settings.md is out of date. Run `npm run docs:settings` in web/ and commit the result.',
      ).toBe(true);
    });

    it('lists every control id from CONTROL_LEVELS', () => {
      for (const id of Object.keys(CONTROL_LEVELS)) expect(fresh, id).toContain(`\`${id}\``);
    });

    it('describes the main growth, transit and retreat settings', () => {
      for (const s of ['Directedness', 'Agglomeration (J)', 'Spring stiffness', 'Economy of scale', 'Share who move', 'Floodplain reduction'])
        expect(fresh, s).toContain(s);
    });
  });
}
