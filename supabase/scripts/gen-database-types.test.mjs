import assert from 'node:assert/strict';
import test from 'node:test';
import { compareSchemaInventories, extractPublicSchemaInventory } from './gen-database-types.mjs';

const sample = (extra = {}) => `
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];
export type Database = {
  public: {
    Tables: {
      groups: {
        Row: {
          id: string;
          name: string;
          ${extra.col ?? ''}
        };
        Insert: { id?: string; name: string };
        Update: { id?: string; name?: string };
        Relationships: [];
      };
      ${extra.table ?? ''}
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      get_store_snapshot: { Args: Record<PropertyKey, never>; Returns: Json };
      ${extra.fn ?? ''}
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};
`;

test('extractPublicSchemaInventory reads tables, columns, and functions', () => {
  const inv = extractPublicSchemaInventory(sample());
  assert.deepEqual(inv.tables, ['groups']);
  assert.deepEqual(inv.tableColumns.groups, ['id', 'name']);
  assert.deepEqual(inv.functions, ['get_store_snapshot']);
});

test('compareSchemaInventories passes on matching schemas and reports missing tables, columns, or functions', () => {
  assert.deepEqual(compareSchemaInventories(sample(), sample()), []);
  const missingTable = compareSchemaInventories(sample(), sample({
    table: 'profiles: { Row: { id: string; }; Insert: { id: string }; Update: { id?: string }; Relationships: []; };',
  }));
  assert.ok(missingTable.some((d) => d.includes('tables missing from checked-in types: profiles')));

  const missingCol = compareSchemaInventories(sample(), sample({ col: 'invite_code: string;' }));
  assert.ok(missingCol.some((d) => d.includes('table groups missing columns: invite_code')));

  const missingFn = compareSchemaInventories(sample(), sample({
    fn: 'sync_group: { Args: { p_group_id: string }; Returns: Json };',
  }));
  assert.ok(missingFn.some((d) => d.includes('functions missing from checked-in types: sync_group')));
});
