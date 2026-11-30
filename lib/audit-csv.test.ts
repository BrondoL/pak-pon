import { describe, it, expect } from 'vitest';
import { csvEscape, toCsv } from './audit-csv';

describe('csvEscape', () => {
  it('plain value stays plain', () => {
    expect(csvEscape('Siti')).toBe('Siti');
  });

  it('quotes commas, quotes, and newlines', () => {
    expect(csvEscape('a,b')).toBe('"a,b"');
    expect(csvEscape('kata "penting"')).toBe('"kata ""penting"""');
    expect(csvEscape('baris1\nbaris2')).toBe('"baris1\nbaris2"');
  });

  it('serializes objects as JSON', () => {
    expect(csvEscape({ qty: 2 })).toBe('"{""qty"":2}"');
  });

  it('null/undefined become empty', () => {
    expect(csvEscape(null)).toBe('');
    expect(csvEscape(undefined)).toBe('');
  });
});

describe('toCsv', () => {
  it('writes header and rows', () => {
    const csv = toCsv(
      [{ actor: 'Siti', action: 'delete' }, { actor: 'Budi', action: 'update' }],
      [{ key: 'actor', label: 'Pelaku' }, { key: 'action', label: 'Aksi' }],
    );
    expect(csv).toBe('Pelaku,Aksi\r\nSiti,delete\r\nBudi,update');
  });
});
