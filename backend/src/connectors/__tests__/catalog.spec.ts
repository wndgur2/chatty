import { CONNECTOR_CATALOG } from '../catalog';

const NAME_PATTERN = /^[a-z0-9_]+$/;

describe('connector catalog', () => {
  it('offers at least 30 connectors', () => {
    expect(CONNECTOR_CATALOG.length).toBeGreaterThanOrEqual(30);
  });

  it('uses unique, tool-safe connector ids', () => {
    const ids = CONNECTOR_CATALOG.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(id).toMatch(NAME_PATTERN);
      expect(id).not.toContain('__');
      expect(id.length).toBeLessThanOrEqual(64);
    }
  });

  describe.each(CONNECTOR_CATALOG.map((c) => [c.id, c] as const))(
    '%s',
    (_id, connector) => {
      it('has a name, description and https docs link', () => {
        expect(connector.name.trim()).not.toBe('');
        expect(connector.description.trim()).not.toBe('');
        expect(connector.docsUrl).toMatch(/^https:\/\//);
      });

      it('declares unique credential fields', () => {
        const keys = connector.authFields.map((f) => f.key);
        expect(new Set(keys).size).toBe(keys.length);
      });

      it('has tools with valid names and schemas', () => {
        expect(connector.tools.length).toBeGreaterThan(0);
        const names = connector.tools.map((t) => t.name);
        expect(new Set(names).size).toBe(names.length);
        for (const tool of connector.tools) {
          expect(tool.name).toMatch(NAME_PATTERN);
          // Ollama and most providers cap function names at 64 characters.
          expect(`${connector.id}__${tool.name}`.length).toBeLessThanOrEqual(
            64,
          );
          expect(tool.description.trim()).not.toBe('');
          expect(['read', 'write']).toContain(tool.access);
          expect(tool.parameters.type).toBe('object');
          for (const required of tool.parameters.required ?? []) {
            expect(tool.parameters.properties).toHaveProperty(required);
          }
        }
      });
    },
  );
});
