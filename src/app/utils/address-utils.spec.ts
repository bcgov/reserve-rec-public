import { allProvincesPickList, getProvinceCodeFromName, getProvinceNameFromCode } from './address-utils';

describe('province lookups', () => {
  it('resolves codes and unambiguous legacy names without guessing ambiguous names', () => {
    expect(getProvinceCodeFromName('CA-BC')).toBe('CA-BC');
    expect(getProvinceCodeFromName('British Columbia')).toBe('CA-BC');
    expect(getProvinceCodeFromName('San José')).toBeUndefined();
    expect(getProvinceNameFromCode('CA-BC')).toBe('British Columbia');
  });

  it('gives every province a unique searchable label, including nested subdivisions', () => {
    const labels = allProvincesPickList.map(item => item.display.toLowerCase());
    expect(new Set(labels).size).toBe(labels.length);
    expect(allProvincesPickList.find(item => item.value === 'CR-SJ')?.display).toContain('Costa Rica');
    expect(allProvincesPickList.find(item => item.value === 'UY-SJ')?.display).toContain('Uruguay');
    expect(allProvincesPickList.find(item => item.value === 'AZ-BAB')?.display).toContain('Azerbaijan');
  });
});
