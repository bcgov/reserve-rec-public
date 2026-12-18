import * as isoCodes from 'iso-3166';

export const allCountries = isoCodes.iso31661;
export const allProvinces = isoCodes.iso31662;

export const allCountriesPicklist = isoCodes.iso31661.map(country => ({
  display: country.name,
  value: country.alpha2,
}));

const countryNames = new Map(allCountries.map(country => [country.alpha2, country.name]));
const provinceNameCounts = new Map<string, number>();
for (const province of allProvinces) {
  const countryCode = province.code.slice(0, 2);
  const name = province.name.toLowerCase();
  const key = `${countryCode}:${name}`;
  provinceNameCounts.set(key, (provinceNameCounts.get(key) ?? 0) + 1);
}

export const allProvincesPickList = allProvinces.map(province => {
  const countryCode = province.code.slice(0, 2);
  const name = province.name.toLowerCase();
  const duplicate = (provinceNameCounts.get(`${countryCode}:${name}`) ?? 0) > 1;
  const country = countryNames.get(countryCode) ?? countryCode;
  return {
    display: `${province.name} (${country}${duplicate ? `, ${province.code}` : ''})`,
    value: province.code,
    parent: province.parent,
  };
});

/**
 * Returns the ISO country code from its name
 * @param country Name of the country
 * @returns country ISO code
 */
export function getCountryCodeFromName(country: string | null | undefined): string | undefined {
  const value = country?.trim().toLowerCase();
  return allCountriesPicklist.find(item =>
    item.value.toLowerCase() === value || item.display.toLowerCase() === value
  )?.value;
}

/**
 * Returns the ISO province code from its name
 * @param province Name of the province
 * @returns province ISO code
 */
export function getProvinceCodeFromName(province: string | null | undefined): string | undefined {
  const value = province?.trim().toLowerCase();
  if (!value) return undefined;
  const codeMatch = allProvinces.find(item => item.code.toLowerCase() === value);
  if (codeMatch) return codeMatch.code;
  const matches = allProvinces.filter(item => item.name.toLowerCase() === value);
  return matches.length === 1 ? matches[0].code : undefined;
}

/**
 * Returns the country name from its ISO code
 * @param country ISO code of the country
 * @returns country name
 */
export function getCountryNameFromCode(country: string) {
  const countryObj = allCountriesPicklist.flat().find(obj => obj.value === country);
  return countryObj?.display ?? country ?? '';
}

/**
 * Returns the province name from its ISO code
 * @param province ISO code of the province
 * @returns province name
 */
export function getProvinceNameFromCode(province: string) {
  return allProvinces.find(item => item.code === province)?.name ?? province ?? '';
}
