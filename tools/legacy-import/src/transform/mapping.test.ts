import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import mappingFile from '../../golden/transform/mapping.json';
import { parseMapping } from './mapping';

// The owner's mapping file (D-085): reviewed decisions, codes and catalog words only.
describe('the mapping file', () => {
  it('reads the real Delux mapping', () => {
    const real: unknown = JSON.parse(
      readFileSync(join(import.meta.dirname, '../../mapping/delux.json'), 'utf8'),
    );
    expect(() => parseMapping(real)).not.toThrow();
  });

  // W2-23 (D-131): the three Meezan accounts are banks of their own, and the legacy "bank customers" aren't customers.
  it('maps the Meezan accounts to their own banks and lists the bank customers', () => {
    const real = parseMapping(
      JSON.parse(readFileSync(join(import.meta.dirname, '../../mapping/delux.json'), 'utf8')),
    );
    expect(real.accounts.template.get('10-04-0001')).toBe('1150');
    expect(real.accounts.template.get('10-04-0002')).toBe('1161');
    expect(real.accounts.template.get('10-04-0003')).toBe('1162');
    expect(real.accounts.template.get('10-04-0004')).toBe('1163');
    expect([...real.bankPartners].sort()).toEqual(['0245', '0358', '0364', '0371']);
    // Each one is a bank in the shop's spec, so the import finds its account.
    const spec = JSON.parse(
      readFileSync(join(import.meta.dirname, '../../../../infra/db/tenants/delux.json'), 'utf8'),
    ) as { bankAccounts: { name: string; kind: string; accountCode: string }[] };
    const banks = new Map(spec.bankAccounts.map((b) => [b.accountCode, b]));
    for (const code of ['1150', '1161', '1162', '1163']) expect(banks.get(code)?.kind).toBe('bank');
    expect(parseMapping(mappingFile).bankPartners.size).toBe(0);
    expect(parseMapping({ ...mappingFile, bankPartners: [' 0358 '] }).bankPartners.has('0358')).toBe(true);
  });

  it('upper-cases its keys, so lookups ignore case', () => {
    const m = parseMapping({ ...mappingFile, countryBrands: { 'made in uae': 'United Arab Emirates' } });
    expect(m.countryBrands.get('MADE IN UAE')).toBe('United Arab Emirates');
  });

  it("reads the owner's size fixes, by any case; a mapping without them has none (W2-25, D-137)", () => {
    expect(parseMapping(mappingFile).sizeNames.get('RH')).toBe('R/H');
    expect(parseMapping({ ...mappingFile, sizeNames: { ' l h ': 'L/H' } }).sizeNames.get('L H')).toBe('L/H');
    const without: Record<string, unknown> = { ...mappingFile };
    delete without['sizeNames'];
    expect(parseMapping(without).sizeNames.size).toBe(0);
  });

  it('refuses a misspelt section or a tier that is not RETAIL, MECHANIC or WHOLESALE', () => {
    expect(() => parseMapping({ ...mappingFile, countryBrand: {} })).toThrow(/countryBrand/);
    expect(() => parseMapping({ ...mappingFile, partyTiers: { '0150': 'VIP' } })).toThrow(/partyTiers/);
  });

  it('reads credit terms in whole rupees as minor units, each optional (W1-09, owner answer 5)', () => {
    const m = parseMapping({
      ...mappingFile,
      partyCredit: {
        ' 0150 ': { creditLimit: 100000, offlineDailyCap: 0 },
        '0200': { creditAllowed: false },
      },
    });
    expect(m.partyCredit.get('0150')).toEqual({ creditLimit: 10000000, offlineDailyCap: 0 });
    expect(m.partyCredit.get('0200')).toEqual({ creditAllowed: false });
    expect(parseMapping(mappingFile).partyCredit.size).toBe(0);
    expect(
      parseMapping({ ...mappingFile, partyCredit: { '0150': { creditLimit: null } } }).partyCredit.get(
        '0150',
      ),
    ).toEqual({ creditLimit: null });
  });

  it('refuses credit terms in paisa, below zero or with an unknown field', () => {
    for (const terms of [{ creditLimit: 1500.5 }, { offlineDailyCap: -1 }, { limit: 100 }])
      expect(() => parseMapping({ ...mappingFile, partyCredit: { '0150': terms } })).toThrow(/partyCredit/);
  });
});
